/**
 * Issue #2B：工具 4 级模糊失败恢复策略
 *
 * 严格区分四类恢复语义，杜绝超时等不确定态下的盲目重试重复写入：
 * - read_only     : 只读无副作用，安全自动重试
 * - idempotent    : 具备幂等键保障，安全自动重试
 * - receipt_write : 需回执确认的写入，仅在未发出前重试；超时/模糊结果冻结待核对
 * - uncertain     : 不确定副作用（如第三方转账/外发消息），一旦异常一律冻结待人工核对
 */

export type ToolRecoveryClass =
  | 'read_only'
  | 'idempotent'
  | 'receipt_write'
  | 'uncertain';

export type RecoveryOutcome =
  | { action: 'succeeded'; attempts: number; result: unknown }
  | { action: 'failed_final'; attempts: number; reason: string }
  | { action: 'uncertain_frozen'; attempts: number; reason: string; requiresManualCheck: true };

export function isAmbiguousFailure(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('timeout') ||
    msg.includes('etimedout') ||
    msg.includes('econnreset') ||
    msg.includes('socket hang up') ||
    msg.includes('502') ||
    msg.includes('504') ||
    msg.includes('aborted') ||
    msg.includes('uncertain')
  );
}

export async function executeWithRecoveryPolicy<T>(options: {
  toolName: string;
  recoveryClass: ToolRecoveryClass;
  maxRetries?: number;
  hasReceipt?: boolean;
  fn: () => Promise<T>;
}): Promise<RecoveryOutcome> {
  const maxRetries = options.maxRetries ?? 2;
  let attempts = 0;

  while (true) {
    attempts += 1;
    try {
      const result = await options.fn();
      return { action: 'succeeded', attempts, result };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      const ambiguous = isAmbiguousFailure(err);

      // 不确定类工具：任何失败均冻结待人工核对，严禁自动重试
      if (options.recoveryClass === 'uncertain') {
        return {
          action: 'uncertain_frozen',
          attempts,
          reason: `[${options.toolName}] uncertain tool frozen after error: ${reason}`,
          requiresManualCheck: true,
        };
      }

      // 需回执写入：遇到超时/断连等模糊态或缺少回执时，一律冻结待人工核对
      if (options.recoveryClass === 'receipt_write' && (ambiguous || !options.hasReceipt)) {
        return {
          action: 'uncertain_frozen',
          attempts,
          reason: `[${options.toolName}] ambiguous receipt_write frozen for manual reconciliation: ${reason}`,
          requiresManualCheck: true,
        };
      }

      // 只读与幂等工具：允许在 maxRetries 内自动重试
      if (attempts <= maxRetries) {
        continue;
      }

      return {
        action: 'failed_final',
        attempts,
        reason,
      };
    }
  }
}
