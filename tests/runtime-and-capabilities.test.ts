import { describe, expect, it } from 'vitest';
import {
  MockRuntimeAdapter,
  RuntimeSessionController,
  type RuntimeEvent,
} from '../src/core/runtime-contract.js';
import { RateLimitRouter } from '../src/core/rate-limit-router.js';
import { assembleCapabilities } from '../src/core/capability-assembler.js';

describe('Issue #1: 执行内核解耦与六层多源能力装配', () => {
  it('Runtime-Neutral 契约支持在不改调用方代码的前提下热切换执行引擎', async () => {
    const events: RuntimeEvent[] = [];
    const controller = new RuntimeSessionController(
      new MockRuntimeAdapter('claude-sdk-adapter'),
    );

    const r1 = await controller.prompt(
      { sessionId: 's1', turnId: 't1', model: 'deepseek-chat', content: '你好' },
      (e) => events.push(e),
    );
    expect(r1.sseVerified).toBe(true);
    expect(r1.fullText).toContain('claude-sdk-adapter:prompt');

    // 无缝替换为 Pi Runtime 适配器
    controller.swapAdapter(new MockRuntimeAdapter('pi-durable-adapter'));
    const r2 = await controller.followUp(
      { sessionId: 's1', turnId: 't2', model: 'deepseek-chat', content: '继续' },
      (e) => events.push(e),
    );
    expect(r2.fullText).toContain('pi-durable-adapter:followUp');
    expect(events.some((e) => e.engineId === 'pi-durable-adapter')).toBe(true);
  });

  it('单模型 429 限流仅冷却当前模型并平滑降级，绝不误封同账号其他模型', () => {
    let fakeNow = 1_000_000;
    const router = new RateLimitRouter(
      [
        { accountId: 'acct-1', model: 'model-primary', priority: 1 },
        { accountId: 'acct-1', model: 'model-fallback', priority: 2 },
        { accountId: 'acct-2', model: 'model-primary', priority: 3 },
      ],
      { modelCooldownMs: 10_000, accountCooldownMs: 60_000, now: () => fakeNow },
    );

    expect(router.select()?.model).toBe('model-primary');

    // 单模型 429：冷却 acct-1::model-primary，同账号 acct-1::model-fallback 仍可用
    const rec = router.reportFailure('acct-1', 'model-primary', 429, 'rate_limit_exceeded');
    expect(rec.scope).toBe('model');
    expect(router.select()).toEqual({
      accountId: 'acct-1',
      model: 'model-fallback',
      priority: 2,
    });

    // 账号级 401：整个 acct-1 熔断，自动切换到 acct-2
    const acctRec = router.reportFailure('acct-1', 'model-fallback', 401, 'invalid_api_key');
    expect(acctRec.scope).toBe('account');
    expect(router.select()?.accountId).toBe('acct-2');

    // 时间推进超过冷却期后恢复
    fakeNow += 70_000;
    expect(router.select()).toEqual({
      accountId: 'acct-1',
      model: 'model-primary',
      priority: 1,
    });
  });

  it('六层优先级确定性合并 Skill/MCP 同名冲突，并基于全内容哈希输出只读挂载清单', () => {
    const m1 = assembleCapabilities([
      {
        kind: 'skill',
        name: 'code-review',
        layer: 'builtin',
        sourcePath: '/skills/builtin/code-review',
        files: { 'SKILL.md': 'v1 builtin' },
      },
      {
        kind: 'skill',
        name: 'code-review',
        layer: 'workspace',
        sourcePath: '/skills/ws/code-review',
        files: { 'SKILL.md': 'v2 workspace' },
      },
      {
        kind: 'mcp',
        name: 'filesystem',
        layer: 'project',
        sourcePath: '/mcp/project/fs',
        files: { 'server.json': '{"mode":"ro"}' },
      },
    ]);

    const review = m1.entries.find((e) => e.name === 'code-review')!;
    expect(review.winningLayer).toBe('workspace');
    expect(review.overriddenLayers).toEqual(['builtin']);
    expect(review.readOnly).toBe(true);
    expect(m1.conflicts).toHaveLength(1);
    expect(m1.containerMounts.every((m) => m.mode === 'ro')).toBe(true);

    // 变更任一文件内容，manifestHash 必须发生变化
    const m2 = assembleCapabilities([
      {
        kind: 'skill',
        name: 'code-review',
        layer: 'workspace',
        sourcePath: '/skills/ws/code-review',
        files: { 'SKILL.md': 'v3 workspace modified' },
      },
      {
        kind: 'mcp',
        name: 'filesystem',
        layer: 'project',
        sourcePath: '/mcp/project/fs',
        files: { 'server.json': '{"mode":"ro"}' },
      },
    ]);
    expect(m2.manifestHash).not.toBe(m1.manifestHash);
  });
});
