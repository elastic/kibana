/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertEpisodeStatus } from '@kbn/alerting-v2-schemas';
import type { ActivityRecord } from './activity';
import type { DetectionSignal } from './detection_signal';

/**
 * What identity reads of a signal. A series is its `group_hash`, which the engine builds from the
 * space, strategy, source and fingerprint, so a fingerprint that two strategies share is two series.
 */
export type IdentitySignal = Pick<DetectionSignal, 'status' | 'group_hash'> & {
  data: Pick<
    DetectionSignal['data'],
    'strategy' | 'title' | 'value' | 'bucket_end' | 'evidence_esql' | 'role'
  >;
};

/** A series an event holds, as the working set keeps it. Times are epoch milliseconds. */
export interface IdentityMember {
  /** The series' `group_hash`, as the detection signal member of an event carries it. */
  group_hash: string;
  last_seen: number;
  value: number;
  peak_value: number;
}

/** Why a dismissed event stays quiet. `values` is keyed as #2084's dismissal record keys it. */
export interface IdentityDismissal {
  reason: string;
  deactivated_at: string;
  values: Record<string, number>;
}

/** What identity reads of an event; the working set maps its events to this. */
export interface IdentityEvent {
  event_id: string;
  status: AlertEpisodeStatus;
  /** Epoch milliseconds. */
  created_at: number;
  members: IdentityMember[];
  dismissal?: IdentityDismissal;
}

/**
 * What a continued event's member takes from the signal. A signal older than the member's
 * `last_seen` only raises `peak_value`: `value`, `threshold` and `evidence_esql` are absent, so the
 * member keeps the ones of its newest bucket.
 */
export type MemberPatch =
  | {
      value: number;
      peak_value: number;
      /** What the comparison with normal found; `null` when there was none. */
      threshold: number | null;
      last_seen: number;
      evidence_esql: string;
    }
  | {
      peak_value: number;
      last_seen: number;
      value?: never;
      threshold?: never;
      evidence_esql?: never;
    };

/**
 * Why a signal resolves to no event:
 * - `no_owner`: no event holds the series.
 * - `not_breached`: the signal is not breached, or its value is not a finite number.
 * - `pending_owner`: a pending event holds the series, so it is not new, but cannot be continued.
 * - `supporting_cannot_reopen`: a supporting signal never reopens an inactive event.
 * - `stale_bucket`: the signal's bucket is older than the inactive event's last observation of the
 *   series, so it does not reopen it. The caller must drop such a signal, not triage it as new: the
 *   event already saw a newer observation, and a dismissed event is not held for it.
 * - `unknown_status`: an event holds the series with a status identity does not classify.
 */
export type IdentityNoneReason =
  | 'no_owner'
  | 'not_breached'
  | 'pending_owner'
  | 'stale_bucket'
  | 'supporting_cannot_reopen'
  | 'unknown_status';

export type IdentityResult =
  | {
      outcome: 'continue';
      event: IdentityEvent;
      patch: MemberPatch;
      /** The `continued` entry for the activity log; the caller records it. */
      activity: ActivityRecord;
    }
  | { outcome: 'new_episode'; event: IdentityEvent; held: false }
  /** A dismissed event: the caller must not open an episode until the dismissal hold (#2084) decides. */
  | {
      outcome: 'new_episode';
      event: IdentityEvent;
      held: true;
      values: Record<string, number>;
    }
  | { outcome: 'none'; reason: IdentityNoneReason };
