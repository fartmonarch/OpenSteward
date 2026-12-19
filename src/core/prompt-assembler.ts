import crypto from 'node:crypto';

/**
 * Issue #3A：声明式固定段序系统提示词组装 + 组合哈希自动重建 Runner
 *
 * 解决问题：
 * 1. 动态字段位置漂移会击穿大模型 Prefix Cache -> 严格按固定段序组装。
 * 2. 常驻 Runner 进程不会自动感知系统提示词或能力清单变化 -> 生成 bundleHash，
 *    每次启动轮次前比对哈希，若变更则自动销毁并重建常驻 Runner 实例，避免残留旧配置。
 */
export const FIXED_PROMPT_SECTION_ORDER = [
  'identity',
  'policies',
  'capabilities',
  'workspace_rules',
  'memory',
] as const;

export type PromptSectionKey = (typeof FIXED_PROMPT_SECTION_ORDER)[number];

export interface DeclarativePromptBundle {
  sections: Partial<Record<PromptSectionKey, string>>;
  renderedText: string;
  bundleHash: string;
  orderedKeys: PromptSectionKey[];
}

export function assembleDeclarativeSystemPrompt(
  sections: Partial<Record<PromptSectionKey, string>>,
): DeclarativePromptBundle {
  const orderedKeys: PromptSectionKey[] = [];
  const blocks: string[] = [];

  for (const key of FIXED_PROMPT_SECTION_ORDER) {
    const content = sections[key]?.trim();
    if (!content) continue;
    orderedKeys.push(key);
    blocks.push(`## [${key}]\n${content}`);
  }

  const renderedText = blocks.join('\n\n');
  const bundleHash = crypto
    .createHash('sha256')
    .update(renderedText)
    .digest('hex');

  return {
    sections,
    renderedText,
    bundleHash,
    orderedKeys,
  };
}

export interface RunnerInstanceInfo {
  runnerId: string;
  sessionId: string;
  bundleHash: string;
  generation: number;
  createdAt: string;
}

/** 常驻执行进程监管器：检测到 bundleHash 变更时自动重建 Runner */
export class RunnerProcessSupervisor {
  private readonly instances = new Map<string, RunnerInstanceInfo>();
  private generationSeq = 0;
  public rebuildCount = 0;

  ensureRunner(
    sessionId: string,
    bundleHash: string,
  ): { instance: RunnerInstanceInfo; rebuilt: boolean; reason: 'cold_start' | 'hash_changed' | 'reused' } {
    const current = this.instances.get(sessionId);
    if (!current) {
      const created: RunnerInstanceInfo = {
        runnerId: `runner_${sessionId}_${++this.generationSeq}`,
        sessionId,
        bundleHash,
        generation: this.generationSeq,
        createdAt: new Date().toISOString(),
      };
      this.instances.set(sessionId, created);
      return { instance: created, rebuilt: true, reason: 'cold_start' };
    }

    if (current.bundleHash === bundleHash) {
      return { instance: current, rebuilt: false, reason: 'reused' };
    }

    // 哈希变化：销毁旧进程并重建，杜绝残留旧提示词或旧能力清单
    this.rebuildCount += 1;
    const rebuilt: RunnerInstanceInfo = {
      runnerId: `runner_${sessionId}_${++this.generationSeq}`,
      sessionId,
      bundleHash,
      generation: this.generationSeq,
      createdAt: new Date().toISOString(),
    };
    this.instances.set(sessionId, rebuilt);
    return { instance: rebuilt, rebuilt: true, reason: 'hash_changed' };
  }

  getSnapshot(): RunnerInstanceInfo[] {
    return [...this.instances.values()];
  }
}
