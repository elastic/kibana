/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ConversationActivityEventType,
  EventActorType,
  TimelineEventType,
  isActivityEvent,
  isAttachmentEvent,
  isToolCallStep,
  ToolResultType,
  type ActivityEvent,
  type ConversationEvent,
  type ConversationParticipant,
  type EventActor,
  type ExecutionStepEvent,
  type ToolCallStep,
} from '@kbn/agent-builder-common';

/** An execution step in which the agent opened an app. */
export type AppNavigatedStepEvent = ExecutionStepEvent & { data: { step: ToolCallStep } };

/** Everything the activity log lists: activity events plus the agent's app navigations. */
export type ListedActivityEvent = ActivityEvent | AppNavigatedStepEvent;

/** Where an app navigation step went; `path` is relative to the app. */
export interface AppNavigation {
  appId: string;
  path?: string;
}

/**
 * Tools that open an app, and how to read their params. Browser API tools are persisted
 * with a `browser_` prefix.
 */
const NAVIGATION_TOOLS: Record<string, (params: Record<string, unknown>) => unknown[]> = {
  navigate_to: ({ app_id: appId, path }) => [appId, path],
  browser_navigate_primary_app: ({ appId, path }) => [appId, path],
};

const readNavigation = (step: ToolCallStep): AppNavigation | undefined => {
  const [appId, path] = NAVIGATION_TOOLS[step.tool_id]?.(step.params ?? {}) ?? [];
  if (typeof appId !== 'string') return undefined;
  return { appId, ...(typeof path === 'string' && path ? { path } : {}) };
};

export const isAppNavigatedStepEvent = (
  event: ConversationEvent
): event is AppNavigatedStepEvent => {
  if (event.type !== TimelineEventType.executionStep) return false;
  const { step } = (event as ExecutionStepEvent).data;
  return (
    isToolCallStep(step) &&
    readNavigation(step) !== undefined &&
    !step.results.some(({ type }) => type === ToolResultType.error)
  );
};

export const getAppNavigation = (event: ConversationEvent): AppNavigation | undefined =>
  isAppNavigatedStepEvent(event) ? readNavigation(event.data.step) : undefined;

const HIDDEN_EVENT_TYPES: ReadonlySet<string> = new Set([
  ConversationActivityEventType.metadataUpdated,
  TimelineEventType.attachmentDeleted,
]);

export const getTemplateDisplayName = (templateId: string, registeredName?: string): string => {
  if (registeredName) {
    return registeredName;
  }
  const words = templateId.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const isListedActivityEvent = (event: ConversationEvent): event is ListedActivityEvent =>
  isAppNavigatedStepEvent(event) ||
  (isActivityEvent(event) &&
    !HIDDEN_EVENT_TYPES.has(event.type) &&
    !(isAttachmentEvent(event) && event.data.hidden));

export const toActivityItems = (events: ConversationEvent[] = []): ListedActivityEvent[] =>
  events
    .filter(isListedActivityEvent)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));

export const findTriggeringUser = (
  event: ListedActivityEvent,
  events: ConversationEvent[] = []
): EventActor | undefined => {
  if (event.actor.type !== EventActorType.agent || !event.execution_id) {
    return undefined;
  }
  const triggerEventId = events.find(
    ({ execution_id: executionId, trigger_event_id: triggerId }) =>
      executionId === event.execution_id && triggerId !== undefined
  )?.trigger_event_id;
  const triggerActor = events.find(({ id }) => id === triggerEventId)?.actor;

  return triggerActor?.type === EventActorType.user ? triggerActor : undefined;
};

export const getEventParticipants = (event: ListedActivityEvent): ConversationParticipant[] =>
  event.type === ConversationActivityEventType.participantsAdded ||
  event.type === ConversationActivityEventType.participantsRemoved
    ? event.data.participants
    : [];
