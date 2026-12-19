import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Issue #1C：六层固定优先级多源能力装配器（Skill + MCP）
 *
 * 优先级由低到高（后者覆盖前者同名能力）：
 * 1. builtin   (内置只读基座)
 * 2. host      (宿主机全局配置)
 * 3. project   (项目仓库配置)
 * 4. managed   (团队/管理员托管下发)
 * 5. workspace (工作区专属覆盖)
 * 6. plugin    (插件生态显式覆盖)
 */
export const CAPABILITY_LAYERS = [
  'builtin',
  'host',
  'project',
  'managed',
  'workspace',
  'plugin',
] as const;

export type CapabilityLayer = (typeof CAPABILITY_LAYERS)[number];
export type CapabilityKind = 'skill' | 'mcp';

export interface CapabilityEntry {
  kind: CapabilityKind;
  name: string;
  layer: CapabilityLayer;
  /** 源目录路径（用于生成容器只读挂载清单） */
  sourcePath: string;
  /** 目录内全部文件的相对路径与内容（或直接由磁盘扫描） */
  files?: Record<string, string>;
  description?: string;
  enabled?: boolean;
}

export interface EffectiveCapability {
  kind: CapabilityKind;
  name: string;
  winningLayer: CapabilityLayer;
  sourcePath: string;
  contentHash: string;
  overriddenLayers: CapabilityLayer[];
  mountTarget: string;
  readOnly: true;
  description: string;
}

export interface CapabilityManifest {
  generatedAt: string;
  manifestHash: string;
  entries: EffectiveCapability[];
  conflicts: Array<{
    kind: CapabilityKind;
    name: string;
    winner: CapabilityLayer;
    overridden: CapabilityLayer[];
  }>;
  containerMounts: Array<{
    source: string;
    target: string;
    mode: 'ro';
  }>;
}

/** 计算单个能力目录的全内容确定性 SHA-256 哈希 */
export function hashDirectoryContents(
  files: Record<string, string>,
): string {
  const hash = crypto.createHash('sha256');
  const sortedPaths = Object.keys(files).sort();
  for (const relPath of sortedPaths) {
    hash.update(relPath);
    hash.update('\0');
    hash.update(files[relPath]);
    hash.update('\0');
  }
  return hash.digest('hex');
}

/** 从真实磁盘目录递归读取文件并计算内容哈希（用于生产挂载校验） */
export function scanDirectoryFiles(dirPath: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!fs.existsSync(dirPath)) return result;

  const walk = (current: string) => {
    const items = fs.readdirSync(current, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const item of items) {
      const full = path.join(current, item.name);
      if (item.isDirectory()) {
        walk(full);
      } else if (item.isFile()) {
        const rel = path.relative(dirPath, full).replace(/\\/g, '/');
        result[rel] = fs.readFileSync(full, 'utf-8');
      }
    }
  };
  walk(dirPath);
  return result;
}

/** 按 6 层固定优先级合并 Skill 与 MCP 同名冲突，生成生效清单与只读挂载计划 */
export function assembleCapabilities(
  inputs: CapabilityEntry[],
): CapabilityManifest {
  const rank = new Map<CapabilityLayer, number>(
    CAPABILITY_LAYERS.map((layer, idx) => [layer, idx]),
  );

  // 按 kind:name 分组
  const grouped = new Map<string, CapabilityEntry[]>();
  for (const entry of inputs) {
    if (entry.enabled === false) continue;
    const key = `${entry.kind}:${entry.name}`;
    const list = grouped.get(key) ?? [];
    list.push(entry);
    grouped.set(key, list);
  }

  const entries: EffectiveCapability[] = [];
  const conflicts: CapabilityManifest['conflicts'] = [];

  for (const [, list] of [...grouped.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    const sorted = [...list].sort(
      (a, b) => (rank.get(a.layer) ?? 0) - (rank.get(b.layer) ?? 0),
    );
    const winner = sorted[sorted.length - 1];
    const overridden = sorted.slice(0, -1).map((x) => x.layer);

    const files = winner.files ?? scanDirectoryFiles(winner.sourcePath);
    const contentHash = hashDirectoryContents(files);
    const mountTarget =
      winner.kind === 'skill'
        ? `/workspace/.skills/${winner.name}`
        : `/workspace/.mcp/${winner.name}`;

    entries.push({
      kind: winner.kind,
      name: winner.name,
      winningLayer: winner.layer,
      sourcePath: winner.sourcePath,
      contentHash,
      overriddenLayers: overridden,
      mountTarget,
      readOnly: true,
      description: winner.description ?? '',
    });

    if (overridden.length > 0) {
      conflicts.push({
        kind: winner.kind,
        name: winner.name,
        winner: winner.layer,
        overridden,
      });
    }
  }

  // 生成整份清单的组合内容哈希（任一能力新增/删除/改内容都会变动）
  const manifestHasher = crypto.createHash('sha256');
  for (const e of entries) {
    manifestHasher.update(
      `${e.kind}:${e.name}@${e.winningLayer}#${e.contentHash}\n`,
    );
  }

  return {
    generatedAt: new Date().toISOString(),
    manifestHash: manifestHasher.digest('hex'),
    entries,
    conflicts,
    containerMounts: entries.map((e) => ({
      source: e.sourcePath,
      target: e.mountTarget,
      mode: 'ro',
    })),
  };
}
