/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AttachmentVersionRef } from '@kbn/agent-builder-common/attachments';
import type { ConversationEvent, UserMessageEvent } from '@kbn/agent-builder-common';
import {
  TimelineEventType,
  analyzeSteers,
  isActivityEvent,
  isCurrentFormatAttachmentEvent,
  isExecutionTerminalEvent,
  isSteerMessageEvent,
  isThreadStartedEvent,
  isTimelineEvent,
} from '@kbn/agent-builder-common';
import type { TimelineDisplayEvent } from '../../../../services/events';
import {
  EXECUTION_STREAMING_EVENT_TYPE,
  isTimelineDisplayEvent,
} from '../../../../services/events';
import type {
  ExecutionAccumulator,
  GroupedItem,
  SteerState,
  ThreadCreatedItem,
  ThreadStartedItem,
  UnresolvedAttachmentItem,
  UnresolvedCustomEventItem,
  UserEntry,
} from './types';
import { accumulatorToItem, foldAttachmentRefs } from './timeline_item_utils';
import { findAwaitingPromptEventId } from './awaiting_prompt';
import { answersByPromptId, withQuestionAnswers } from './prompt_answers';
import { resolvedToolCallIds, isSupersededToolCallStep } from './tool_call_steps';
import { resumeToOriginalExecutionId } from './execution_chains';
import {
  agentRefsByExecutionId,
  attachmentEventToRef,
  inputRefsByMessageId,
} from './attachment_event_refs';

export interface GroupTimelineOptions {
  pendingUserMessageId?: string;
  showThreadEvents?: boolean;
  parentAttachmentRefs?: ReadonlyMap<string, AttachmentVersionRef[]>;
}

/** Read steers render inside their turn; unread steers remain standalone. */
const steerPlacement = (events: TimelineDisplayEvent[]) => {
  const { read, over } = analyzeSteers(events);
  const started = new Set<string>();
  const ended = new Set<string>();
  for (const event of events) {
    if (!event.execution_id) continue;
    if (event.type === TimelineEventType.executionStarted) started.add(event.execution_id);
    if (isExecutionTerminalEvent(event)) ended.add(event.execution_id);
  }
  return {
    hasLiveExecution: [...started].some((executionId) => !ended.has(executionId)),
    carriedByStep: (eventId: string) => read.has(eventId),
    // The run the steer was sent to is over without having read it.
    unread: (event: UserMessageEvent) =>
      event.data.steer !== undefined && over.has(event.data.steer.execution_id),
  };
};

