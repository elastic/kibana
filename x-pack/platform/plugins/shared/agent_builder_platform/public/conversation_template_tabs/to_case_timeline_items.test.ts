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
  type ConversationEvent,
} from '@kbn/agent-builder-common';
import { CONNECTOR_PUSHED_EVENT_TYPE } from '@kbn/agent-builder-common';
import { toCaseTimelineItems } from './to_case_timeline_items';

const event = (type: string, data: object, createdAt: string): ConversationEvent =>
  ({
    id: `${type}-${createdAt}`,
    type,
    data,
    created_at: createdAt,
    actor: { type: EventActorType.user, id: 'user-1', username: 'ada' },
  }) as ConversationEvent;

describe('toCaseTimelineItems', () => {
  it('keeps case activity and drops tool-call steps and hidden attachments', () => {
    const items = toCaseTimelineItems([
      event(
        ConversationActivityEventType.metadataUpdated,
        { changed_fields: ['status'] },
        '2020-01-03T00:00:00.000Z'
      ),
      event(TimelineEventType.executionStep, { text: 'tool' }, '2020-01-04T00:00:00.000Z'),
      event(
        TimelineEventType.attachmentAdded,
        { description: 'notes.pdf', hidden: true },
        '2020-01-02T00:00:00.000Z'
      ),
      event(
        TimelineEventType.userMessage,
        { message: 'Look at this host' },
        '2020-01-01T00:00:00.000Z'
      ),
      event(CONNECTOR_PUSHED_EVENT_TYPE, { connector_type: '.jira' }, '2020-01-05T00:00:00.000Z'),
    ]);

    expect(items.map((item) => item.label)).toEqual([
      'ada pushed this to .jira',
      'ada updated status',
      'ada: Look at this host',
    ]);
  });
});
