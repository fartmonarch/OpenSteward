import type { MemoryRow, MessageRow } from '../db.js';
import type { ChatMessage } from '../llm/client.js';

export interface PromptAssemblyInput {
  /** Workspace 基础系统指令（最高优先级，永不裁剪） */
  systemPrompt: string;
  /** 本轮检索到的 Workspace 长期记忆（第二优先级，按预算逐条注入） */
  memories: MemoryRow[];
  /** 当前 Session 的历史对话（按时间正序传入，不含本轮最新用户输入） */
  history: Pick<MessageRow, 'role' | 'content'>[];
  /** 本轮用户输入（必须保留） */
  userInput: string;
  /** 本次组装的总 Token 预算上限（默认 4000） */
  tokenBudget?: number;
  /** 为模型输出预留的 Token 缓冲（默认 512） */
  reserveOutputTokens?: number;
}

export interface PromptBudgetStats {
  tokenBudget: number;
  availableInputBudget: number;
  usedTokens: number;
  rawTotalTokens: number;
  savedTokens: number;
  injectedMemoryCount: number;
  droppedMemoryCount: number;
  injectedHistoryCount: number;
  droppedHistoryCount: number;
}

export interface PromptAssemblyResult {
  messages: ChatMessage[];
  stats: PromptBudgetStats;
}

/**
 * 轻量确定性 Token 估算器（无需加载重型分词器）：
 * - 中文/CJK 字符约 1.5 字符 ≈ 1 token（保守按 0.75 token/字向上取整）
 * - ASCII / 英文约 4 字符 ≈ 1 token
 * - 每条消息额外加 4 token 协议封装开销
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjkCount = 0;
  let otherCount = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x4e00 && code <= 0x9fff) {
      cjkCount += 1;
    } else {
      otherCount += 1;
    }
  }
  return Math.ceil(cjkCount * 0.75 + otherCount / 4) + 4;
}

/**
 * 模块 B2：Prompt 上下文预算组装器（对标 OpenDot 17-prompt-zu-zhuang）
 *
 * 严格注入优先级（由高到低）：
 * 1. System Prompt（前缀稳定，有利于大模型 Prompt Cache 命中）
 * 2. 本轮 User Input（当前意图不可丢）
 * 3. Workspace 长期记忆（按优先级/相关度顺序逐条装入，最多不超过剩余预算的 35%）
 * 4. 历史对话滑动窗口（从最新往最旧倒序装入，优先保留近期上下文，超预算则丢弃最早历史）
 */
export function assemblePromptWithBudget(
  input: PromptAssemblyInput,
): PromptAssemblyResult {
  const tokenBudget = Math.max(256, input.tokenBudget ?? 4000);
  const reserveOutputTokens = Math.min(
    Math.floor(tokenBudget * 0.25),
    Math.max(0, input.reserveOutputTokens ?? 512),
  );
  const availableInputBudget = Math.max(128, tokenBudget - reserveOutputTokens);

  const systemTokens = estimateTokens(input.systemPrompt);
  const userTokens = estimateTokens(input.userInput);

  // 计算如果不裁剪时的原始总 Token，用于统计裁剪节省量
  let rawTotalTokens = systemTokens + userTokens;
  for (const mem of input.memories) {
    rawTotalTokens += estimateTokens(`[${mem.kind}] ${mem.content}`);
  }
  for (const msg of input.history) {
    rawTotalTokens += estimateTokens(msg.content);
  }

  let remaining = Math.max(0, availableInputBudget - systemTokens - userTokens);

  // 1. 注入长期记忆（限制最多占用剩余预算的 35%，避免记忆把近期对话全部挤爆）
  const memoryCap = Math.floor(remaining * 0.35);
  let memoryUsed = 0;
  const selectedMemories: MemoryRow[] = [];

  for (const mem of input.memories) {
    const line = `- [${mem.kind}] ${mem.content}`;
    const cost = estimateTokens(line);
    if (memoryUsed + cost <= memoryCap) {
      selectedMemories.push(mem);
      memoryUsed += cost;
    }
  }
  remaining = Math.max(0, remaining - memoryUsed);

  // 2. 倒序装入历史对话（保留最新上下文，裁剪最老历史）
  const selectedHistory: ChatMessage[] = [];
  let historyUsed = 0;
  for (let i = input.history.length - 1; i >= 0; i -= 1) {
    const item = input.history[i];
    if (item.role === 'system') continue;
    const cost = estimateTokens(item.content);
    if (historyUsed + cost <= remaining) {
      selectedHistory.unshift({ role: item.role, content: item.content });
      historyUsed += cost;
    } else {
      // 一旦遇到超窗的旧消息即停止，保持对话时间连续性，不跳着截断
      break;
    }
  }

  // 3. 按固定顺序组装最终消息数组（System + Memory 放在最前，利于 Prefix Cache）
  const messages: ChatMessage[] = [];
  let mergedSystem = input.systemPrompt.trim();
  if (selectedMemories.length > 0) {
    const memBlock = selectedMemories
      .map((m) => `- [${m.kind}] ${m.content}`)
      .join('\n');
    mergedSystem += `\n\n[Workspace 长期记忆]\n${memBlock}`;
  }
  messages.push({ role: 'system', content: mergedSystem });
  messages.push(...selectedHistory);
  messages.push({ role: 'user', content: input.userInput });

  const usedTokens = systemTokens + userTokens + memoryUsed + historyUsed;
  const savedTokens = Math.max(0, rawTotalTokens - usedTokens);

  return {
    messages,
    stats: {
      tokenBudget,
      availableInputBudget,
      usedTokens,
      rawTotalTokens,
      savedTokens,
      injectedMemoryCount: selectedMemories.length,
      droppedMemoryCount: input.memories.length - selectedMemories.length,
      injectedHistoryCount: selectedHistory.length,
      droppedHistoryCount: input.history.length - selectedHistory.length,
    },
  };
}