export const groupTimelineEvents = (
  events: ConversationEvent[],
  eventsById: Map<string, TimelineDisplayEvent>,
  {
    pendingUserMessageId,
    showThreadEvents = false,
    parentAttachmentRefs,
  }: GroupTimelineOptions = {}
): GroupedItem[] => {
  // The run-shaped helpers only understand built-in events; narrow once, up front.
  const displayEvents = events.filter(isTimelineDisplayEvent);
  const awaitingPromptEventId = findAwaitingPromptEventId(displayEvents);
  const steers = steerPlacement(displayEvents);
  // A steer its run ended without reading carries no status: nothing is going to happen to it.
  const steerStateOf = (event: UserMessageEvent): SteerState | undefined =>
    steers.unread(event)
      ? undefined
      : awaitingPromptEventId
        ? 'before_pause'
        : steers.hasLiveExecution
          ? 'waiting'
          : undefined;
  const answers = answersByPromptId(displayEvents);
  const resolvedToolCalls = resolvedToolCallIds(displayEvents);
  const resumeLinks = resumeToOriginalExecutionId(displayEvents, eventsById);
  const inputRefs = inputRefsByMessageId(displayEvents);
  const agentRefs = agentRefsByExecutionId(displayEvents, resumeLinks);

  const ordered: Array<
    | UserEntry
    | ThreadStartedItem
    | ThreadCreatedItem
    | UnresolvedAttachmentItem
    | UnresolvedCustomEventItem
    | ExecutionAccumulator
  > = [];
  const accMap = new Map<string, ExecutionAccumulator>();
  const seenAttachmentRefs = new Map<string, AttachmentVersionRef>();
  const hasThreadStarted = events.some(isThreadStartedEvent);
  let seenThreadStarted = false;

  const getOrCreateAcc = (
    executionId: string,
    createdAt: string,
    triggerEventId?: string
  ): ExecutionAccumulator => {
    const canonicalId = resumeLinks.get(executionId) ?? executionId;
    let acc = accMap.get(canonicalId);
    if (!acc) {
      acc = {
        executionId: canonicalId,
        startedAt: createdAt,
        triggerEventId,
        steps: [],
        attachmentRefs: Array.from(seenAttachmentRefs.values()),
        agentAttachmentRefs: agentRefs.get(canonicalId) ?? [],
        ...(hasThreadStarted && !seenThreadStarted ? { isParentReference: true } : {}),
      };
      accMap.set(canonicalId, acc);
      ordered.push(acc);
    }
    return acc;
  };

  for (const event of events) {
    if (isActivityEvent(event) && !isTimelineEvent(event)) {
      continue;
    }
    if (!isTimelineDisplayEvent(event)) {
      // Whether the type has a UI here is the resolve step's call.
      ordered.push({ kind: 'customEvent', key: event.id, event });
      continue;
    }
    switch (event.type) {
      case TimelineEventType.userMessage: {
        foldAttachmentRefs(seenAttachmentRefs, event.data.attachment_refs);
        const isSteer = isSteerMessageEvent(event);
        // Avoid rendering the message twice.
        if (isSteer && steers.carriedByStep(event.id)) {
          break;
        }
        const steerState = isSteer ? steerStateOf(event) : undefined;
        const attachmentRefs = [
          ...(event.data.attachment_refs ?? []),
          ...(inputRefs.get(event.id) ?? []),
        ];
        ordered.push({
          kind: 'userMessage',
          key: event.id,
          event,
          ...(attachmentRefs.length > 0 ? { attachmentRefs } : {}),
          ...(event.id === pendingUserMessageId ? { isPending: true } : {}),
          ...(steerState ? { steerState } : {}),
        });
        break;
      }

      case TimelineEventType.agentMessage:
        ordered.push({ kind: 'agentMessage', key: event.id, event });
        break;

      case TimelineEventType.threadStarted:
        seenThreadStarted = true;
        seenAttachmentRefs.clear();
        if (showThreadEvents) {
          ordered.push({ kind: 'threadStarted', key: event.id, event });
        }
        break;

      case TimelineEventType.threadCreated:
        if (showThreadEvents) {
          ordered.push({ kind: 'threadCreated', key: event.id, event });
        }
        break;

      case TimelineEventType.promptResponse:
        foldAttachmentRefs(seenAttachmentRefs, event.data.input?.attachment_refs);
        break;

      case TimelineEventType.attachmentAdded:
      case TimelineEventType.attachmentUpdated:
      case TimelineEventType.attachmentDeleted:
      case TimelineEventType.attachmentRestored: {
        const ref = isCurrentFormatAttachmentEvent(event) ? attachmentEventToRef(event) : undefined;
        if (ref) {
          foldAttachmentRefs(seenAttachmentRefs, [ref]);
          // A turn's own events land after it started: refresh its snapshot so its response
          // resolves them.
          const acc = event.execution_id
            ? accMap.get(resumeLinks.get(event.execution_id) ?? event.execution_id)
            : undefined;
          if (acc) {
            acc.attachmentRefs = Array.from(seenAttachmentRefs.values());
          }
        }
        // Only the server's explicit ask to show the attachment becomes an item. Whether the
        // attachment still exists and can draw is the resolve step's call.
        if (
          (event.type === TimelineEventType.attachmentAdded ||
            event.type === TimelineEventType.attachmentUpdated) &&
          event.data.render_inline &&
          !event.data.hidden
        ) {
          ordered.push({ kind: 'attachment', key: event.id, event });
        }
        break;
      }

      case TimelineEventType.executionStarted: {
        if (!event.execution_id) break;
        const acc = getOrCreateAcc(event.execution_id, event.created_at, event.trigger_event_id);
        acc.terminal = undefined;
        break;
      }

      case TimelineEventType.executionStep: {
        if (!event.execution_id) break;
        const { step } = event.data;
        if (isSupersededToolCallStep(step, resolvedToolCalls)) break;
        const acc = getOrCreateAcc(event.execution_id, event.created_at, event.trigger_event_id);
        acc.steps.push(withQuestionAnswers(step, answers));
        break;
      }

      case EXECUTION_STREAMING_EVENT_TYPE: {
        if (!event.execution_id) break;
        const acc = getOrCreateAcc(event.execution_id, event.created_at, event.trigger_event_id);
        acc.streaming = event.data;
        break;
      }

      case TimelineEventType.executionTerminated: {
        if (!event.execution_id) break;
        const acc = getOrCreateAcc(event.execution_id, event.created_at, event.trigger_event_id);
        acc.terminal = event;
        break;
      }

      case TimelineEventType.executionFailed:
      case TimelineEventType.executionAborted: {
        if (!event.execution_id) break;
        const acc = getOrCreateAcc(event.execution_id, event.created_at, event.trigger_event_id);
        // An interrupted resume ends the turn: the answer already closed the prompt, so the
        // interruption is the terminal the user sees, not the pause.
        acc.terminal = event;
        break;
      }

      default:
        break;
    }
  }

  return ordered.map((entry): GroupedItem => {
    if (!('executionId' in entry)) {
      return entry;
    }
    const parentRefs = entry.isParentReference
      ? parentAttachmentRefs?.get(entry.executionId)
      : undefined;
    return accumulatorToItem(
      parentRefs ? { ...entry, attachmentRefs: parentRefs } : entry,
      eventsById,
      awaitingPromptEventId
    );
  });
};

/** Groups a timeline - saved events, live events, or both merged - into renderable items. */
export const buildItems = (
  events: ConversationEvent[],
  options?: GroupTimelineOptions
): GroupedItem[] =>
  groupTimelineEvents(
    events,
    new Map(events.filter(isTimelineDisplayEvent).map((event) => [event.id, event])),
    options
  );

/**
 * Builds the cumulative attachment-version snapshot for each saved agent turn, keyed by canonical
 * execution id, so a thread can restore the cut parent turn's historical attachment versions.
 */
export const parentAttachmentRefsByExecutionId = (
  parentEvents: ConversationEvent[] | undefined
): ReadonlyMap<string, AttachmentVersionRef[]> | undefined => {
  if (!parentEvents?.length) {
    return undefined;
  }
  const refs = new Map<string, AttachmentVersionRef[]>();
  for (const item of buildItems(parentEvents)) {
    if (item.kind === 'agentTurn' && item.executionId && item.attachmentRefs?.length) {
      refs.set(item.executionId, item.attachmentRefs);
    }
  }
  return refs;
};
