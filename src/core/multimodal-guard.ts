/**
 * Issue #3C：多模态成本治理（历史图片归档占位符 + 实时截图有界内存池单次注入用后擦除）
 */

export interface MultimodalTurnMessage {
  role: 'user' | 'assistant';
  content: string;
  imageRefs?: Array<{ id: string; mimeType: string; byteSize: number }>;
}

/**
 * 裁剪历史消息中的图片负载，仅保留轻量归档占位符，防止长对话视觉 Token 滚雪球膨胀。
 */
export function archiveHistoricalImages(
  history: MultimodalTurnMessage[],
): {
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  archivedImageCount: number;
  estimatedSavedTokens: number;
} {
  let archivedImageCount = 0;
  let estimatedSavedTokens = 0;

  const messages = history.map((msg) => {
    if (!msg.imageRefs || msg.imageRefs.length === 0) {
      return { role: msg.role, content: msg.content };
    }
    const placeholders = msg.imageRefs.map((img) => {
      archivedImageCount += 1;
      // 保守按每张图片 ~850 visual tokens 估算裁剪节省量
      estimatedSavedTokens += 850;
      return `[Archived Image: ${img.id}, ${img.mimeType}, ${img.byteSize}B]`;
    });
    const combined = [msg.content.trim(), ...placeholders].filter(Boolean).join('\n');
    return { role: msg.role, content: combined };
  });

  return { messages, archivedImageCount, estimatedSavedTokens };
}

export interface EphemeralScreenshotEntry {
  id: string;
  sessionId: string;
  mimeType: string;
  base64Data: string;
  byteSize: number;
  createdAt: string;
}

/**
 * 有界实时截图内存池：
 * - 单次注入（consumeOnce）：读取后立刻从内存池擦除，绝不残留到下一轮对话。
 * - 有界容量（maxEntries / maxTotalBytes）：超出上限按最旧顺序（FIFO/LRU）主动淘汰。
 */
export class EphemeralScreenshotPool {
  private readonly pool = new Map<string, EphemeralScreenshotEntry>();
  private totalBytes = 0;

  constructor(
    private readonly maxEntries = 8,
    private readonly maxTotalBytes = 8 * 1024 * 1024, // 8 MiB
  ) {}

  put(entry: Omit<EphemeralScreenshotEntry, 'createdAt' | 'byteSize'>): EphemeralScreenshotEntry {
    const byteSize = Buffer.byteLength(entry.base64Data, 'utf-8');
    if (this.pool.has(entry.id)) {
      const prev = this.pool.get(entry.id)!;
      this.totalBytes -= prev.byteSize;
      this.pool.delete(entry.id);
    }

    // 超容量淘汰最老条目
    while (
      this.pool.size >= this.maxEntries ||
      (this.totalBytes + byteSize > this.maxTotalBytes && this.pool.size > 0)
    ) {
      const oldestKey = this.pool.keys().next().value;
      if (!oldestKey) break;
      const oldest = this.pool.get(oldestKey)!;
      this.totalBytes -= oldest.byteSize;
      this.pool.delete(oldestKey);
    }

    const stored: EphemeralScreenshotEntry = {
      ...entry,
      byteSize,
      createdAt: new Date().toISOString(),
    };
    this.pool.set(stored.id, stored);
    this.totalBytes += byteSize;
    return stored;
  }

  /** 单次消费并立即擦除，防止下一轮对话重复发送大图 */
  consumeOnce(id: string): EphemeralScreenshotEntry | null {
    const entry = this.pool.get(id);
    if (!entry) return null;
    this.pool.delete(id);
    this.totalBytes = Math.max(0, this.totalBytes - entry.byteSize);
    return entry;
  }

  getStats() {
    return {
      entryCount: this.pool.size,
      maxEntries: this.maxEntries,
      totalBytes: this.totalBytes,
      maxTotalBytes: this.maxTotalBytes,
      ids: [...this.pool.keys()],
    };
  }
}
