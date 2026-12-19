import { estimateTokens } from './prompt-budget.js';

/**
 * Issue #3B：模型实际窗口占比动态核算与预警/熔断守卫
 */
export interface ContextBudgetCheckInput {
  modelWindowTokens: number;
  systemPrompt: string;
  memoryBlock: string;
  mcpToolSchemas: Array<{ name: string; schemaJson: string }>;
  /** 预警占比阈值（默认 0.65，即 65%） */
  warningRatio?: number;
  /** 熔断占比阈值（默认 0.85，即 85%） */
  circuitBreakRatio?: number;
}

export interface ContextBudgetCheckResult {
  status: 'ok' | 'warning' | 'circuit_break';
  modelWindowTokens: number;
  systemTokens: number;
  memoryTokens: number;
  mcpToolTokens: number;
  totalOverheadTokens: number;
  overheadRatio: number;
  remainingForHistoryAndOutput: number;
  warningRatio: number;
  circuitBreakRatio: number;
  message: string;
}

export function evaluateContextBudget(
  input: ContextBudgetCheckInput,
): ContextBudgetCheckResult {
  const windowSize = Math.max(1024, input.modelWindowTokens);
  const warningRatio = input.warningRatio ?? 0.65;
  const circuitBreakRatio = input.circuitBreakRatio ?? 0.85;

  const systemTokens = estimateTokens(input.systemPrompt);
  const memoryTokens = estimateTokens(input.memoryBlock);
  const mcpToolTokens = input.mcpToolSchemas.reduce(
    (sum, tool) => sum + estimateTokens(`${tool.name}:${tool.schemaJson}`),
    0,
  );
  const totalOverheadTokens = systemTokens + memoryTokens + mcpToolTokens;
  const overheadRatio = Number((totalOverheadTokens / windowSize).toFixed(4));
  const remainingForHistoryAndOutput = Math.max(0, windowSize - totalOverheadTokens);

  let status: ContextBudgetCheckResult['status'] = 'ok';
  let message = `上下文基础占比 ${(overheadRatio * 100).toFixed(1)}%，处于安全区间`;

  if (overheadRatio >= circuitBreakRatio) {
    status = 'circuit_break';
    message = `触发熔断：系统提示词/记忆/MCP 工具已占模型窗口 ${(overheadRatio * 100).toFixed(1)}%（阈值 ${(circuitBreakRatio * 100).toFixed(0)}%），阻止启动以避免超窗`;
  } else if (overheadRatio >= warningRatio) {
    status = 'warning';
    message = `触发预警：系统提示词/记忆/MCP 工具已占模型窗口 ${(overheadRatio * 100).toFixed(1)}%（阈值 ${(warningRatio * 100).toFixed(0)}%），建议裁剪工具或记忆`;
  }

  return {
    status,
    modelWindowTokens: windowSize,
    systemTokens,
    memoryTokens,
    mcpToolTokens,
    totalOverheadTokens,
    overheadRatio,
    remainingForHistoryAndOutput,
    warningRatio,
    circuitBreakRatio,
    message,
  };
}
