/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EventActorType,
  type ThreadCreatedEvent,
  TimelineEventType,
} from '@kbn/agent-builder-common';
import type { ThreadSummary } from '../../../../../../common/http_api/conversations';
import { createUserMessageEvent } from './user_message_event.factory';

export const createThreadCreatedEvent = (
  overrides?: Partial<ThreadCreatedEvent>
): ThreadCreatedEvent => ({
  id: 'thread-created-1',
  type: TimelineEventType.threadCreated,
  created_at: '2025-01-01T11:50:00.000Z',
  actor: { type: EventActorType.user, id: 'user-1', full_name: 'Cameron Diaz' },
  data: {
    conversation_id: 'thread-1',
    cut_event_id: 'event-1',
  },
  ...overrides,
});

export const createThreadSummary = (overrides?: Partial<ThreadSummary>): ThreadSummary => ({
  id: 'thread-1',
  title: 'Spike at the end of the window',
  created_at: '2025-01-01T11:50:00.000Z',
  updated_at: '2025-01-01T11:55:00.000Z',
  user_message: createUserMessageEvent({
    id: 'thread-user-message-1',
    created_at: '2025-01-01T11:50:05.000Z',
    data: {
      message:
        'Compare with the previous 24 hours, total volume is about 12% higher. Most of the increase happens in the last third of the window, while the first 16 hours are flat.',
    },
  }),
  message_count: 10,
  participant_count: 2,
  ...overrides,
});
