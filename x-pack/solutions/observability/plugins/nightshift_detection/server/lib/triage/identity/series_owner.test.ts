/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IdentityEvent } from '../../../../common/identity';
import { baseSignal as signal, event, member } from './identity_fixtures';
import { findSeriesOwner } from './series_owner';

const ownerId = (events: IdentityEvent[]) => findSeriesOwner({ signal, events })?.event.event_id;

describe('findSeriesOwner', () => {
  it('returns undefined when no event holds the series', () => {
    expect(findSeriesOwner({ signal, events: [] })).toBeUndefined();
    expect(findSeriesOwner({ signal, events: [event({ members: [] })] })).toBeUndefined();
  });

  it('does not match a member of another series', () => {
    const events = [event({ members: [member({ group_hash: 'series-2' })] })];

    expect(findSeriesOwner({ signal, events })).toBeUndefined();
  });

  it('matches the member with the same group_hash', () => {
    const events = [event({ members: [member({ group_hash: 'series-2' }), member()] })];

    expect(findSeriesOwner({ signal, events })?.event.event_id).toBe('event-a');
  });

  it('prefers an open event over an inactive one with a later last_seen', () => {
    const events = [
      event({ event_id: 'inactive', status: 'inactive', members: [member({ last_seen: 100 })] }),
      event({ event_id: 'open', status: 'active', members: [member({ last_seen: 90 })] }),
    ];

    expect(ownerId(events)).toBe('open');
    expect(ownerId([...events].reverse())).toBe('open');
  });

  it('prefers a pending event over an inactive one with a later last_seen', () => {
    const events = [
      event({ event_id: 'inactive', status: 'inactive', members: [member({ last_seen: 300 })] }),
      event({ event_id: 'pending', status: 'pending', members: [member({ last_seen: 100 })] }),
    ];

    expect(ownerId(events)).toBe('pending');
    expect(ownerId([...events].reverse())).toBe('pending');
  });

  it('prefers the latest last_seen among events of the same kind', () => {
    const events = [
      event({ event_id: 'older', status: 'inactive', members: [member({ last_seen: 100 })] }),
      event({ event_id: 'newer', status: 'inactive', members: [member({ last_seen: 200 })] }),
    ];

    expect(ownerId(events)).toBe('newer');
    expect(ownerId([...events].reverse())).toBe('newer');
  });

  it('breaks an equal last_seen by the newest event, then by event_id', () => {
    const byCreation = [
      event({ event_id: 'old', status: 'inactive', created_at: 1 }),
      event({ event_id: 'new', status: 'inactive', created_at: 2 }),
    ];
    const byId = [
      event({ event_id: 'b', status: 'inactive', created_at: 1 }),
      event({ event_id: 'a', status: 'inactive', created_at: 1 }),
    ];

    expect(ownerId(byCreation)).toBe('new');
    expect(ownerId([...byCreation].reverse())).toBe('new');
    expect(ownerId(byId)).toBe('a');
    expect(ownerId([...byId].reverse())).toBe('a');
  });

  it('reads the latest of several members of one event for the series', () => {
    const owner = findSeriesOwner({
      signal,
      events: [event({ members: [member({ last_seen: 100 }), member({ last_seen: 300 })] })],
    });

    expect(owner?.member.last_seen).toBe(300);
  });
});
