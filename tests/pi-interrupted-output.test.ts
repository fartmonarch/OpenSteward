import { describe, expect, it, vi } from 'vitest';
import {
  IpcTurnDeliveryTracker,
  type IpcDeliveryReceipt,
} from '../container/agent-runner/src/ipc-delivery.js';
import {
  buildPiInterruptedOutput,
  runPiQueryAttempt,
} from '../container/agent-runner/src/runtime/pi/pi-runner.js';
import type {
  AgentRuntime,
  RuntimeSession,
} from '../container/agent-runner/src/runtime/types.js';

function createAbortableSession(): {
  session: RuntimeSession;
  abort: ReturnType<typeof vi.fn>;
} {
  let resolvePrompt!: () => void;
  const abort = vi.fn(async () => {
    resolvePrompt();
  });
  const session = {
    sessionId: 'sess-pi-1',
    isStreaming: true,
    prompt: vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolvePrompt = resolve;
        }),
    ),
    steer: vi.fn(async () => undefined),
    followUp: vi.fn(async () => undefined),
    abort,
    compact: vi.fn(async () => undefined),
    subscribe: vi.fn(() => () => undefined),
    dispose: vi.fn(),
  } as unknown as RuntimeSession;
  return { session, abort };
}

describe('Pi runner interrupted output contract', () => {
  it('emits an interrupted status frame without empty ipcReceipts', () => {
    const output = buildPiInterruptedOutput({
      queryRunId: 'run-1',
      turnId: 'turn-1',
      sessionId: 'sess-1',
      cancelledIpcReceipts: [],
    });

    expect(output).toEqual({
      status: 'stream',
      result: null,
      streamEvent: {
        eventType: 'status',
        statusText: 'interrupted',
        queryRunId: 'run-1',
        turnId: 'turn-1',
        sessionId: 'sess-1',
      },
      newSessionId: 'sess-1',
      turnId: 'turn-1',
      sessionId: 'sess-1',
    });
    expect('ipcReceipts' in output).toBe(false);
  });

  it('forwards cancelledIpcReceipts when present', () => {
    const receipt: IpcDeliveryReceipt = {
      deliveryId: 'delivery-1',
      messageFile: 'msg-1.json',
      source: 'web',
    } as IpcDeliveryReceipt;

    const output = buildPiInterruptedOutput({
      queryRunId: 'run-2',
      turnId: 'turn-2',
      sessionId: 'sess-2',
      cancelledIpcReceipts: [receipt],
    });

    expect(output.ipcReceipts).toEqual([receipt]);
    expect(output.streamEvent?.eventType).toBe('status');
    expect(output.streamEvent?.statusText).toBe('interrupted');
  });

  it('returns interruptedDuringQuery and cancelledIpcReceipts when shouldInterrupt fires', async () => {
    const { session, abort } = createAbortableSession();
    const runtime: AgentRuntime = {
      kind: 'pi',
      createSession: vi.fn(async () => session),
    };
    const receipt = {
      deliveryId: 'delivery-abort',
      messageFile: 'abort.json',
      source: 'web',
    } as IpcDeliveryReceipt;
    const tracker = new IpcTurnDeliveryTracker([
      { text: 'hello', receipt },
    ]);

    const result = await runPiQueryAttempt({
      runtime,
      sessionOptions: {
        cwd: '/tmp/group',
        sessionDir: '/tmp/sessions',
        systemPrompt: 'system',
        allowedTools: [],
        customTools: [],
      },
      prompt: 'hello',
      containerInput: {
        prompt: 'hello',
        groupFolder: 'main',
        chatJid: 'web:main',
        queryRunId: 'run-abort',
        turnId: 'turn-abort',
      },
      tracker,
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

    expect(abort).toHaveBeenCalledTimes(1);
    expect(result.interruptedDuringQuery).toBe(true);
    expect(result.durableInputTurnCompleted).toBe(false);
    expect(result.cancelledIpcReceipts).toEqual([receipt]);

    const frame = buildPiInterruptedOutput({
      queryRunId: 'run-abort',
      turnId: 'turn-abort',
      sessionId: result.newSessionId,
      cancelledIpcReceipts: result.cancelledIpcReceipts,
    });
    expect(frame.streamEvent?.statusText).toBe('interrupted');
    expect(frame.ipcReceipts).toEqual([receipt]);
  });
});
