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

/** 本次 Prompt 预算裁剪与组装的统计信息（用于监控、日志与评测断言） */
export interface PromptBudgetStats {
  /** 生效的总 Token 预算上限 */
  tokenBudget: number;
  /** 扣除输出缓冲后，实际可供输入使用的 Token 预算 */
  availableInputBudget: number;
  /** 裁剪组装后最终实际占用的估算 Token 数 */
  usedTokens: number;
  /** 不做任何裁剪时的原始总估算 Token 数 */
  rawTotalTokens: number;
  /** 本次预算裁剪节省的 Token 数（rawTotalTokens - usedTokens，最低为 0） */
  savedTokens: number;
  /** 成功注入的长期记忆条数 */
  injectedMemoryCount: number;
  /** 因超出记忆预算配额而被丢弃的长期记忆条数 */
  droppedMemoryCount: number;
  /** 成功保留的历史对话条数 */
  injectedHistoryCount: number;
  /** 因超出剩余输入预算而被裁剪掉的较早历史对话条数 */
  droppedHistoryCount: number;
}

/** Prompt 预算组装器的输出结果 */
export interface PromptAssemblyResult {
  /** 按固定顺序组装完成、可直接发给大模型 API 的消息数组 */
  messages: ChatMessage[];
  /** 本次组装与裁剪的详细 Token 统计指标 */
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
  let cjkCount = 0; // 中文/CJK 统一表意文字计数
  let otherCount = 0; // 英文、数字、标点等其他字符计数
  for (const ch of text) {
    // 取 Unicode 码点，避免 emoji 等代理对字符被错误拆成两个 UTF-16 单元统计
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x4e00 && code <= 0x9fff) {
      cjkCount += 1;
    } else {
      otherCount += 1;
    }
  }
  // 向上取整做保守估算，避免低估导致实际请求超窗；末尾 +4 为单条消息的角色/边界协议开销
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
  // 总预算至少保留 256 token，防止极端小配置导致无法组装最基本指令
  const tokenBudget = Math.max(256, input.tokenBudget ?? 4000);
  // 为模型回复预留缓冲：最多不超过总预算的 25%，避免输出预留把输入空间吃空
  const reserveOutputTokens = Math.min(
    Math.floor(tokenBudget * 0.25),
    Math.max(0, input.reserveOutputTokens ?? 512),
  );
  // 实际可用于组装输入内容的预算，兜底至少 128 token
  const availableInputBudget = Math.max(128, tokenBudget - reserveOutputTokens);

  // 先扣除必须保留的两项：System Prompt 和本轮 User Input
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

  // 扣除必填项后，留给「长期记忆 + 历史对话」的动态预算池
  let remaining = Math.max(0, availableInputBudget - systemTokens - userTokens);

  // 1. 注入长期记忆（限制最多占用剩余预算的 35%，避免记忆把近期对话全部挤爆）
  const memoryCap = Math.floor(remaining * 0.35);
  let memoryUsed = 0;
  const selectedMemories: MemoryRow[] = [];

  for (const mem of input.memories) {
    const line = `- [${mem.kind}] ${mem.content}`;
    const cost = estimateTokens(line);
    // 记忆彼此独立：某条较长放不下时直接跳过，继续尝试后面的较短记忆
    if (memoryUsed + cost <= memoryCap) {
      selectedMemories.push(mem);
      memoryUsed += cost;
    }
  }
  // 从动态预算池中扣除已装入记忆的 Token，剩下的全部留给历史对话
  remaining = Math.max(0, remaining - memoryUsed);

  // 2. 倒序装入历史对话（保留最新上下文，裁剪最老历史）
  const selectedHistory: ChatMessage[] = [];
  let historyUsed = 0;
  for (let i = input.history.length - 1; i >= 0; i -= 1) {
    const item = input.history[i];
    // 过滤掉历史中可能混入的 system 消息，避免与顶部统一合并的 System Prompt 重复
    if (item.role === 'system') continue;
    const cost = estimateTokens(item.content);
    if (historyUsed + cost <= remaining) {
      // 因为是倒序遍历，用 unshift 头插还原回「旧 → 新」的正常时间顺序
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
  // 最终顺序：System（含长期记忆） → 连续近期历史对话 → 本轮用户输入
  messages.push({ role: 'system', content: mergedSystem });
  messages.push(...selectedHistory);
  messages.push({ role: 'user', content: input.userInput });

  // 汇总本次实际使用量与相对原始输入的节省量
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
