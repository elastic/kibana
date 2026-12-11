/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EventActorType, TimelineEventType, isAttachmentEvent } from '@kbn/agent-builder-common';
import { createAttachmentStateManager } from '@kbn/agent-builder-server/attachments';
import type { AttachmentTypeDefinition } from '@kbn/agent-builder-server/attachments';
import { AgentPromptType } from '@kbn/agent-builder-common/agents/prompts';
import {
  T1,
  attachmentEventFixture,
  eventsNativeConversation,
  pauseState,
  pausedRoundTimeline,
  promptResponseEvent,
  skillLoadedEventFixture,
  terminatedExecutionEvents,
} from '../../../test_utils/timeline';
import { createSkillLoadLog } from '../runner/utils/skill_load_log';
import {
  RunNoticeEvents,
  inheritedNoticeEvents,
  runTriggerEventId,
  type RunNoticeEventsOptions,
} from './run_notice_events';
import { getPendingTurn } from './utils/conversation_turn';
import { pausedItems } from './utils/notice_placement';

const getTypeDefinition = (type: string) =>
  ({
    id: type,
    validate: (input: unknown) => ({ valid: true, data: input }),
    isReadonly: false,
  }) as unknown as AttachmentTypeDefinition;

const setup = (options: Partial<RunNoticeEventsOptions> = {}) => {
  const attachmentStateManager = createAttachmentStateManager([], { getTypeDefinition });
  const runEvents = new RunNoticeEvents({
    attachmentStateManager,
    roundId: 'r1',
    triggerEventId: 'r1::user_message',
    inputActor: { type: EventActorType.user, id: 'u1' },
    agentId: 'agent-1',
    ...options,
  });
  return { attachmentStateManager, runEvents };
};

describe('RunNoticeEvents', () => {
  it('materializes the incoming message changes as chat_input events linked to the trigger', async () => {
    const { attachmentStateManager, runEvents } = setup();
    await attachmentStateManager.add({ id: 'a1', type: 'text', data: 'x' });

    const [event] = runEvents.drainChatInput();

    expect(event).toMatchObject({
      type: TimelineEventType.attachmentAdded,
      execution_id: 'r1::execution',
      trigger_event_id: 'r1::user_message',
      actor: { type: EventActorType.user, id: 'u1' },
      data: { attachment_id: 'a1', source: 'chat_input', format: 2 },
    });
  });

  it('drains only the given tool calls, as agent execution events', async () => {
    const { attachmentStateManager, runEvents } = setup();
    await attachmentStateManager.forToolCall('c1').add({ id: 'a1', type: 'text', data: 'x' });
    await attachmentStateManager.forToolCall('c2').add({ id: 'a2', type: 'text', data: 'y' });

    const drained = await runEvents.drainToolCalls(['c1']);

    expect(drained.filter(isAttachmentEvent).map((event) => event.data.attachment_id)).toEqual([
      'a1',
    ]);
    expect(drained[0]).toMatchObject({
      actor: { type: EventActorType.agent, id: 'agent-1' },
      data: { source: 'execution', tool_call_id: 'c1' },
    });
    expect(
      runEvents
        .drainRemaining()
        .filter(isAttachmentEvent)
        .map((event) => event.data.attachment_id)
    ).toEqual(['a2']);
  });

  it('lists every materialized event in drain order', async () => {
    const { attachmentStateManager, runEvents } = setup();
    await attachmentStateManager.add({ id: 'a1', type: 'text', data: 'x' });
    runEvents.drainChatInput();
    await attachmentStateManager.forToolCall('c1').add({ id: 'a2', type: 'text', data: 'y' });
    await runEvents.drainToolCalls(['c1']);
    await attachmentStateManager.add({ id: 'a3', type: 'text', data: 'z' });
    runEvents.drainRemaining();

    expect(
      runEvents
        .list()
        .filter(isAttachmentEvent)
        .map((event) => [event.data.attachment_id, event.data.source])
    ).toEqual([
      ['a1', 'chat_input'],
      ['a2', 'execution'],
      ['a3', 'execution'],
    ]);
  });

  describe('onToolCallEvents', () => {
    it('is awaited with the events of the drained tool calls before drainToolCalls resolves', async () => {
      let handled = false;
      const onToolCallEvents = jest.fn(async () => {
        await Promise.resolve();
        handled = true;
      });
      const { attachmentStateManager, runEvents } = setup({ onToolCallEvents });
      await attachmentStateManager.forToolCall('c1').add({ id: 'a1', type: 'text', data: 'x' });

      const drained = await runEvents.drainToolCalls(['c1']);

      expect(onToolCallEvents).toHaveBeenCalledTimes(1);
      expect(onToolCallEvents).toHaveBeenCalledWith(drained);
      expect(handled).toBe(true);
    });

    it('is not called for a batch that produced no events', async () => {
      const onToolCallEvents = jest.fn(async () => {});
      const { attachmentStateManager, runEvents } = setup({ onToolCallEvents });
      await attachmentStateManager.forToolCall('c2').add({ id: 'a2', type: 'text', data: 'y' });

      await runEvents.drainToolCalls(['c1']);

      expect(onToolCallEvents).not.toHaveBeenCalled();
    });

    it('is not called for the incoming message or the rest of the run', async () => {
      const onToolCallEvents = jest.fn(async () => {});
      const { attachmentStateManager, runEvents } = setup({ onToolCallEvents });
      await attachmentStateManager.add({ id: 'a1', type: 'text', data: 'x' });
      runEvents.drainChatInput();
      await attachmentStateManager.add({ id: 'a2', type: 'text', data: 'y' });
      runEvents.drainRemaining();

      expect(onToolCallEvents).not.toHaveBeenCalled();
    });

    it('lets a failing callback fail the drain', async () => {
      const { attachmentStateManager, runEvents } = setup({
        onToolCallEvents: jest.fn().mockRejectedValue(new Error('boom')),
      });
      await attachmentStateManager.forToolCall('c1').add({ id: 'a1', type: 'text', data: 'x' });

      await expect(runEvents.drainToolCalls(['c1'])).rejects.toThrow('boom');
    });
  });
});

