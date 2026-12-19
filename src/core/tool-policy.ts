import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type ToolRiskLevel = 'low' | 'high';

export interface ToolContext {
  sessionId: string;
  turnId: string;
  sandboxDir: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  /** low=只读/无副作用自动放行；high=有写/删副作用必须挂起等人工批准 */
  riskLevel: ToolRiskLevel;
  execute: (args: Record<string, unknown>, ctx: ToolContext) => Promise<unknown>;
}

/**
 * 将参数对象规范化为按键名递归排序的 JSON 字符串：
 * 确保 `{ a: 1, b: 2 }` 与 `{ b: 2, a: 1 }` 生成完全相同的幂等哈希。
 */
export function canonicalizeArgs(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeArgs(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const sortedKeys = Object.keys(obj).sort();
  const pairs = sortedKeys
    .filter((key) => obj[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${canonicalizeArgs(obj[key])}`);
  return `{${pairs.join(',')}}`;
}

/** 计算工具调用的精确内容摘要（防重放 + 防篡改审批） */
export function hashToolCall(toolName: string, canonicalArgsJson: string): string {
  return crypto
    .createHash('sha256')
    .update(`${toolName}:${canonicalArgsJson}`)
    .digest('hex');
}

/** 将相对路径严格锁定在 sandboxDir 内，杜绝 `../` 路径穿越 */
function resolveSafeSandboxPath(sandboxDir: string, rawPath: string): string {
  const base = path.resolve(sandboxDir);
  fs.mkdirSync(base, { recursive: true });
  const target = path.resolve(base, rawPath);
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error(`Security violation: path escapes sandbox (${rawPath})`);
  }
  return target;
}

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>();

  register(tool: ToolDefinition): void {
    this.tools.set(tool.name, tool);
  }

  get(name: string): ToolDefinition | undefined {
    return this.tools.get(name);
  }

  list(): Array<Pick<ToolDefinition, 'name' | 'description' | 'riskLevel'>> {
    return [...this.tools.values()].map(({ name, description, riskLevel }) => ({
      name,
      description,
      riskLevel,
    }));
  }
}

/** 创建默认工具注册表：包含 2 个只读工具（自动放行）与 2 个写/删高危工具（需人工审批） */
export function createDefaultToolRegistry(): ToolRegistry {
  const registry = new ToolRegistry();

  registry.register({
    name: 'system_status',
    description: '查询沙盒目录文件列表与运行时状态（只读）',
    riskLevel: 'low',
    async execute(_args, ctx) {
      fs.mkdirSync(ctx.sandboxDir, { recursive: true });
      const files = fs.readdirSync(ctx.sandboxDir);
      return {
        sandboxDir: path.basename(ctx.sandboxDir),
        fileCount: files.length,
        files,
        checkedAt: new Date().toISOString(),
      };
    },
  });

  registry.register({
    name: 'read_sandbox_file',
    description: '读取沙盒目录中的文本文件（只读）',
    riskLevel: 'low',
    async execute(args, ctx) {
      const filename = String(args.filename ?? '').trim();
      if (!filename) throw new Error('filename is required');
      const fullPath = resolveSafeSandboxPath(ctx.sandboxDir, filename);
      if (!fs.existsSync(fullPath)) {
        return { exists: false, filename, content: null };
      }
      return {
        exists: true,
        filename,
        content: fs.readFileSync(fullPath, 'utf-8'),
      };
    },
  });

  registry.register({
    name: 'write_sandbox_file',
    description: '写入或覆盖沙盒目录中的文件（高危写操作，需人工批准）',
    riskLevel: 'high',
    async execute(args, ctx) {
      const filename = String(args.filename ?? '').trim();
      const content = String(args.content ?? '');
      if (!filename) throw new Error('filename is required');
      const fullPath = resolveSafeSandboxPath(ctx.sandboxDir, filename);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, content, 'utf-8');
      return {
        written: true,
        filename,
        bytes: Buffer.byteLength(content, 'utf-8'),
      };
    },
  });

  registry.register({
    name: 'delete_sandbox_file',
    description: '删除沙盒目录中的指定文件（高危破坏性操作，需人工批准）',
    riskLevel: 'high',
    async execute(args, ctx) {
      const filename = String(args.filename ?? '').trim();
      if (!filename) throw new Error('filename is required');
      const fullPath = resolveSafeSandboxPath(ctx.sandboxDir, filename);
      if (!fs.existsSync(fullPath)) {
        return { deleted: false, filename, reason: 'file_not_found' };
      }
      fs.unlinkSync(fullPath);
      return { deleted: true, filename };
    },
  });

  return registry;
}
