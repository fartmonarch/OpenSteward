import crypto from 'node:crypto';
import type { MemoryRow, StewardDB } from '../db.js';

export type MemoryKind = 'preference' | 'fact' | 'rule';

export interface AddMemoryInput {
  workspaceId: string;
  kind: MemoryKind;
  content: string;
  /** 优先级 0–100，默认 rule=90, preference=70, fact=50 */
  priority?: number;
}

const DEFAULT_PRIORITY: Record<MemoryKind, number> = {
  rule: 90,
  preference: 70,
  fact: 50,
};

/**
 * 模块 B1：Workspace 分层长期记忆（对标 OpenDot 09-workspace-memory-v2）
 *
 * 设计取舍：
 * - M1 阶段不强绑外部向量库/Mem0，先用 SQLite 持久化 + 规则优先级 + 轻量关键词匹配。
 * - 好处：零外部依赖、完全可控可审计、写入即生效；后续可在不改接口的前提下叠加向量检索。
 */
export class MemoryStore {
  constructor(private readonly store: StewardDB) {}

  add(input: AddMemoryInput): MemoryRow {
    const id = `mem_${crypto.randomUUID().slice(0, 8)}`;
    const priority = input.priority ?? DEFAULT_PRIORITY[input.kind];
    const createdAt = new Date().toISOString();
    const content = input.content.trim();

    this.store.db
      .prepare(
        'INSERT INTO memories (id, workspace_id, kind, content, priority, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(id, input.workspaceId, input.kind, content, priority, createdAt);

    return {
      id,
      workspace_id: input.workspaceId,
      kind: input.kind,
      content,
      priority,
      created_at: createdAt,
    };
  }

  list(workspaceId: string): MemoryRow[] {
    return this.store.db
      .prepare(
        'SELECT * FROM memories WHERE workspace_id = ? ORDER BY priority DESC, created_at DESC',
      )
      .all(workspaceId) as unknown as MemoryRow[];
  }

  remove(id: string): boolean {
    const res = this.store.db
      .prepare('DELETE FROM memories WHERE id = ?')
      .run(id);
    return Number(res.changes) > 0;
  }

  /**
   * 检索与当前用户问题最相关的长期记忆：
   * - rule（强约束）永远排在前面
   * - 其余按“基础优先级 + 关键词命中加权”排序，取前 limit 条
   */
  retrieve(workspaceId: string, query: string, limit = 8): MemoryRow[] {
    const all = this.list(workspaceId);
    if (all.length === 0) return [];

    const queryTokens = extractKeywords(query);
    const scored = all.map((item) => {
      let score = item.priority;
      if (item.kind === 'rule') {
        score += 100; // 强规则置顶，防被普通事实挤掉
      }
      if (queryTokens.length > 0) {
        const lower = item.content.toLowerCase();
        let hits = 0;
        for (const token of queryTokens) {
          if (lower.includes(token)) hits += 1;
        }
        score += hits * 25;
      }
      return { item, score };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((entry) => entry.item);
  }
}

function extractKeywords(text: string): string[] {
  const normalized = text.toLowerCase().trim();
  if (!normalized) return [];
  // 兼容英文单词与中文 2 字以上片段
  const parts = normalized.match(/[a-z0-9_]{2,}|[\u4e00-\u9fa5]{2,}/g) ?? [];
  return [...new Set(parts)];
}
