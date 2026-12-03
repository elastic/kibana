/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TimelineEventType, isExecutionTerminalEvent } from './timeline_events';
import type { ConversationEvent } from './timeline_events';

/** Whether a thread can start at this event: an agent response or a failed run, copied with everything before it. */
export const canStartThreadAt = (event: ConversationEvent): boolean => {
  if (!isExecutionTerminalEvent(event)) {
    return false;
  }

  if (event.type === TimelineEventType.executionFailed) {
    return true;
  }

  return (
    event.type === TimelineEventType.executionTerminated &&
    event.data.outcome.type === 'responded'
  );
};
