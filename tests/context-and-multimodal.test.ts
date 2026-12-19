import { describe, expect, it } from 'vitest';
import {
  assembleDeclarativeSystemPrompt,
  RunnerProcessSupervisor,
} from '../src/core/prompt-assembler.js';
import { evaluateContextBudget } from '../src/core/context-guard.js';
import {
  archiveHistoricalImages,
  EphemeralScreenshotPool,
} from '../src/core/multimodal-guard.js';

describe('Issue #3: 上下文预算控制与多模态成本治理', () => {
  it('声明式固定段序生成确定性 bundleHash，哈希变化自动重建常驻 Runner', () => {
    const b1 = assembleDeclarativeSystemPrompt({
      memory: '记住用户喜欢中文',
      identity: '你是 OpenSteward',
      policies: '高危必须审批',
    });
    expect(b1.orderedKeys).toEqual(['identity', 'policies', 'memory']);

    const supervisor = new RunnerProcessSupervisor();
    const first = supervisor.ensureRunner('s1', b1.bundleHash);
    expect(first.rebuilt).toBe(true);
    expect(first.reason).toBe('cold_start');

    const second = supervisor.ensureRunner('s1', b1.bundleHash);
    expect(second.rebuilt).toBe(false);
    expect(second.reason).toBe('reused');

    const b2 = assembleDeclarativeSystemPrompt({
      identity: '你是 OpenSteward',
      policies: '高危必须审批且记录审计',
      memory: '记住用户喜欢中文',
    });
    expect(b2.bundleHash).not.toBe(b1.bundleHash);

    const third = supervisor.ensureRunner('s1', b2.bundleHash);
    expect(third.rebuilt).toBe(true);
    expect(third.reason).toBe('hash_changed');
    expect(supervisor.rebuildCount).toBe(1);
  });

  it('按模型实际窗口动态核算占比并输出 ok / warning / circuit_break', () => {
    const ok = evaluateContextBudget({
      modelWindowTokens: 8000,
      systemPrompt: 'short system prompt',
      memoryBlock: 'short memory',
      mcpToolSchemas: [{ name: 'read_file', schemaJson: '{}' }],
    });
    expect(ok.status).toBe('ok');

    const bigSchema = 'x'.repeat(20_000);
    const brk = evaluateContextBudget({
      modelWindowTokens: 4000,
      systemPrompt: 'system',
      memoryBlock: '',
      mcpToolSchemas: [{ name: 'huge_mcp', schemaJson: bigSchema }],
    });
    expect(brk.status).toBe('circuit_break');
    expect(brk.overheadRatio).toBeGreaterThanOrEqual(0.85);
  });

  it('历史图片裁剪为归档占位符，实时截图单次注入后立即擦除且超容淘汰', () => {
    const archived = archiveHistoricalImages([
      {
        role: 'user',
        content: '帮我看看这张报错截图',
        imageRefs: [{ id: 'img_1', mimeType: 'image/png', byteSize: 42000 }],
      },
      { role: 'assistant', content: '看到了，是端口占用。' },
    ]);
    expect(archived.archivedImageCount).toBe(1);
    expect(archived.estimatedSavedTokens).toBe(850);
    expect(archived.messages[0].content).toContain('[Archived Image: img_1');

    const pool = new EphemeralScreenshotPool(2, 1024);
    pool.put({ id: 'shot_1', sessionId: 's1', mimeType: 'image/png', base64Data: 'AAAA' });
    pool.put({ id: 'shot_2', sessionId: 's1', mimeType: 'image/png', base64Data: 'BBBB' });
    pool.put({ id: 'shot_3', sessionId: 's1', mimeType: 'image/png', base64Data: 'CCCC' });

    // 超出 maxEntries=2，shot_1 已被淘汰
    expect(pool.getStats().entryCount).toBe(2);
    expect(pool.consumeOnce('shot_1')).toBeNull();

    // shot_2 单次注入后立刻擦除
    expect(pool.consumeOnce('shot_2')?.base64Data).toBe('BBBB');
    expect(pool.consumeOnce('shot_2')).toBeNull();
  });
});
