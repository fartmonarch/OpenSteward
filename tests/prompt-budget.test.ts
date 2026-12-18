import { describe, expect, it } from 'vitest';
import { assemblePromptWithBudget } from '../src/core/prompt-budget.js';
import type { MemoryRow } from '../src/db.js';

function makeMemory(id: string, kind: MemoryRow['kind'], content: string): MemoryRow {
  return {
    id,
    workspace_id: 'default',
    kind,
    content,
    priority: kind === 'rule' ? 90 : 50,
    created_at: new Date().toISOString(),
  };
}

describe('PromptBudgetManager (模块 B)', () => {
  it('按 System + 记忆 -> 历史 -> 当前输入 的固定顺序组装', () => {
    const res = assemblePromptWithBudget({
      systemPrompt: '你是 OpenSteward。',
      memories: [makeMemory('m1', 'rule', '回复必须简洁')],
      history: [
        { role: 'user', content: '上一轮问题' },
        { role: 'assistant', content: '上一轮回答' },
      ],
      userInput: '本轮新问题',
      tokenBudget: 2000,
    });

    expect(res.messages[0].role).toBe('system');
    expect(res.messages[0].content).toContain('[rule] 回复必须简洁');
    expect(res.messages[1]).toEqual({ role: 'user', content: '上一轮问题' });
    expect(res.messages[2]).toEqual({ role: 'assistant', content: '上一轮回答' });
    expect(res.messages[3]).toEqual({ role: 'user', content: '本轮新问题' });
    expect(res.stats.droppedHistoryCount).toBe(0);
  });

  it('超预算时优先裁剪最早的历史对话，保留近期上下文并统计节省 Token', () => {
    const longHistory = Array.from({ length: 20 }, (_, i) => ({
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: `第 ${i + 1} 条历史消息：` + '这是一段较长的历史上下文内容。'.repeat(6),
    }));

    const res = assemblePromptWithBudget({
      systemPrompt: '你是 OpenSteward。',
      memories: [makeMemory('m1', 'rule', '高危操作必须确认')],
      history: longHistory,
      userInput: '总结一下刚才最后一句',
      tokenBudget: 400,
      reserveOutputTokens: 80,
    });

    expect(res.stats.usedTokens).toBeLessThanOrEqual(res.stats.availableInputBudget);
    expect(res.stats.droppedHistoryCount).toBeGreaterThan(0);
    expect(res.stats.savedTokens).toBeGreaterThan(0);
    // 确保保留的是最后一条最新历史，而不是最早的历史
    const historyContents = res.messages.slice(1, -1).map((m) => m.content);
    expect(historyContents[historyContents.length - 1]).toContain('第 20 条历史消息');
  });
});
