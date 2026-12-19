/**
 * Issue #2C：多角色群聊编排器（版本化结构协议 + 白名单与步数硬约束 + 审批让槽）
 *
 * 解决问题：
 * 1. 自由发言导致多 Bot 互相 @ 陷入死循环 -> 采用 v1 结构化协议分离 userBody 与 dispatchActions，硬限制 maxSteps。
 * 2. 越权委派调用任意工具 -> 硬约束 allowedDelegateTools 白名单，未授权一律拦截。
 * 3. 单个成员等待人工审批卡死整个群聊 -> 等审批成员自动挂起并让出发言槽（yieldSlot），其他成员继续推进。
 */

export interface GroupMessageEnvelopeV1 {
  protocolVersion: 'v1';
  groupId: string;
  step: number;
  senderId: string;
  /** 纯用户可见正文（与调度指令物理隔离，防提示注入污染调度器） */
  userBody: string;
  /** 结构化调度动作列表 */
  dispatchActions: Array<{
    type: 'handoff' | 'delegate_tool' | 'request_approval' | 'finish';
    targetMemberId?: string;
    toolName?: string;
    reason?: string;
  }>;
}

export type MemberSlotStatus =
  | 'idle'
  | 'speaking'
  | 'waiting_approval'
  | 'completed'
  | 'blocked';

export interface GroupMemberState {
  id: string;
  role: string;
  status: MemberSlotStatus;
  pendingApprovalReason?: string;
}

export interface GroupOrchestratorOptions {
  groupId: string;
  members: Array<{ id: string; role: string }>;
  /** 允许异步委派的工具白名单 */
  allowedDelegateTools: string[];
  /** 单轮群聊最大步数硬上限（防死循环） */
  maxSteps: number;
}

export interface DispatchDecision {
  accepted: boolean;
  step: number;
  envelope: GroupMessageEnvelopeV1;
  activeSpeakerId: string | null;
  rejectedReasons: string[];
  yieldedByApproval: boolean;
  terminated: boolean;
}

export class GroupOrchestrator {
  public readonly groupId: string;
  private readonly allowedDelegateTools: Set<string>;
  private readonly maxSteps: number;
  private readonly members = new Map<string, GroupMemberState>();
  private readonly transcript: GroupMessageEnvelopeV1[] = [];
  private activeSpeakerId: string | null = null;
  private stepCount = 0;
  private terminated = false;

  constructor(options: GroupOrchestratorOptions) {
    this.groupId = options.groupId;
    this.allowedDelegateTools = new Set(options.allowedDelegateTools);
    this.maxSteps = Math.max(1, options.maxSteps);

    for (const m of options.members) {
      this.members.set(m.id, {
        id: m.id,
        role: m.role,
        status: 'idle',
      });
    }
  }

  /** 提交一条 v1 结构化群聊消息，执行白名单、步数硬约束与审批让槽判定 */
  dispatch(envelope: GroupMessageEnvelopeV1): DispatchDecision {
    const rejectedReasons: string[] = [];

    if (envelope.protocolVersion !== 'v1') {
      rejectedReasons.push(`Unsupported protocolVersion: ${String(envelope.protocolVersion)}`);
    }
    if (this.terminated) {
      rejectedReasons.push('Group orchestration already terminated');
    }
    if (!this.members.has(envelope.senderId)) {
      rejectedReasons.push(`Unknown member: ${envelope.senderId}`);
    }
    if (this.stepCount >= this.maxSteps) {
      this.terminated = true;
      rejectedReasons.push(`Max step limit reached (${this.maxSteps})`);
    }

    if (rejectedReasons.length > 0) {
      return {
        accepted: false,
        step: this.stepCount,
        envelope,
        activeSpeakerId: this.activeSpeakerId,
        rejectedReasons,
        yieldedByApproval: false,
        terminated: this.terminated,
      };
    }

    // 校验所有 delegate_tool 是否都在白名单内
    for (const action of envelope.dispatchActions) {
      if (
        action.type === 'delegate_tool' &&
        (!action.toolName || !this.allowedDelegateTools.has(action.toolName))
      ) {
        rejectedReasons.push(
          `Delegate tool "${action.toolName ?? ''}" is not in allowlist`,
        );
      }
    }

    if (rejectedReasons.length > 0) {
      return {
        accepted: false,
        step: this.stepCount,
        envelope,
        activeSpeakerId: this.activeSpeakerId,
        rejectedReasons,
        yieldedByApproval: false,
        terminated: this.terminated,
      };
    }

    this.stepCount += 1;
    const normalized: GroupMessageEnvelopeV1 = {
      ...envelope,
      groupId: this.groupId,
      step: this.stepCount,
    };
    this.transcript.push(normalized);

    const sender = this.members.get(envelope.senderId)!;
    let yieldedByApproval = false;

    for (const action of normalized.dispatchActions) {
      if (action.type === 'request_approval') {
        // 核心机制：该成员挂起等待审批，并主动让出群聊发言槽（activeSpeakerId = null）
        sender.status = 'waiting_approval';
        sender.pendingApprovalReason = action.reason ?? '等待人工审批';
        if (this.activeSpeakerId === sender.id) {
          this.activeSpeakerId = null;
        }
        yieldedByApproval = true;
      } else if (action.type === 'handoff' && action.targetMemberId) {
        const target = this.members.get(action.targetMemberId);
        if (target && target.status !== 'waiting_approval') {
          if (sender.status !== 'waiting_approval') {
            sender.status = 'idle';
          }
          target.status = 'speaking';
          this.activeSpeakerId = target.id;
        }
      } else if (action.type === 'finish') {
        sender.status = 'completed';
        this.activeSpeakerId = null;
        this.terminated = true;
      }
    }

    return {
      accepted: true,
      step: this.stepCount,
      envelope: normalized,
      activeSpeakerId: this.activeSpeakerId,
      rejectedReasons: [],
      yieldedByApproval,
      terminated: this.terminated,
    };
  }

  /** 恢复已完成审批的成员状态 */
  resolveMemberApproval(memberId: string, approved: boolean): void {
    const member = this.members.get(memberId);
    if (!member) return;
    member.pendingApprovalReason = undefined;
    member.status = approved ? 'idle' : 'blocked';
  }

  getSnapshot() {
    return {
      groupId: this.groupId,
      stepCount: this.stepCount,
      maxSteps: this.maxSteps,
      activeSpeakerId: this.activeSpeakerId,
      terminated: this.terminated,
      allowedDelegateTools: [...this.allowedDelegateTools],
      members: [...this.members.values()],
      transcript: this.transcript,
    };
  }
}
