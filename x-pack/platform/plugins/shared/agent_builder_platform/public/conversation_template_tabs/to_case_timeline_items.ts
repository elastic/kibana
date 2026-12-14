/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  CONNECTOR_PUSHED_EVENT_TYPE,
  ConversationActivityEventType,
  TimelineEventType,
  getEventActorDisplayName,
  type ConversationEvent,
} from '@kbn/agent-builder-common';

export interface CaseTimelineItem {
  id: string;
  label: string;
  time: string;
  icon: string;
}

const SHOWN_ACTIVITY = new Set<string>([
  ConversationActivityEventType.conversationCreated,
  ConversationActivityEventType.titleUpdated,
  ConversationActivityEventType.metadataUpdated,
  ConversationActivityEventType.participantsAdded,
  ConversationActivityEventType.participantsRemoved,
  ConversationActivityEventType.visibilityUpdated,
]);

const ATTACHMENT_EVENTS = new Set<string>([
  TimelineEventType.attachmentAdded,
  TimelineEventType.attachmentUpdated,
  TimelineEventType.attachmentDeleted,
  TimelineEventType.attachmentRestored,
]);

const dataOf = (event: ConversationEvent): Record<string, unknown> =>
  event.data && typeof event.data === 'object' ? (event.data as Record<string, unknown>) : {};

const firstLine = (value: unknown): string => {
  if (typeof value !== 'string') {
    return '';
  }
  const line = value.split('\n')[0]?.trim() ?? '';
  return line.length > 120 ? `${line.slice(0, 117)}...` : line;
};

const actorName = (event: ConversationEvent): string =>
  getEventActorDisplayName(event.actor) || event.actor.username || event.actor.type;

const labelFor = (event: ConversationEvent): string | undefined => {
  const data = dataOf(event);
  const actor = actorName(event);

  if (SHOWN_ACTIVITY.has(event.type)) {
    if (event.type === ConversationActivityEventType.titleUpdated) {
      return `${actor} renamed this to “${firstLine(data.title) || 'untitled'}”`;
    }
    if (event.type === ConversationActivityEventType.metadataUpdated) {
      const fields = Array.isArray(data.changed_fields)
        ? data.changed_fields.filter((field): field is string => typeof field === 'string')
        : [];
      return fields.length > 0
        ? `${actor} updated ${fields.join(', ')}`
        : `${actor} updated fields`;
    }
    if (event.type === ConversationActivityEventType.participantsAdded) {
      return `${actor} added participants`;
    }
    if (event.type === ConversationActivityEventType.participantsRemoved) {
      return `${actor} removed participants`;
    }
    if (event.type === ConversationActivityEventType.visibilityUpdated) {
      return `${actor} changed visibility`;
    }
    return `${actor} created this`;
  }

  if (ATTACHMENT_EVENTS.has(event.type)) {
    if (data.hidden === true) {
      return undefined;
    }
    const name = firstLine(data.description) || firstLine(data.type) || 'attachment';
    if (event.type === TimelineEventType.attachmentDeleted) {
      return `${actor} removed ${name}`;
    }
    if (event.type === TimelineEventType.attachmentUpdated) {
      return `${actor} updated ${name}`;
    }
    return `${actor} added ${name}`;
  }

  if (
    event.type === TimelineEventType.userMessage ||
    event.type === TimelineEventType.agentMessage
  ) {
    const text = firstLine(data.message);
    return text ? `${actor}: ${text}` : `${actor} sent a message`;
  }

  if (event.type === CONNECTOR_PUSHED_EVENT_TYPE) {
    const connector = firstLine(data.connector_type) || 'external service';
    return `${actor} pushed this to ${connector}`;
  }

  return undefined;
};

const iconFor = (type: string): string => {
  if (type === CONNECTOR_PUSHED_EVENT_TYPE) {
    return 'exportAction';
  }
  if (ATTACHMENT_EVENTS.has(type)) {
    return 'paperClip';
  }
  if (type === TimelineEventType.userMessage || type === TimelineEventType.agentMessage) {
    return 'editorComment';
  }
  return 'dot';
};

/** Case activity for a conversation: metadata, attachments, messages, and connector pushes. */
export const toCaseTimelineItems = (events: ConversationEvent[] = []): CaseTimelineItem[] =>
  events
    .flatMap((event) => {
      const label = labelFor(event);
      if (!label) {
        return [];
      }
      return [
        {
          id: event.id,
          label,
          time: event.created_at,
          icon: iconFor(event.type),
        },
      ];
    })
    .sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
