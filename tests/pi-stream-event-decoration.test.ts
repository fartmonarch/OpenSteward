import { describe, expect, it, vi } from 'vitest';
import { RunStreamFence } from '../src/run-stream-fence.js';
import { IpcTurnDeliveryTracker } from '../container/agent-runner/src/ipc-delivery.js';
import {
  runPiQueryAttempt,
  toStreamEvent,
} from '../container/agent-runner/src/runtime/pi/pi-runner.js';
import type {
  AgentRuntime,
  RuntimeEvent,
  RuntimeSession,
} from '../container/agent-runner/src/runtime/types.js';

describe('Pi stream event decoration and post-interrupt suppression', () => {
  it('decorates stream events with queryRunId, turnId and sessionId so RunStreamFence accepts them', () => {
    const containerInput = {
      prompt: 'hi',
      groupFolder: 'main',
      chatJid: 'web:main',
      queryRunId: 'run-42',
      turnId: 'turn-42',
      sessionId: 'sess-fallback',
    };

    const textEvent = toStreamEvent(
      { type: 'text_delta', delta: '你好', sessionId: 'sess-42' },
      containerInput,
    );
    const thinkingEvent = toStreamEvent(
      { type: 'thinking_delta', delta: '思考中' },
      containerInput,
    );

    expect(textEvent).toMatchObject({
      eventType: 'text_delta',
      text: '你好',
      queryRunId: 'run-42',
      turnId: 'turn-42',
      sessionId: 'sess-42',
    });
    expect(thinkingEvent).toMatchObject({
      eventType: 'thinking_delta',
      text: '思考中',
      queryRunId: 'run-42',
      turnId: 'turn-42',
      sessionId: 'sess-fallback',
    });

    const fence = new RunStreamFence();
    fence.start('web:main', 'run-42');
    expect(
      fence.observeExact('web:main', textEvent!.queryRunId!, textEvent!.turnId),
    ).toEqual({ accepted: true, runId: 'run-42' });
  });

  it('suppresses in-flight text_delta events emitted while aborting after interrupt', async () => {
    let listener!: (event: RuntimeEvent) => void;
    let resolvePrompt!: () => void;
    const emit = vi.fn();

    const session = {
      sessionId: 'sess-abort',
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
        // Simulate a late chunk arriving while abort is still in flight.
        listener({
          type: 'text_delta',
          delta: 'should-not-leak',
          sessionId: 'sess-abort',
        });
        resolvePrompt();
      }),
      compact: vi.fn(async () => undefined),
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
      prompt: 'hello',
      containerInput: {
        prompt: 'hello',
        groupFolder: 'main',
        chatJid: 'web:main',
        queryRunId: 'run-int',
        turnId: 'turn-int',
      },
      tracker: new IpcTurnDeliveryTracker([]),
      emit,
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
    expect(emit).not.toHaveBeenCalled();
  });
});
