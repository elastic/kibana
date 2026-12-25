/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EventActorType,
  isExecutionStartedEvent,
  isUserMessageEvent,
  type ConversationEvent,
} from '@kbn/agent-builder-common';
import { resumeToOriginalExecutionId } from '../components/conversations/timeline/execution_chains';
import { isTimelineDisplayEvent } from '../../services/events';

/**
 * The person who asked for the run with this timeline execution id: the author of the user message
 * that triggered it, or of the one that triggered the run a resume continues.
 * `undefined` when there is no such person: a run started by background work, a scheduled task or
 * an external system, or when the events do not show who asked.
 */
export const findRunAskerId = (
  events: ConversationEvent[] | undefined,
  timelineExecutionId: string | undefined
): string | undefined => {
  if (!events || !timelineExecutionId) {
    return undefined;
  }
  const displayEvents = events.filter(isTimelineDisplayEvent);
  const eventsById = new Map(displayEvents.map((event) => [event.id, event]));
  const originalExecutionId =
    resumeToOriginalExecutionId(displayEvents, eventsById).get(timelineExecutionId) ??
    timelineExecutionId;

  const started = displayEvents.find(
    (event) => isExecutionStartedEvent(event) && event.execution_id === originalExecutionId
  );
  const trigger = started?.trigger_event_id ? eventsById.get(started.trigger_event_id) : undefined;

  if (!trigger || !isUserMessageEvent(trigger)) {
    return undefined;
  }
  // An external system's user (Slack, GitHub) is not a person with a Kibana profile.
  const { actor } = trigger;
  return actor.type === EventActorType.user && !actor.origin ? actor.id : undefined;
};

interface SendLockArgs {
  /** The run is going: started in this browser, or holding the conversation's lock. */
  isRunActive: boolean;
  isPublic: boolean;
  /** The person who asked for the run, when known. */
  askerId: string | undefined;
  currentUserId: string | undefined;
}

/**
 * Whether Send is off while the agent runs. Only the person who asked can steer a run, and nobody
 * can in a public conversation. A run no person asked for, or one whose asker is unknown, leaves
 * Send on.
 */
export const isSendLockedByRun = ({
  isRunActive,
  isPublic,
  askerId,
  currentUserId,
}: SendLockArgs): boolean => {
  if (!isRunActive || !askerId) {
    return false;
  }
  return isPublic || askerId !== currentUserId;
};