describe('inheritedNoticeEvents', () => {
  it('keeps tool changes and earlier resume inputs, not the inputs sent with the user message', () => {
    const timeline = [
      ...pausedRoundTimeline('r1', ['c1']),
      attachmentEventFixture({
        id: 'msg-input',
        source: 'chat_input',
        executionId: 'r1::execution',
        triggerEventId: 'r1::user_message',
      }),
      attachmentEventFixture({ id: 'tool', executionId: 'r1::execution', toolCallId: 'c1' }),
      attachmentEventFixture({
        id: 'resume-input',
        source: 'chat_input',
        executionId: 'r1::execution',
        triggerEventId: 'r1::prompt_response::1',
      }),
    ];
    expect(inheritedNoticeEvents(timeline, 'r1').map((event) => event.id)).toEqual([
      'tool',
      'resume-input',
    ]);
  });
});

describe('runTriggerEventId', () => {
  it('is the round user message for a fresh run', () => {
    expect(runTriggerEventId({ conversation: undefined, roundId: 'r1' })).toBe('r1::user_message');
  });

  it('is the id the next prompt_response gets for a resume', () => {
    expect(
      runTriggerEventId({ conversation: { events: [] }, pendingTurnId: 'r0', roundId: 'r1' })
    ).toBe('r0::prompt_response::1');
  });

  describe('pause, resume, pause again', () => {
    const timeline = [
      ...pausedRoundTimeline('r0', ['c1']),
      promptResponseEvent('r0', 1, 'r0::execution_terminated'),
      ...terminatedExecutionEvents({
        roundId: 'r0',
        index: 1,
        createdAt: T1,
        outcome: {
          type: 'prompt_requested',
          prompts: [
            { id: 'tools.my_tool.confirmation.c2', type: AgentPromptType.confirmation } as never,
          ],
        },
        state: pauseState(['c2']),
      }),
    ];

    it('gives the second resume the next prompt_response id', () => {
      expect(
        runTriggerEventId({ conversation: { events: timeline }, pendingTurnId: 'r0', roundId: 'x' })
      ).toBe('r0::prompt_response::2');
    });

    it('anchors the second resume on the second pause', () => {
      const pendingTurn = getPendingTurn(eventsNativeConversation(timeline));
      expect(pendingTurn?.terminated?.id).toBe('r0::execution::1::execution_terminated');
      expect(pendingTurn?.terminated && pausedItems(pendingTurn.terminated)).toEqual([
        { type: 'tool_call', tool_call_id: 'c2' },
      ]);
    });
  });
});

