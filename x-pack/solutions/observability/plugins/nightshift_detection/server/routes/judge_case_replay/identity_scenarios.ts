/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DetectionSignal } from '../../../common/detection_signal';
import type { IdentityReplay } from '../../../common/judge_case_replay';
import type { IdentityEvent, IdentityMember } from '../../../common/identity';
import { resolveIdentity } from '../../lib/triage/identity/resolve_identity';

const MINUTE_MS = 60_000;

/**
 * Temporary, for the engine inspector: no events working set exists yet (#2080), so this builds
 * synthetic events that hold the signal's series and shows what `resolveIdentity` returns for each.
 * Deleted with the inspector.
 */
export const getIdentityScenarios = (signal: DetectionSignal): IdentityReplay => {
  const {
    strategy,
    source_id: sourceId,
    fingerprint,
    value = 0,
    bucket_end: bucketEnd,
  } = signal.data;

  const member = (lastSeenMinutesAgo: number): IdentityMember => ({
    group_hash: signal.group_hash,
    last_seen: bucketEnd - lastSeenMinutesAgo * MINUTE_MS,
    value: value / 2,
    peak_value: value,
  });

  const event = (
    overrides: Partial<IdentityEvent> & Pick<IdentityEvent, 'status'>
  ): IdentityEvent => ({
    event_id: 'event',
    created_at: bucketEnd - 60 * MINUTE_MS,
    members: [member(5)],
    ...overrides,
  });

  // [group, scenario, events]: the rows of a group sit together under its heading.
  const scenarios: Array<[string, string, IdentityEvent[]]> = [
    ['No event', 'no event holds the series', []],
    ['Open event', 'an active event holds it', [event({ status: 'active' })]],
    ['Open event', 'a recovering event holds it', [event({ status: 'recovering' })]],
    ['Pending event', 'a pending event holds it', [event({ status: 'pending' })]],
    ['Inactive event', 'an inactive event held it', [event({ status: 'inactive' })]],
    [
      'Inactive event',
      'an inactive event held it, dismissed',
      [
        event({
          status: 'inactive',
          dismissal: {
            reason: 'expected',
            deactivated_at: new Date(bucketEnd).toISOString(),
            values: { [fingerprint]: value / 2 },
          },
        }),
      ],
    ],
    [
      'Several events',
      'an older inactive event and a newer active one',
      [
        event({ event_id: 'older', status: 'inactive', members: [member(60)] }),
        event({ event_id: 'newer', status: 'active', members: [member(5)] }),
      ],
    ],
    [
      'Several events',
      'a pending event and an inactive one with a later last_seen',
      [
        event({ event_id: 'pending', status: 'pending', members: [member(30)] }),
        event({ event_id: 'closed', status: 'inactive', members: [member(5)] }),
      ],
    ],
  ];

  const describeEvent = ({ event_id: eventId, status, members, dismissal }: IdentityEvent) => {
    const [{ last_seen: lastSeen }] = members;
    const minutes = Math.round((bucketEnd - lastSeen) / MINUTE_MS);
    return `${eventId}: ${status}, member last seen ${minutes} min before the signal${
      dismissal ? ', dismissed' : ''
    }`;
  };

  return {
    series: {
      group_hash: signal.group_hash,
      strategy,
      source_id: sourceId,
      fingerprint,
      status: signal.status,
      role: signal.data.role,
      value: signal.data.value,
    },
    scenarios: scenarios.map(([group, scenario, events]) => ({
      group,
      scenario,
      given: events.map(describeEvent),
      result: resolveIdentity({ signal, events }),
    })),
  };
};
