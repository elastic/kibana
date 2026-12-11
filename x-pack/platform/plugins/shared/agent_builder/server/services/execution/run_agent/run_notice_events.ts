/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import type {
  AttachmentEventSource,
  AttachmentTimelineEvent,
  Conversation,
  EventActor,
  NoticeTimelineEvent,
  SkillLoadedEvent,
} from '@kbn/agent-builder-common';
import {
  EventActorType,
  TimelineEventType,
  isAttachmentEvent,
  isNoticeEvent,
  roundUserMessageEventId,
  timelineExecutionId,
} from '@kbn/agent-builder-common';
import type {
  AttachmentChange,
  AttachmentStateManager,
} from '@kbn/agent-builder-server/attachments';
import { attachmentChangesToEvents } from '@kbn/agent-builder-server/attachments';
import type { SkillLoad, SkillLoadLog } from '@kbn/agent-builder-server/runner';
import { nextResumeIndex, promptResponseEventId } from '../../conversation/client/rounds_to_events';
import { groupTimelineRounds, type AnyTimelineEvent } from './utils/context_timeline';

export interface RunNoticeEventsOptions {
  attachmentStateManager: AttachmentStateManager;
  /** The skills loaded during the run; none are drained without it. */
  skillLoads?: SkillLoadLog;
  /** The round the run's events are persisted with (a resume: the paused round). */
  roundId: string;
  /** The run's trigger: the round's user message, or the `prompt_response` of a resume. */
  triggerEventId: string;
  /** Actor of the `chat_input` events. */
  inputActor: EventActor;
  /** Agent running the round; actor of the `execution` events. */
  agentId: string;
  /**
   * Awaited with the events a tool batch produced, before the run goes on to render them: what
   * they announce (such as the tools bound to an attachment, or the tools of a loaded skill) is
   * available from the next model call.
   */
  onToolCallEvents?: (events: NoticeTimelineEvent[]) => Promise<void>;
}

/**
 * Turns the run's attachment changes and skill loads into timeline events at its drain points
 * (incoming message, each tool batch, execution end) and keeps every event it produced, for
 * persistence.
 */
export class RunNoticeEvents {
  private readonly events: NoticeTimelineEvent[] = [];

  constructor(private readonly options: RunNoticeEventsOptions) {}

  /**
   * The incoming message's attachments; call once, right after `prepareConversation`. Skill loads
   * are never part of it: only a tool call loads a skill.
   */
  drainChatInput(): AttachmentTimelineEvent[] {
    return this.materialize(this.options.attachmentStateManager.drainChanges(), 'chat_input');
  }

  /**
   * The attachment changes made by the given tool calls, then the skills they loaded; those of
   * other calls stay recorded. Resolves once `onToolCallEvents` has handled the events.
   */
  async drainToolCalls(toolCallIds: readonly string[]): Promise<NoticeTimelineEvent[]> {
    const ids = new Set(toolCallIds);
    const events = [
      ...this.materialize(
        this.options.attachmentStateManager.drainChanges(
          (change: AttachmentChange) =>
            change.tool_call_id !== undefined && ids.has(change.tool_call_id)
        ),
        'execution'
      ),
      ...this.materializeSkillLoads(
        this.options.skillLoads?.drain((load) => ids.has(load.tool_call_id)) ?? []
      ),
    ];
    if (events.length > 0 && this.options.onToolCallEvents) {
      await this.options.onToolCallEvents(events);
    }
    return events;
  }

  /** Everything not drained yet: changes outside a tool call, by nested calls, or by a batch that threw. */
  drainRemaining(): NoticeTimelineEvent[] {
    return [
      ...this.materialize(this.options.attachmentStateManager.drainChanges(), 'execution'),
      ...this.materializeSkillLoads(this.options.skillLoads?.drain() ?? []),
    ];
  }

  /** Every event produced so far, in drain order. */
  list(): NoticeTimelineEvent[] {
    return [...this.events];
  }

  private materializeSkillLoads(loads: SkillLoad[]): SkillLoadedEvent[] {
    if (loads.length === 0) {
      return [];
    }
    const { roundId, triggerEventId, agentId } = this.options;
    const createdAt = new Date().toISOString();
    const events = loads.map(
      (load): SkillLoadedEvent => ({
        id: uuidv4(),
        type: TimelineEventType.skillLoaded,
        created_at: createdAt,
        actor: { type: EventActorType.agent, id: agentId },
        execution_id: timelineExecutionId(roundId, 0),
        trigger_event_id: triggerEventId,
        data: { skill_id: load.skill_id, tool_call_id: load.tool_call_id },
      })
    );
    this.events.push(...events);
    return events;
  }

  private materialize(
    changes: AttachmentChange[],
    source: Extract<AttachmentEventSource, 'chat_input' | 'execution'>
  ): AttachmentTimelineEvent[] {
    if (changes.length === 0) {
      return [];
    }
    const { roundId, triggerEventId, inputActor, agentId } = this.options;
    const events = attachmentChangesToEvents(changes, {
      source,
      actor: source === 'chat_input' ? inputActor : { type: EventActorType.agent, id: agentId },
      execution_id: timelineExecutionId(roundId, 0),
      trigger_event_id: triggerEventId,
    });
    this.events.push(...events);
    return events;
  }
}

/**
 * The run's trigger id. A resume's `prompt_response` is only written when the resume ends, so its
 * id is computed the way `appendResumeExecution$` and `execution_started.ts` compute it.
 */
export const runTriggerEventId = ({
  conversation,
  pendingTurnId,
  roundId,
}: {
  conversation: Pick<Conversation, 'events'> | undefined;
  pendingTurnId?: string;
  roundId: string;
}): string =>
  pendingTurnId !== undefined && conversation
    ? promptResponseEventId(
        pendingTurnId,
        Math.max(1, nextResumeIndex(conversation, pendingTurnId))
      )
    : roundUserMessageEventId(roundId);

/**
 * The attachment events and skill loads of a paused round's earlier executions, placed among the
 * steps its resume inherits. The attachment events sent with the round's user message are left
 * out: they render inside it.
 */
export const inheritedNoticeEvents = <E extends AnyTimelineEvent>(
  timeline: E[],
  roundId: string
): NoticeTimelineEvent[] => {
  const round = groupTimelineRounds(timeline).find((candidate) => candidate.id === roundId);
  if (!round) {
    return [];
  }
  return round.events
    .filter((event): event is E & NoticeTimelineEvent => isNoticeEvent(event))
    .filter(
      (event) =>
        !(
          isAttachmentEvent(event) &&
          event.data.source === 'chat_input' &&
          event.trigger_event_id === round.userMessage.id
        )
    );
};
