/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createUserMessageEvent } from './items/user_message_event.factory';
import { createAttachmentItem } from './items/timeline_item.factory';
import type { TimelineItem } from './types';
import { showsDateDivider, spaceBefore } from './timeline_layout';

const person = (id: string, createdAt = '2025-01-01T09:00:00.000Z'): TimelineItem => ({
  kind: 'userMessage',
  key: id,
  event: createUserMessageEvent({ id, created_at: createdAt }),
});
const reply = (key: string, startedAt = '2025-01-01T09:00:10.000Z'): TimelineItem => ({
  kind: 'agentTurn',
  key,
  status: 'completed',
  startedAt,
  steps: [],
});

describe('spaceBefore', () => {
  it('has no space above the first item', () => {
    expect(spaceBefore(undefined, person('u1'))).toBeUndefined();
  });

  it('keeps a person message 4px from the next person message', () => {
    expect(spaceBefore(person('u1'), person('u2'))).toBe('xs');
  });

  it('adds no space between a person message and its reply, whose footer row is reserved', () => {
    expect(spaceBefore(person('u1'), reply('t1'))).toBeUndefined();
  });

  it('leaves 32px after a reply', () => {
    expect(spaceBefore(reply('t1'), person('u2'))).toBe('xl');
    expect(spaceBefore(reply('t1'), reply('t2'))).toBe('xl');
  });

  it('adds the missing actions row after a failed or aborted reply', () => {
    const failed: TimelineItem = { ...reply('t1'), status: 'failed' } as TimelineItem;
    expect(spaceBefore(failed, person('u2'))).toBe('xlWithoutActions');
  });

  it('falls back to 24px around other items', () => {
    expect(spaceBefore(person('u1'), createAttachmentItem({ key: 'a1' }))).toBe('l');
  });
});

describe('showsDateDivider', () => {
  it('shows one before the first person message', () => {
    expect(showsDateDivider([person('u1')], 0)).toBe(true);
  });

  it('skips a person message sent on the same day as the previous one', () => {
    const items = [person('u1'), reply('t1'), person('u2', '2025-01-01T20:00:00.000Z')];
    expect(showsDateDivider(items, 2)).toBe(false);
  });

  it('shows one when the previous person message is from another day', () => {
    const items = [person('u1'), reply('t1'), person('u2', '2025-01-03T09:00:00.000Z')];
    expect(showsDateDivider(items, 2)).toBe(true);
  });

  it('never shows one before a reply', () => {
    const items = [person('u1'), reply('t1', '2025-01-05T09:00:00.000Z')];
    expect(showsDateDivider(items, 1)).toBe(false);
  });
});