describe('RunNoticeEvents with skill loads', () => {
  const setupWithSkillLoads = (options: Partial<RunNoticeEventsOptions> = {}) => {
    const skillLoads = createSkillLoadLog();
    return { skillLoads, ...setup({ skillLoads, ...options }) };
  };

  it('materializes the skill loads of the given tool calls as agent skill_loaded events', async () => {
    const { skillLoads, runEvents } = setupWithSkillLoads();
    skillLoads.record({ skill_id: 'skill-a', tool_call_id: 'c1' });
    skillLoads.record({ skill_id: 'skill-b', tool_call_id: 'c2' });

    const drained = await runEvents.drainToolCalls(['c1']);

    expect(drained).toEqual([
      {
        id: expect.any(String),
        type: TimelineEventType.skillLoaded,
        created_at: expect.any(String),
        actor: { type: EventActorType.agent, id: 'agent-1' },
        execution_id: 'r1::execution',
        trigger_event_id: 'r1::user_message',
        data: { skill_id: 'skill-a', tool_call_id: 'c1' },
      },
    ]);
  });

  it('leaves the loads of other tool calls for the rest of the run', async () => {
    const { skillLoads, runEvents } = setupWithSkillLoads();
    skillLoads.record({ skill_id: 'skill-a', tool_call_id: 'c1' });
    skillLoads.record({ skill_id: 'skill-b', tool_call_id: 'nested' });
    await runEvents.drainToolCalls(['c1']);

    expect(runEvents.drainRemaining()).toEqual([
      expect.objectContaining({
        type: TimelineEventType.skillLoaded,
        data: { skill_id: 'skill-b', tool_call_id: 'nested' },
      }),
    ]);
    expect(runEvents.drainRemaining()).toEqual([]);
  });

  it('drains the attachment changes of a tool batch, then its skill loads', async () => {
    const { attachmentStateManager, skillLoads, runEvents } = setupWithSkillLoads();
    skillLoads.record({ skill_id: 'skill-a', tool_call_id: 'c1' });
    await attachmentStateManager.forToolCall('c1').add({ id: 'a1', type: 'text', data: 'x' });

    const drained = await runEvents.drainToolCalls(['c1']);

    expect(drained.map((event) => event.type)).toEqual([
      TimelineEventType.attachmentAdded,
      TimelineEventType.skillLoaded,
    ]);
  });

  it('lists the skill loads with the attachment events, in drain order', async () => {
    const { attachmentStateManager, skillLoads, runEvents } = setupWithSkillLoads();
    await attachmentStateManager.add({ id: 'a1', type: 'text', data: 'x' });
    runEvents.drainChatInput();
    skillLoads.record({ skill_id: 'skill-a', tool_call_id: 'c1' });
    await runEvents.drainToolCalls(['c1']);
    await attachmentStateManager.add({ id: 'a2', type: 'text', data: 'y' });
    runEvents.drainRemaining();

    expect(runEvents.list().map((event) => event.type)).toEqual([
      TimelineEventType.attachmentAdded,
      TimelineEventType.skillLoaded,
      TimelineEventType.attachmentAdded,
    ]);
  });

  it('does not take the skill loads for the incoming message', () => {
    const { skillLoads, runEvents } = setupWithSkillLoads();
    skillLoads.record({ skill_id: 'skill-a', tool_call_id: 'c1' });

    expect(runEvents.drainChatInput()).toEqual([]);
    expect(runEvents.drainRemaining()).toHaveLength(1);
  });

  it('awaits onToolCallEvents with a batch that only loaded a skill', async () => {
    const onToolCallEvents = jest.fn(async () => {});
    const { skillLoads, runEvents } = setupWithSkillLoads({ onToolCallEvents });
    skillLoads.record({ skill_id: 'skill-a', tool_call_id: 'c1' });

    const drained = await runEvents.drainToolCalls(['c1']);

    expect(drained).toHaveLength(1);
    expect(onToolCallEvents).toHaveBeenCalledWith(drained);
  });

  it('drains no skill loads without a log', async () => {
    const { runEvents } = setup();

    expect(await runEvents.drainToolCalls(['c1'])).toEqual([]);
    expect(runEvents.drainRemaining()).toEqual([]);
  });
});

describe('inheritedNoticeEvents with skill loads', () => {
  it('keeps the skill loads of the paused round', () => {
    const timeline = [
      ...pausedRoundTimeline('r1', ['c1']),
      skillLoadedEventFixture({ id: 'loaded', executionId: 'r1::execution', toolCallId: 'c1' }),
      skillLoadedEventFixture({
        id: 'other-round',
        executionId: 'r0::execution',
        toolCallId: 'c0',
      }),
    ];

    expect(inheritedNoticeEvents(timeline, 'r1').map((event) => event.id)).toEqual(['loaded']);
  });
});

describe('RunNoticeEvents skill load event ids', () => {
  it('gives each skill_loaded event its own id, as the attachment events have: the store keys events by id', async () => {
    const skillLoads = createSkillLoadLog();
    const { runEvents } = setup({ skillLoads });
    skillLoads.record({ skill_id: 'skill-a', tool_call_id: 'c1' });
    skillLoads.record({ skill_id: 'skill-b', tool_call_id: 'c1' });
    skillLoads.record({ skill_id: 'skill-c', tool_call_id: 'nested' });

    const ids = [...(await runEvents.drainToolCalls(['c1'])), ...runEvents.drainRemaining()].map(
      (event) => event.id
    );

    expect(ids).toEqual([expect.any(String), expect.any(String), expect.any(String)]);
    expect(new Set(ids).size).toBe(3);
  });
});
