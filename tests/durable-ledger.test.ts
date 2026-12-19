import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { StewardDB } from '../src/db.js';
import { DurableLedger } from '../src/core/durable-ledger.js';
import { ToolRegistry } from '../src/core/tool-policy.js';

const tempDirs: string[] = [];

function createTestEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opensteward-m2-'));
  tempDirs.push(dir);
  const db = new StewardDB(':memory:');
  const registry = new ToolRegistry();
  let writeCount = 0;

  registry.register({
    name: 'read_ping',
    description: '只读测试工具',
    riskLevel: 'low',
    async execute(args) {
      return { ok: true, echo: args.msg ?? null };
    },
  });

  registry.register({
    name: 'write_note',
    description: '高危写测试工具',
    riskLevel: 'high',
    async execute(args, ctx) {
      writeCount += 1;
      const target = path.join(ctx.sandboxDir, String(args.filename));
      fs.writeFileSync(target, String(args.content), 'utf-8');
      return { written: true, runIndex: writeCount };
    },
  });

  const ledger = new DurableLedger(db, registry, dir);
  return { db, dir, ledger, getWriteCount: () => writeCount };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('DurableLedger & HITL Approval (模块 C)', () => {
  it('低危只读工具自动放行并落盘 completed', async () => {
    const { db, ledger } = createTestEnv();
    const res = await ledger.invoke({
      sessionId: 'default-session',
      turnId: 't1',
      toolCallId: 'c1',
      toolName: 'read_ping',
      args: { msg: 'hi' },
    });

    expect(res.requiresApproval).toBe(false);
    expect(res.idempotentHit).toBe(false);
    expect(res.invocation.status).toBe('completed');
    expect(res.result).toEqual({ ok: true, echo: 'hi' });
    db.close();
  });

  it('高危写工具强制挂起，未批准前不产生副作用', async () => {
    const { db, dir, ledger, getWriteCount } = createTestEnv();
    const res = await ledger.invoke({
      sessionId: 'default-session',
      turnId: 't2',
      toolCallId: 'c2',
      toolName: 'write_note',
      args: { filename: 'secret.txt', content: 'hello' },
    });

    expect(res.requiresApproval).toBe(true);
    expect(res.invocation.status).toBe('pending_approval');
    expect(getWriteCount()).toBe(0);
    expect(fs.existsSync(path.join(dir, 'secret.txt'))).toBe(false);
    db.close();
  });

  it('精确内容审批：参数哈希不匹配时拒绝执行', async () => {
    const { db, ledger, getWriteCount } = createTestEnv();
    const pending = await ledger.invoke({
      sessionId: 'default-session',
      turnId: 't3',
      toolCallId: 'c3',
      toolName: 'write_note',
      args: { filename: 'a.txt', content: 'v1' },
    });

    await expect(
      ledger.approve(pending.invocation.id, 'tampered_hash_000'),
    ).rejects.toThrow(/args_hash mismatch/);

    expect(getWriteCount()).toBe(0);
    expect(ledger.getById(pending.invocation.id)?.status).toBe('pending_approval');
    db.close();
  });

  it('批准后重放（即使 JSON key 顺序不同）命中幂等缓存，只执行 1 次', async () => {
    const { db, ledger, getWriteCount } = createTestEnv();
    const pending = await ledger.invoke({
      sessionId: 'default-session',
      turnId: 't4',
      toolCallId: 'c4',
      toolName: 'write_note',
      args: { filename: 'idem.txt', content: 'safe' },
    });

    const approved = await ledger.approve(
      pending.invocation.id,
      pending.invocation.args_hash,
      'looks good',
    );
    expect(approved.invocation.status).toBe('completed');
    expect(approved.idempotentHit).toBe(false);
    expect(getWriteCount()).toBe(1);

    // 调换 key 顺序重放，模拟崩溃恢复/网络重试
    const replay = await ledger.invoke({
      sessionId: 'default-session',
      turnId: 't4',
      toolCallId: 'c4',
      toolName: 'write_note',
      args: { content: 'safe', filename: 'idem.txt' },
    });
    expect(replay.idempotentHit).toBe(true);
    expect(replay.result).toEqual({ written: true, runIndex: 1 });
    expect(getWriteCount()).toBe(1);

    // 再次双击批准，同样幂等返回
    const approveAgain = await ledger.approve(
      pending.invocation.id,
      pending.invocation.args_hash,
    );
    expect(approveAgain.idempotentHit).toBe(true);
    expect(getWriteCount()).toBe(1);
    db.close();
  });

  it('人工拒绝后状态为 rejected，且不产生任何文件副作用', async () => {
    const { db, dir, ledger, getWriteCount } = createTestEnv();
    const pending = await ledger.invoke({
      sessionId: 'default-session',
      turnId: 't5',
      toolCallId: 'c5',
      toolName: 'write_note',
      args: { filename: 'nope.txt', content: 'blocked' },
    });

    const rejected = ledger.reject(pending.invocation.id, 'risk too high');
    expect(rejected.status).toBe('rejected');
    expect(getWriteCount()).toBe(0);
    expect(fs.existsSync(path.join(dir, 'nope.txt'))).toBe(false);
    db.close();
  });
});
