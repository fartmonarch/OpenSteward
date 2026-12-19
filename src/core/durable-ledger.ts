import crypto from 'node:crypto';
import type { StewardDB } from '../db.js';
import {
  canonicalizeArgs,
  hashToolCall,
  type ToolRegistry,
  type ToolRiskLevel,
} from './tool-policy.js';

export type InvocationStatus =
  | 'pending_approval'
  | 'approved'
  | 'rejected'
  | 'completed'
  | 'failed';

export interface ToolInvocationRow {
  id: string;
  session_id: string;
  turn_id: string;
  tool_call_id: string;
  tool_name: string;
  risk_level: ToolRiskLevel;
  args_json: string;
  args_hash: string;
  status: InvocationStatus;
  approval_note: string | null;
  approved_args_hash: string | null;
  result_json: string | null;
  error_text: string | null;
  created_at: string;
  updated_at: string;
}

export interface InvokeToolRequest {
  sessionId: string;
  turnId: string;
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
}

export interface InvokeToolResult {
  invocation: ToolInvocationRow;
  result?: unknown;
  /** true 表示命中 SQLite 幂等账本缓存，未重复执行真实工具副作用 */
  idempotentHit: boolean;
  /** true 表示高危操作已挂起，等待人工批准或拒绝 */
  requiresApproval: boolean;
}

/**
 * 模块 C：DurableLedger（HITL 精确内容审批 + SQLite 幂等执行账本）
 *
 * 设计目标（对标 OpenDot 18-mcp-审批链路 & 21-durable-运行时）：
 * 1. 风险门控：low（只读）自动放行，high（写/删）强制挂起写入 pending_approval。
 * 2. 精确内容审批：审批时必须携带前端展示的参数哈希 expectedArgsHash，
 *    与账本内 args_hash 严格比对，杜绝“审批 A 参数、执行 B 参数”的篡改风险。
 * 3. 幂等防重放：以 (turn_id, tool_call_id, args_hash) 为唯一键；
 *    进程崩溃重启或网络重试后再次投递同一调用时，直接返回已落盘 result_json，绝不重复产生副作用。
 */
export class DurableLedger {
  constructor(
    private readonly store: StewardDB,
    private readonly registry: ToolRegistry,
    private readonly sandboxDir: string,
  ) {}

  async invoke(req: InvokeToolRequest): Promise<InvokeToolResult> {
    const tool = this.registry.get(req.toolName);
    if (!tool) {
      throw new Error(`Unknown tool: ${req.toolName}`);
    }

    const argsJson = canonicalizeArgs(req.args);
    const argsHash = hashToolCall(req.toolName, argsJson);

    // 1. 先查幂等账本：同一 (turn_id, tool_call_id, args_hash) 是否已有记录
    const existing = this.findByIdempotencyKey(
      req.turnId,
      req.toolCallId,
      argsHash,
    );
    if (existing) {
      if (existing.status === 'completed') {
        return {
          invocation: existing,
          result: existing.result_json ? JSON.parse(existing.result_json) : null,
          idempotentHit: true,
          requiresApproval: false,
        };
      }
      if (existing.status === 'pending_approval') {
        return {
          invocation: existing,
          idempotentHit: true,
          requiresApproval: true,
        };
      }
      return {
        invocation: existing,
        idempotentHit: true,
        requiresApproval: false,
      };
    }

    // 2. 新调用：写入账本。高危操作停在 pending_approval，不执行真实副作用
    const now = new Date().toISOString();
    const id = `inv_${crypto.randomUUID().slice(0, 8)}`;

    if (tool.riskLevel === 'high') {
      this.store.db
        .prepare(
          `INSERT INTO tool_invocations (
            id, session_id, turn_id, tool_call_id, tool_name, risk_level,
            args_json, args_hash, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_approval', ?, ?)`,
        )
        .run(
          id,
          req.sessionId,
          req.turnId,
          req.toolCallId,
          req.toolName,
          tool.riskLevel,
          argsJson,
          argsHash,
          now,
          now,
        );

      return {
        invocation: this.getById(id)!,
        idempotentHit: false,
        requiresApproval: true,
      };
    }

    // 3. 只读低危工具：先占位记录再执行，成功后写入 completed + result_json
    this.store.db
      .prepare(
        `INSERT INTO tool_invocations (
          id, session_id, turn_id, tool_call_id, tool_name, risk_level,
          args_json, args_hash, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?)`,
      )
      .run(
        id,
        req.sessionId,
        req.turnId,
        req.toolCallId,
        req.toolName,
        tool.riskLevel,
        argsJson,
        argsHash,
        now,
        now,
      );

    return this.executeRecordedInvocation(id);
  }

