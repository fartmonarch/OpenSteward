import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentSession } from '@earendil-works/pi-coding-agent';
import { IpcTurnDeliveryTracker } from '../container/agent-runner/src/ipc-delivery.js';
import { runPiQueryAttempt } from '../container/agent-runner/src/runtime/pi/pi-runner.js';
import { PiRuntimeSession } from '../container/agent-runner/src/runtime/pi/pi-session.js';
import type {
  AgentRuntime,
  RuntimeEvent,
  RuntimeSession,
} from '../container/agent-runner/src/runtime/types.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup on Windows NTFS.
    }
  }
});

describe('Pi session rollback on cancelled zero-output turns', () => {
  it('rolls back session leaf when interrupted before any visible text is emitted', async () => {
    const rollbackToLeaf = vi.fn();
    let resolvePrompt!: () => void;
    const session = {
      sessionId: 'sess-rb-1',
      isStreaming: true,
      prompt: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolvePrompt = resolve;
          }),
      ),
      steer: vi.fn(async () => undefined),
      followUp: vi.fn(async () => undefined),
      abort: vi.fn(async () => {
        resolvePrompt();
      }),
      compact: vi.fn(async () => undefined),
      snapshotLeaf: vi.fn(() => 'leaf-before-cancel'),
      rollbackToLeaf,
      subscribe: vi.fn(() => () => undefined),
      dispose: vi.fn(),
    } as unknown as RuntimeSession;

    const runtime: AgentRuntime = {
      kind: 'pi',
      createSession: vi.fn(async () => session),
    };

    const result = await runPiQueryAttempt({
      runtime,
      sessionOptions: {
        cwd: '/tmp/group',
        sessionDir: '/tmp/sessions',
        systemPrompt: 'system',
        allowedTools: [],
        customTools: [],
      },
      prompt: 'ghost question',
      containerInput: {
        prompt: 'ghost question',
        groupFolder: 'main',
        chatJid: 'web:main',
        queryRunId: 'run-rb-1',
        turnId: 'turn-rb-1',
      },
      tracker: new IpcTurnDeliveryTracker([]),
      emit: vi.fn(),
      log: vi.fn(),
      drainInput: () => [],
      shouldClose: () => false,
      shouldInterrupt: () => true,
      acceptIpcMessagesDuringQuery: false,
      onSessionId: vi.fn(),
      onTurnActivated: vi.fn(),
      onTurnCompleted: vi.fn(),
    });

    expect(result.interruptedDuringQuery).toBe(true);
    expect(rollbackToLeaf).toHaveBeenCalledTimes(1);
    expect(rollbackToLeaf).toHaveBeenCalledWith('leaf-before-cancel');
  });

  it('does not roll back when visible text was already emitted before interrupt', async () => {
    const rollbackToLeaf = vi.fn();
    let listener!: (event: RuntimeEvent) => void;
    let resolvePrompt!: () => void;
    let interrupt = false;

    const session = {
      sessionId: 'sess-rb-2',
      isStreaming: true,
      prompt: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolvePrompt = resolve;
            listener({
              type: 'text_delta',
              delta: 'partial answer',
              sessionId: 'sess-rb-2',
            });
            interrupt = true;
          }),
      ),
      steer: vi.fn(async () => undefined),
      followUp: vi.fn(async () => undefined),
      abort: vi.fn(async () => {
        resolvePrompt();
      }),
      compact: vi.fn(async () => undefined),
      snapshotLeaf: vi.fn(() => 'leaf-before-partial'),
      rollbackToLeaf,
      subscribe: vi.fn((cb: (event: RuntimeEvent) => void) => {
        listener = cb;
        return () => undefined;
      }),
      dispose: vi.fn(),
    } as unknown as RuntimeSession;

    const runtime: AgentRuntime = {
      kind: 'pi',
      createSession: vi.fn(async () => session),
    };

    const result = await runPiQueryAttempt({
      runtime,
      sessionOptions: {
        cwd: '/tmp/group',
        sessionDir: '/tmp/sessions',
        systemPrompt: 'system',
        allowedTools: [],
        customTools: [],
      },
      prompt: 'visible question',
      containerInput: {
        prompt: 'visible question',
        groupFolder: 'main',
        chatJid: 'web:main',
        queryRunId: 'run-rb-2',
        turnId: 'turn-rb-2',
      },
      tracker: new IpcTurnDeliveryTracker([]),
      emit: vi.fn(),
      log: vi.fn(),
      drainInput: () => [],
      shouldClose: () => false,
      shouldInterrupt: () => interrupt,
      acceptIpcMessagesDuringQuery: false,
      onSessionId: vi.fn(),
      onTurnActivated: vi.fn(),
      onTurnCompleted: vi.fn(),
    });

    expect(result.interruptedDuringQuery).toBe(true);
    expect(rollbackToLeaf).not.toHaveBeenCalled();
  });

  it('atomically truncates the persisted jsonl file to the kept branch in PiRuntimeSession.rollbackToLeaf', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-rb-'));
    tempDirs.push(dir);
    const sessionFile = path.join(dir, 'session.jsonl');
    const header = { type: 'session', version: 3, id: 'sess-disk' };
    const entry1 = { type: 'message', id: 'e1', message: { role: 'user' } };
    const entry2 = { type: 'message', id: 'e2', message: { role: 'assistant' } };
    const ghostUser = { type: 'message', id: 'e3', message: { role: 'user' } };
    const ghostAssistant = {
      type: 'message',
      id: 'e4',
      message: { role: 'assistant', stopReason: 'aborted' },
    };
    fs.writeFileSync(
      sessionFile,
      [header, entry1, entry2, ghostUser, ghostAssistant]
        .map((e) => JSON.stringify(e))
        .join('\n') + '\n',
      'utf8',
    );

    let leafId: string | null = 'e4';
    const agent = {
      streamFunction: vi.fn(),
      state: { messages: [entry1.message, entry2.message, ghostUser.message, ghostAssistant.message] },
    };
    const fakeSession = {
      sessionId: 'sess-disk',
      isStreaming: false,
      agent,
      sessionManager: {
        getLeafId: () => leafId,
        resetLeaf: () => {
          leafId = null;
        },
        branch: (id: string) => {
          leafId = id;
        },
        buildSessionContext: () => ({
          messages: leafId === 'e2' ? [entry1.message, entry2.message] : [],
        }),
        getSessionFile: () => sessionFile,
        getHeader: () => header,
        getBranch: (id?: string) => (id === 'e2' ? [entry1, entry2] : []),
      },
      subscribe: vi.fn(() => () => undefined),
      dispose: vi.fn(),
    } as unknown as AgentSession;

    const runtimeSession = new PiRuntimeSession(fakeSession);
    expect(runtimeSession.snapshotLeaf()).toBe('e4');
    runtimeSession.rollbackToLeaf('e2');

    expect(leafId).toBe('e2');
    expect(agent.state.messages).toEqual([entry1.message, entry2.message]);
    const persisted = fs
      .readFileSync(sessionFile, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(persisted).toEqual([header, entry1, entry2]);
  });
});
