import { describe, expect, it } from 'vitest';
import { StewardDB } from '../src/db.js';
import {
  StructuredMemoryService,
  VersionConflictError,
} from '../src/core/structured-memory.js';

describe('Issue #4: 分层结构化记忆与跨工作区防污染复用', () => {
  it('乐观锁版本并发校验：使用旧 expectedVersion 修订直接拒绝', () => {
    const db = new StewardDB(':memory:');
    const svc = new StructuredMemoryService(db);

    const created = svc.create({
      workspaceId: 'default',
      category: 'decision',
      content: '默认使用 Node 24 原生 SQLite',
      sourceSessionId: 'default-session',
    });
    expect(created.version).toBe(1);

    const updated = svc.update({
      entryId: created.id,
      expectedVersion: 1,
      content: '默认使用 Node 24 原生 SQLite + WAL 模式',
    });
    expect(updated.memory.version).toBe(2);

    expect(() =>
      svc.update({
        entryId: created.id,
        expectedVersion: 1,
        content: '过期覆盖写入',
      }),
    ).toThrow(VersionConflictError);
    db.close();
  });

  it('跨工作区零拷贝授权绑定 entryId+version，原记忆修订旧授权即刻失效', () => {
    const db = new StewardDB(':memory:');
    db.db
      .prepare('INSERT INTO workspaces (id, name, system_prompt, created_at) VALUES (?, ?, ?, ?)')
      .run('ws-biz', 'Business WS', 'sys', new Date().toISOString());

    const svc = new StructuredMemoryService(db);
    const fact = svc.create({
      workspaceId: 'default',
      category: 'fact',
      content: '发布审批由负责人签字',
      sourceSessionId: 'default-session',
    });

    const grant = svc.grantToWorkspace(fact.id, 'ws-biz');
    expect(grant.status).toBe('active');
    expect(grant.granted_version).toBe(1);

    // 修订前：ws-biz 可正常召回该授权记忆
    const r1 = svc.recallWithFrozenSnapshot({
      turnId: 'turn-biz-1',
      workspaceId: 'ws-biz',
      query: '发布审批',
    });
    expect(r1.entries.some((e) => e.id === fact.id)).toBe(true);

    // 原记忆升级到 v2：旧授权必须立刻失效（stale）
    const upd = svc.update({
      entryId: fact.id,
      expectedVersion: 1,
      content: '发布审批必须双人复核',
    });
    expect(upd.invalidatedGrants).toBe(1);

    const grants = svc.listGrants('ws-biz');
    expect(grants[0].status).toBe('stale');

    // 新轮次召回不再包含失效的旧授权记忆
    const r2 = svc.recallWithFrozenSnapshot({
      turnId: 'turn-biz-2',
      workspaceId: 'ws-biz',
      query: '发布审批',
    });
    expect(r2.entries.some((e) => e.id === fact.id)).toBe(false);

    // 重新确认授权后恢复生效并绑定 v2
    const regrant = svc.grantToWorkspace(fact.id, 'ws-biz');
    expect(regrant.status).toBe('active');
    expect(regrant.granted_version).toBe(2);
    db.close();
  });

  it('单次输入冻结召回快照，原记忆变化后重放同一 turnId 仍返回完全一致快照', () => {
    const db = new StewardDB(':memory:');
    const svc = new StructuredMemoryService(db);
    const lesson = svc.create({
      workspaceId: 'default',
      category: 'lesson',
      content: '超时写入不可盲目重试',
      sourceSessionId: 'default-session',
    });

    const first = svc.recallWithFrozenSnapshot({
      turnId: 'turn-snap-1',
      workspaceId: 'default',
      query: '超时',
    });
    expect(first.fromFrozenSnapshot).toBe(false);
    expect(first.entries[0].content).toBe('超时写入不可盲目重试');

    svc.update({
      entryId: lesson.id,
      expectedVersion: 1,
      content: '超时写入必须先冻结人工核对',
    });

    const replay = svc.recallWithFrozenSnapshot({
      turnId: 'turn-snap-1',
      workspaceId: 'default',
      query: '超时',
    });
    expect(replay.fromFrozenSnapshot).toBe(true);
    expect(replay.entries[0].content).toBe('超时写入不可盲目重试');
    db.close();
  });
});