  /**
   * 人工批准挂起的高危工具调用：
   * 必须通过 expectedArgsHash 精确内容校验，确保所批即所跑。
   */
  async approve(
    invocationId: string,
    expectedArgsHash: string,
    note?: string,
  ): Promise<InvokeToolResult> {
    const row = this.getById(invocationId);
    if (!row) {
      throw new Error(`Invocation not found: ${invocationId}`);
    }

    // 已完成则直接幂等返回结果（防前端双击批准导致重复执行）
    if (row.status === 'completed') {
      return {
        invocation: row,
        result: row.result_json ? JSON.parse(row.result_json) : null,
        idempotentHit: true,
        requiresApproval: false,
      };
    }

    if (row.status !== 'pending_approval') {
      throw new Error(
        `Cannot approve invocation in status "${row.status}"`,
      );
    }

    // 精确内容审批校验：参数哈希不一致直接拒绝
    if (expectedArgsHash !== row.args_hash) {
      throw new Error(
        'Approval rejected: args_hash mismatch (content may have been tampered)',
      );
    }

    const now = new Date().toISOString();
    const updateRes = this.store.db
      .prepare(
        `UPDATE tool_invocations
         SET status = 'approved', approved_args_hash = ?, approval_note = ?, updated_at = ?
         WHERE id = ? AND status = 'pending_approval'`,
      )
      .run(expectedArgsHash, note?.trim() || null, now, invocationId);

    // 并发双击保护：仅第一个拿到状态迁移权的请求允许真正执行
    if (Number(updateRes.changes) === 0) {
      const latest = this.getById(invocationId)!;
      return {
        invocation: latest,
        result: latest.result_json ? JSON.parse(latest.result_json) : null,
        idempotentHit: true,
        requiresApproval: latest.status === 'pending_approval',
      };
    }

    return this.executeRecordedInvocation(invocationId);
  }

  /** 人工拒绝高危工具调用：安全中止，绝不执行工具 */
  reject(invocationId: string, note?: string): ToolInvocationRow {
    const row = this.getById(invocationId);
    if (!row) {
      throw new Error(`Invocation not found: ${invocationId}`);
    }
    if (row.status !== 'pending_approval') {
      throw new Error(
        `Cannot reject invocation in status "${row.status}"`,
      );
    }
    const now = new Date().toISOString();
    this.store.db
      .prepare(
        `UPDATE tool_invocations
         SET status = 'rejected', approval_note = ?, updated_at = ?
         WHERE id = ? AND status = 'pending_approval'`,
      )
      .run(note?.trim() || 'Rejected by user', now, invocationId);

    return this.getById(invocationId)!;
  }

  listPending(sessionId?: string): ToolInvocationRow[] {
    if (sessionId) {
      return this.store.db
        .prepare(
          `SELECT * FROM tool_invocations
           WHERE status = 'pending_approval' AND session_id = ?
           ORDER BY created_at DESC`,
        )
        .all(sessionId) as unknown as ToolInvocationRow[];
    }
    return this.store.db
      .prepare(
        `SELECT * FROM tool_invocations
         WHERE status = 'pending_approval'
         ORDER BY created_at DESC`,
      )
      .all() as unknown as ToolInvocationRow[];
  }

  listRecent(sessionId?: string, limit = 20): ToolInvocationRow[] {
    if (sessionId) {
      return this.store.db
        .prepare(
          `SELECT * FROM tool_invocations
           WHERE session_id = ?
           ORDER BY created_at DESC, rowid DESC
           LIMIT ?`,
        )
        .all(sessionId, limit) as unknown as ToolInvocationRow[];
    }
    return this.store.db
      .prepare(
        `SELECT * FROM tool_invocations
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?`,
      )
      .all(limit) as unknown as ToolInvocationRow[];
  }

  getById(id: string): ToolInvocationRow | undefined {
    return this.store.db
      .prepare('SELECT * FROM tool_invocations WHERE id = ?')
      .get(id) as ToolInvocationRow | undefined;
  }

  private findByIdempotencyKey(
    turnId: string,
    toolCallId: string,
    argsHash: string,
  ): ToolInvocationRow | undefined {
    return this.store.db
      .prepare(
        `SELECT * FROM tool_invocations
         WHERE turn_id = ? AND tool_call_id = ? AND args_hash = ?`,
      )
      .get(turnId, toolCallId, argsHash) as ToolInvocationRow | undefined;
  }

  private async executeRecordedInvocation(
    invocationId: string,
  ): Promise<InvokeToolResult> {
    const row = this.getById(invocationId)!;
    const tool = this.registry.get(row.tool_name)!;
    const args = JSON.parse(row.args_json) as Record<string, unknown>;

    try {
      const result = await tool.execute(args, {
        sessionId: row.session_id,
        turnId: row.turn_id,
        sandboxDir: this.sandboxDir,
      });
      const now = new Date().toISOString();
      this.store.db
        .prepare(
          `UPDATE tool_invocations
           SET status = 'completed', result_json = ?, error_text = NULL, updated_at = ?
           WHERE id = ?`,
        )
        .run(JSON.stringify(result), now, invocationId);

      return {
        invocation: this.getById(invocationId)!,
        result,
        idempotentHit: false,
        requiresApproval: false,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const now = new Date().toISOString();
      this.store.db
        .prepare(
          `UPDATE tool_invocations
           SET status = 'failed', error_text = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(message, now, invocationId);

      return {
        invocation: this.getById(invocationId)!,
        idempotentHit: false,
        requiresApproval: false,
      };
    }
  }
}
