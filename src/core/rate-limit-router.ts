/**
 * Issue #1B：细分「单模型限流」与「账号级限流」的平滑降级路由器
 *
 * 解决问题：
 * 传统实现一旦收到 429 就直接拉黑整个账号，导致同一账号下的其他可用模型也被连带误封。
 * 本路由器严格区分两种限流作用域：
 * - model：仅冷却当前 `accountId + model` 组合，立即平滑降级到同账号的备选模型。
 * - account：账号级配额耗尽或 401/403 凭证失效，冷却整个账号并切换到备选账号。
 */

export type LimitScope = 'model' | 'account';

export interface ModelCandidate {
  accountId: string;
  model: string;
  priority: number;
}

export interface CooldownRecord {
  scope: LimitScope;
  key: string;
  until: number;
  reason: string;
  hits: number;
}

export class RateLimitRouter {
  private readonly modelCooldowns = new Map<string, CooldownRecord>();
  private readonly accountCooldowns = new Map<string, CooldownRecord>();

  constructor(
    private readonly candidates: ModelCandidate[],
    private readonly options: {
      modelCooldownMs?: number;
      accountCooldownMs?: number;
      now?: () => number;
    } = {},
  ) {}

  private get now(): number {
    return this.options.now ? this.options.now() : Date.now();
  }

  private modelKey(accountId: string, model: string): string {
    return `${accountId}::${model}`;
  }

  /** 按优先级挑选当前未被账号级或模型级冷却的候选模型 */
  select(): ModelCandidate | null {
    const t = this.now;
    const sorted = [...this.candidates].sort((a, b) => a.priority - b.priority);

    for (const c of sorted) {
      const acct = this.accountCooldowns.get(c.accountId);
      if (acct && acct.until > t) continue;

      const mdl = this.modelCooldowns.get(this.modelKey(c.accountId, c.model));
      if (mdl && mdl.until > t) continue;

      return c;
    }
    return null;
  }

  /**
   * 分类错误并记录对应粒度的冷却：
   * - 401 / 403 / 文本含 quota_exceeded / account / billing -> account 级
   * - 429 / rate_limit / model_overloaded -> model 级（不误封同账号其他模型）
   */
  classifyError(statusCode: number, message: string): LimitScope {
    const lower = message.toLowerCase();
    if (
      statusCode === 401 ||
      statusCode === 403 ||
      lower.includes('account') ||
      lower.includes('billing') ||
      lower.includes('insufficient_quota') ||
      lower.includes('invalid_api_key')
    ) {
      return 'account';
    }
    return 'model';
  }

  reportFailure(
    accountId: string,
    model: string,
    statusCode: number,
    message: string,
  ): CooldownRecord {
    const scope = this.classifyError(statusCode, message);
    const t = this.now;

    if (scope === 'account') {
      const prev = this.accountCooldowns.get(accountId);
      const hits = (prev?.hits ?? 0) + 1;
      const baseMs = this.options.accountCooldownMs ?? 60_000;
      const record: CooldownRecord = {
        scope: 'account',
        key: accountId,
        until: t + baseMs * Math.min(hits, 4),
        reason: message,
        hits,
      };
      this.accountCooldowns.set(accountId, record);
      return record;
    }

    const key = this.modelKey(accountId, model);
    const prev = this.modelCooldowns.get(key);
    const hits = (prev?.hits ?? 0) + 1;
    const baseMs = this.options.modelCooldownMs ?? 15_000;
    const record: CooldownRecord = {
      scope: 'model',
      key,
      until: t + baseMs * Math.min(hits, 4),
      reason: message,
      hits,
    };
    this.modelCooldowns.set(key, record);
    return record;
  }

  reportSuccess(accountId: string, model: string): void {
    this.modelCooldowns.delete(this.modelKey(accountId, model));
    this.accountCooldowns.delete(accountId);
  }

  getSnapshot() {
    const t = this.now;
    const activeModelCooldowns = [...this.modelCooldowns.values()].filter(
      (r) => r.until > t,
    );
    const activeAccountCooldowns = [...this.accountCooldowns.values()].filter(
      (r) => r.until > t,
    );
    return {
      candidates: this.candidates,
      selected: this.select(),
      activeModelCooldowns,
      activeAccountCooldowns,
    };
  }
}
