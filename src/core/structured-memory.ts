import crypto from 'node:crypto';
import type { StewardDB } from '../db.js';

/**
 * Issue #4：分层结构化记忆与跨工作区防污染复用
 *
 * 核心不变量：
 * 1. 四类结构化建模：fact / decision / lesson / todo，携带来源会话溯源与可选有效期。
 * 2. 乐观锁并发校验：update() 必须传入 expectedVersion，冲突直接抛 VersionConflictError。
 * 3. 召回快照冻结：按 turnId 冻结单次召回结果，崩溃重放时严格返回同一快照避免上下文漂移。
 * 4. 跨工作区零拷贝授权：不复制记忆副本，而是将授权精确绑定到 (entry_id + granted_version)；
 *    原记忆一旦修订升级 version，所有旧版本授权立即置为 stale 并要求重新确认。
 */

export type StructuredMemoryCategory = 'fact' | 'decision' | 'lesson' | 'todo';

export interface StructuredMemoryRow {
  id: string;
  workspace_id: string;
  category: StructuredMemoryCategory;
  content: string;
  source_session_id: string;
  version: number;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MemoryGrantRow {
  id: string;
  entry_id: string;
  granted_version: number;
  target_workspace_id: string;
  status: 'active' | 'stale' | 'revoked';
  created_at: string;
  updated_at: string;
}

export interface SnapshotResult {
  turnId: string;
  fromFrozenSnapshot: boolean;
  entries: StructuredMemoryRow[];
}

export class VersionConflictError extends Error {
  constructor(entryId: string, expected: number, actual: number) {
    super(
      `Memory version conflict on ${entryId}: expected v${expected}, actual v${actual}`,
    );
    this.name = 'VersionConflictError';
  }
}

export class StructuredMemoryService {
  constructor(private readonly store: StewardDB) {}

  create(input: {
    workspaceId: string;
    category: StructuredMemoryCategory;
    content: string;
    sourceSessionId: string;
    expiresAt?: string | null;
  }): StructuredMemoryRow {
    const id = `smem_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    this.store.db
      .prepare(
        `INSERT INTO structured_memories (
          id, workspace_id, category, content, source_session_id,
          version, expires_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      )
      .run(
        id,
        input.workspaceId,
        input.category,
        input.content.trim(),
        input.sourceSessionId,
        input.expiresAt ?? null,
        now,
        now,
      );
    return this.getById(id)!;
  }

  getById(id: string): StructuredMemoryRow | undefined {
    return this.store.db
      .prepare('SELECT * FROM structured_memories WHERE id = ?')
      .get(id) as StructuredMemoryRow | undefined;
  }

  listByWorkspace(workspaceId: string): StructuredMemoryRow[] {
    return this.store.db
      .prepare(
        `SELECT * FROM structured_memories
         WHERE workspace_id = ?
         ORDER BY updated_at DESC, rowid DESC`,
      )
      .all(workspaceId) as unknown as StructuredMemoryRow[];
  }

  /**
   * 修订记忆（乐观锁 version 校验 + 自动失效旧跨工作区授权）
   */
  update(input: {
    entryId: string;
    expectedVersion: number;
    content: string;
    expiresAt?: string | null;
  }): { memory: StructuredMemoryRow; invalidatedGrants: number } {
    const current = this.getById(input.entryId);
    if (!current) {
      throw new Error(`Memory not found: ${input.entryId}`);
    }
    if (current.version !== input.expectedVersion) {
      throw new VersionConflictError(
        input.entryId,
        input.expectedVersion,
        current.version,
      );
    }

    const nextVersion = current.version + 1;
    const now = new Date().toISOString();
    const res = this.store.db
      .prepare(
        `UPDATE structured_memories
         SET content = ?, version = ?, expires_at = ?, updated_at = ?
         WHERE id = ? AND version = ?`,
      )
      .run(
        input.content.trim(),
        nextVersion,
        input.expiresAt !== undefined ? input.expiresAt : current.expires_at,
        now,
        input.entryId,
        input.expectedVersion,
      );

    if (Number(res.changes) === 0) {
      const latest = this.getById(input.entryId)!;
      throw new VersionConflictError(
        input.entryId,
        input.expectedVersion,
        latest.version,
      );
    }

    // 核心防污染逻辑：所有绑定到旧版本号的跨工作区授权立即置为 stale
    const staleRes = this.store.db
      .prepare(
        `UPDATE memory_grants
         SET status = 'stale', updated_at = ?
         WHERE entry_id = ? AND status = 'active' AND granted_version < ?`,
      )
      .run(now, input.entryId, nextVersion);

    return {
      memory: this.getById(input.entryId)!,
      invalidatedGrants: Number(staleRes.changes),
    };
  }

