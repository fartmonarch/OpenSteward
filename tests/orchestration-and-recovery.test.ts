import { describe, expect, it } from 'vitest';
import { SseStreamGuard } from '../src/core/sse-guard.js';
import { executeWithRecoveryPolicy } from '../src/core/recovery-policy.js';
import { GroupOrchestrator } from '../src/core/group-orchestrator.js';

describe('Issue #2: 模糊失败容错与多角色群聊编排', () => {
  it('SSE 流式校验：半截断连标记为 incomplete，有完整结束标志才 completed', () => {
    const broken = new SseStreamGuard();
    broken.feed('data: {"choices":[{"delta":{"content":"前半句"}}]}\n\n');
    const brokenRes = broken.finalize();
    expect(brokenRes.complete).toBe(false);
    expect(brokenRes.status).toBe('incomplete');
    expect(brokenRes.fullText).toBe('前半句');

    const ok = new SseStreamGuard();
    ok.feed('data: {"choices":[{"delta":{"content":"完整回复"},"finish_reason":"stop"}]}\n\n');
    ok.feed('data: [DONE]\n\n');
    const okRes = ok.finalize();
    expect(okRes.complete).toBe(true);
    expect(okRes.status).toBe('completed');
    expect(okRes.fullText).toBe('完整回复');
  });

  it('4 级恢复策略：只读工具可重试恢复；超时不确定态严格冻结绝不盲目重试', async () => {
    let readRuns = 0;
    const readRes = await executeWithRecoveryPolicy({
      toolName: 'read_doc',
      recoveryClass: 'read_only',
      maxRetries: 2,
      fn: async () => {
        readRuns += 1;
        if (readRuns < 2) throw new Error('temporary network error');
        return 'ok';
      },
    });
    expect(readRes.action).toBe('succeeded');
    expect(readRes.attempts).toBe(2);

    let writeRuns = 0;
    const frozenRes = await executeWithRecoveryPolicy({
      toolName: 'charge_order',
      recoveryClass: 'receipt_write',
      hasReceipt: false,
      maxRetries: 3,
      fn: async () => {
        writeRuns += 1;
        throw new Error('ETIMEDOUT waiting for upstream receipt');
      },
    });
    expect(frozenRes.action).toBe('uncertain_frozen');
    expect(writeRuns).toBe(1); // 严格禁止重复写入
  });

  it('群聊编排：拦截非白名单委派与超步数，成员等审批时让出发言槽不阻塞他人', () => {
    const orch = new GroupOrchestrator({
      groupId: 'grp-demo',
      members: [
        { id: 'planner', role: '规划者' },
        { id: 'executor', role: '执行者' },
        { id: 'reviewer', role: '审校者' },
      ],
      allowedDelegateTools: ['read_sandbox_file', 'system_status'],
      maxSteps: 3,
    });

    // 非白名单委派被拦截
    const denied = orch.dispatch({
      protocolVersion: 'v1',
      groupId: 'grp-demo',
      step: 0,
      senderId: 'planner',
      userBody: '尝试危险委派',
      dispatchActions: [{ type: 'delegate_tool', toolName: 'rm_rf_host' }],
    });
    expect(denied.accepted).toBe(false);
    expect(denied.rejectedReasons[0]).toContain('not in allowlist');

    // 第 1 步：executor 等审批 -> 主动让出发言槽
    const wait = orch.dispatch({
      protocolVersion: 'v1',
      groupId: 'grp-demo',
      step: 0,
      senderId: 'executor',
      userBody: '写入需要管理员批准',
      dispatchActions: [
        { type: 'request_approval', reason: 'write_sandbox_file' },
      ],
    });
    expect(wait.accepted).toBe(true);
    expect(wait.yieldedByApproval).toBe(true);
    expect(wait.activeSpeakerId).toBeNull();

    // 第 2 步：planner 顺畅接棒交给 reviewer，不被 executor 卡住
    const handoff = orch.dispatch({
      protocolVersion: 'v1',
      groupId: 'grp-demo',
      step: 0,
      senderId: 'planner',
      userBody: '先请审校者继续核对文档',
      dispatchActions: [{ type: 'handoff', targetMemberId: 'reviewer' }],
    });
    expect(handoff.accepted).toBe(true);
    expect(handoff.activeSpeakerId).toBe('reviewer');

    // 第 3 步：达上限前最后一步正常通过；第 4 步触发 maxSteps 熔断
    orch.dispatch({
      protocolVersion: 'v1',
      groupId: 'grp-demo',
      step: 0,
      senderId: 'reviewer',
      userBody: '核对中',
      dispatchActions: [],
    });
    const overflow = orch.dispatch({
      protocolVersion: 'v1',
      groupId: 'grp-demo',
      step: 0,
      senderId: 'planner',
      userBody: '超步数消息',
      dispatchActions: [],
    });
    expect(overflow.accepted).toBe(false);
    expect(overflow.terminated).toBe(true);
  });
});
