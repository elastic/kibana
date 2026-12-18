/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActivityRecord } from '../../../../common/activity';
import type {
  IdentityEvent,
  IdentityResult,
  IdentitySignal,
  MemberPatch,
} from '../../../../common/identity';
import { STATUS_KIND } from './constants';
import { findSeriesOwner } from './series_owner';
import type { SeriesOwner } from './series_owner';

const getPatch = ({
  signal: { data },
  member,
  value,
  threshold,
}: {
  signal: IdentitySignal;
  member: SeriesOwner['member'];
  value: number;
  threshold: number | null;
}): MemberPatch => {
  const peakValue = Math.max(member.peak_value, value);
  // An older bucket is still an observation, so the peak takes it, but it is not the latest one.
  if (data.bucket_end < member.last_seen) {
    return { peak_value: peakValue, last_seen: member.last_seen };
  }
  return {
    value,
    peak_value: peakValue,
    threshold,
    last_seen: data.bucket_end,
    evidence_esql: data.evidence_esql,
  };
};

const getContinuedRecord = ({
  signal,
  event,
}: {
  signal: IdentitySignal;
  event: IdentityEvent;
}): ActivityRecord => ({
  step: 'identity',
  action: 'continued',
  message: `${signal.data.title} continues the open event ${event.event_id}.`,
  strategy: signal.data.strategy,
  signal_group_hash: signal.group_hash,
  event_id: event.event_id,
});

/**
 * Decides, with no model call, whether a breached signal belongs to a problem the engine already
 * knows. A series that is a member of an open event continues it; one whose most recent event is
 * inactive opens a new episode of it, unless the signal is supporting or its bucket is older than
 * the member's `last_seen`. `threshold` is what the comparison with normal found, copied into the
 * patch of a continued member.
 *
 * A dismissed event returns `new_episode` with `held: true`: the caller must not open an episode
 * for it until the dismissal hold decides.
 */
export const resolveIdentity = ({
  signal,
  events,
  threshold = null,
}: {
  signal: IdentitySignal;
  events: readonly IdentityEvent[];
  threshold?: number | null;
}): IdentityResult => {
  const { value } = signal.data;
  if (signal.status !== 'breached' || typeof value !== 'number' || !Number.isFinite(value)) {
    return { outcome: 'none', reason: 'not_breached' };
  }

  const owner = findSeriesOwner({ signal, events });
  if (!owner) {
    return { outcome: 'none', reason: 'no_owner' };
  }

  const { event, member } = owner;
  const kind = STATUS_KIND[event.status];

  if (kind === 'open') {
    return {
      outcome: 'continue',
      event,
      patch: getPatch({ signal, member, value, threshold }),
      activity: getContinuedRecord({ signal, event }),
    };
  }
  if (kind === 'pending') {
    return { outcome: 'none', reason: 'pending_owner' };
  }
  // A status the map does not know, such as one alerting v2 added: the series is held, not new.
  if (kind !== 'inactive') {
    return { outcome: 'none', reason: 'unknown_status' };
  }
  if (signal.data.role === 'supporting') {
    return { outcome: 'none', reason: 'supporting_cannot_reopen' };
  }
  // The event already saw a newer observation of this series, so an older bucket cannot reopen it.
  if (signal.data.bucket_end < member.last_seen) {
    return { outcome: 'none', reason: 'stale_bucket' };
  }
  if (event.dismissal) {
    return {
      outcome: 'new_episode',
      event,
      held: true,
      values: { ...event.dismissal.values },
    };
  }
  return { outcome: 'new_episode', event, held: false };
};
