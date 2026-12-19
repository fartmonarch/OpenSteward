import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { renameDirectoryWithRetry } from '../src/plugin-importer.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('renameDirectoryWithRetry', () => {
  it('retries transient EPERM errors and succeeds via rename', async () => {
    const root = makeTempDir('pi-rename-');
    const src = path.join(root, 'src');
    const target = path.join(root, 'target');
    fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(path.join(src, 'ok.txt'), 'ok');

    let attempts = 0;
    const outcome = await renameDirectoryWithRetry(src, target, {
      maxRetries: 3,
      baseDelayMs: 1,
      renameFn: (oldPath, newPath) => {
        attempts += 1;
        if (attempts < 3) {
          const err = new Error('transient lock') as NodeJS.ErrnoException;
          err.code = 'EPERM';
          throw err;
        }
        fs.renameSync(oldPath, newPath);
      },
    });

    expect(outcome).toBe('renamed');
    expect(attempts).toBe(3);
    expect(fs.existsSync(path.join(target, 'ok.txt'))).toBe(true);
  });

  it('falls back to copy when transient EPERM exhausts retries', async () => {
    const root = makeTempDir('pi-fallback-');
    const src = path.join(root, 'src');
    const target = path.join(root, 'target');
    fs.mkdirSync(path.join(src, '.claude-plugin'), { recursive: true });
    fs.writeFileSync(
      path.join(src, '.claude-plugin', 'plugin.json'),
      JSON.stringify({ name: 'demo' }),
    );

    const outcome = await renameDirectoryWithRetry(src, target, {
      maxRetries: 2,
      baseDelayMs: 1,
      renameFn: () => {
        const err = new Error('locked') as NodeJS.ErrnoException;
        err.code = 'EPERM';
        throw err;
      },
    });

    expect(outcome).toBe('copied_fallback');
    expect(
      fs.existsSync(path.join(target, '.claude-plugin', 'plugin.json')),
    ).toBe(true);
  });

  it('rethrows non-transient errors immediately without retrying', async () => {
    const root = makeTempDir('pi-fatal-');
    const src = path.join(root, 'src');
    const target = path.join(root, 'target');
    let attempts = 0;

    await expect(
      renameDirectoryWithRetry(src, target, {
        maxRetries: 4,
        baseDelayMs: 1,
        renameFn: () => {
          attempts += 1;
          const err = new Error('cross-device link') as NodeJS.ErrnoException;
          err.code = 'EXDEV';
          throw err;
        },
      }),
    ).rejects.toThrow('cross-device link');

    expect(attempts).toBe(1);
  });
});