  /** 授予或重新确认跨工作区引用授权（精确绑定当前版本号，不拷贝副本） */
  grantToWorkspace(entryId: string, targetWorkspaceId: string): MemoryGrantRow {
    const entry = this.getById(entryId);
    if (!entry) {
      throw new Error(`Memory not found: ${entryId}`);
    }
    const now = new Date().toISOString();
    const existing = this.store.db
      .prepare(
        'SELECT * FROM memory_grants WHERE entry_id = ? AND target_workspace_id = ?',
      )
      .get(entryId, targetWorkspaceId) as MemoryGrantRow | undefined;

    if (existing) {
      this.store.db
        .prepare(
          `UPDATE memory_grants
           SET granted_version = ?, status = 'active', updated_at = ?
           WHERE id = ?`,
        )
        .run(entry.version, now, existing.id);
      return this.store.db
        .prepare('SELECT * FROM memory_grants WHERE id = ?')
        .get(existing.id) as unknown as MemoryGrantRow;
    }

    const id = `mgrant_${crypto.randomUUID().slice(0, 8)}`;
    this.store.db
      .prepare(
        `INSERT INTO memory_grants (
          id, entry_id, granted_version, target_workspace_id, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'active', ?, ?)`,
      )
      .run(id, entryId, entry.version, targetWorkspaceId, now, now);

    return this.store.db
      .prepare('SELECT * FROM memory_grants WHERE id = ?')
      .get(id) as unknown as MemoryGrantRow;
  }

  listGrants(targetWorkspaceId?: string): Array<MemoryGrantRow & { current_version: number; category: string; content: string }> {
    const sql = targetWorkspaceId
      ? `SELECT g.*, m.version AS current_version, m.category, m.content
         FROM memory_grants g
         JOIN structured_memories m ON m.id = g.entry_id
         WHERE g.target_workspace_id = ?
         ORDER BY g.updated_at DESC`
      : `SELECT g.*, m.version AS current_version, m.category, m.content
         FROM memory_grants g
         JOIN structured_memories m ON m.id = g.entry_id
         ORDER BY g.updated_at DESC`;
    const stmt = this.store.db.prepare(sql);
    return (
      targetWorkspaceId ? stmt.all(targetWorkspaceId) : stmt.all()
    ) as unknown as Array<
      MemoryGrantRow & { current_version: number; category: string; content: string }
    >;
  }

  /**
   * 私有语义召回 + 按 turnId 冻结召回快照：
   * - 若该 turnId 已存在快照，直接返回冻结快照（崩溃重启重放 100% 一致）
   * - 仅返回未过期条目，以及在目标工作区处于 active 且版本完全一致的授权引用
   */
  recallWithFrozenSnapshot(input: {
    turnId: string;
    workspaceId: string;
    query: string;
    limit?: number;
    nowIso?: string;
  }): SnapshotResult {
    const frozen = this.store.db
      .prepare('SELECT * FROM memory_snapshots WHERE turn_id = ?')
      .get(input.turnId) as
      | { entries_json: string; turn_id: string }
      | undefined;

    if (frozen) {
      return {
        turnId: input.turnId,
        fromFrozenSnapshot: true,
        entries: JSON.parse(frozen.entries_json) as StructuredMemoryRow[],
      };
    }

    const nowMs = Date.parse(input.nowIso ?? new Date().toISOString());
    const owned = this.listByWorkspace(input.workspaceId);
    const shared = this.store.db
      .prepare(
        `SELECT m.*
         FROM memory_grants g
         JOIN structured_memories m ON m.id = g.entry_id
         WHERE g.target_workspace_id = ?
           AND g.status = 'active'
           AND g.granted_version = m.version`,
      )
      .all(input.workspaceId) as unknown as StructuredMemoryRow[];

    const merged = [...owned, ...shared].filter((m) => {
      if (!m.expires_at) return true;
      return Date.parse(m.expires_at) > nowMs;
    });

    const tokens = input.query
      .toLowerCase()
      .match(/[a-z0-9_]{2,}|[\u4e00-\u9fa5]{2,}/g) ?? [];

    const scored = merged.map((entry) => {
      let score = entry.category === 'decision' ? 30 : entry.category === 'lesson' ? 20 : 10;
      const lower = entry.content.toLowerCase();
      for (const tk of tokens) {
        if (lower.includes(tk)) score += 25;
      }
      return { entry, score };
    });
    scored.sort((a, b) => b.score - a.score);
    const selected = scored.slice(0, input.limit ?? 8).map((x) => x.entry);

    this.store.db
      .prepare(
        `INSERT INTO memory_snapshots (turn_id, workspace_id, query_text, entries_json, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        input.turnId,
        input.workspaceId,
        input.query,
        JSON.stringify(selected),
        new Date().toISOString(),
      );

    return {
      turnId: input.turnId,
      fromFrozenSnapshot: false,
      entries: selected,
    };
  }
}
