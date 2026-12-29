/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';

export const ALERT_OUTCOME_TRACKING_INDEX = '.kibana-nightshift-alert-outcomes';

/** Where an alert lives. Only `elastic` has an adapter in v0; the rest are recorded for ranking. */
export const ALERT_OUTCOME_SOURCES = [
  'elastic',
  'pagerduty',
  'servicenow',
  'grafana',
  'datadog',
  'newrelic',
  'rootly',
  'alertmanager',
  'opsgenie',
  'other',
  'unknown',
] as const;
export type AlertOutcomeSource = (typeof ALERT_OUTCOME_SOURCES)[number];

export const UNTRACKABLE_REASONS = [
  'unsupported_source',
  'no_readable_connector',
  'insufficient_identity',
  'not_found',
  'ambiguous',
  'inconsistent_timing',
  'access_denied',
] as const;
export type UntrackableReason = (typeof UNTRACKABLE_REASONS)[number];

export const STOP_REASONS = [
  'investigation_closed',
  'untracked_by_source',
  'stale',
  'access_lost',
  'expired',
] as const;
export type StopReason = (typeof STOP_REASONS)[number];

export const TRACKING_STATES = [
  'tracking',
  'recovering',
  'recovered',
  'untrackable',
  'stopped',
] as const;
export type TrackingState = (typeof TRACKING_STATES)[number];

export const TRACK_SKIP_REASONS = [
  'disabled',
  'unauthorized',
  'unsupported_agent',
  'replay',
  'follow_up',
  'local_alert_subject',
  'already_tracked',
  'no_round',
  'model_unavailable',
  'failed',
] as const;
export type TrackSkipReason = (typeof TRACK_SKIP_REASONS)[number];

export const CHECK_STATUSES = ['firing', 'recovered', 'stale', 'unknown', 'error'] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];

/** The connector id an identity proposal uses for alerts on the investigation's own cluster. */
export const LOCAL_CONNECTOR_ID = 'local';

/** Minimum wait after the alert post before the first recovery poll, filtering short flaps. */
export const INITIAL_CHECK_DELAY_MS = 20 * 60_000;

const MAX_ID_LENGTH = 500;
export const MAX_METADATA_KEYS = 16;
export const MAX_METADATA_KEY_LENGTH = 100;
export const MAX_METADATA_VALUE_LENGTH = 500;

export const identifyingMetadataValueSchema = lazySchema(() =>
  z.union([z.string().max(MAX_METADATA_VALUE_LENGTH), z.number(), z.boolean(), z.null()])
);

export const identifyingMetadataSchema = lazySchema(() =>
  z
    .record(z.string().min(1).max(MAX_METADATA_KEY_LENGTH), identifyingMetadataValueSchema)
    .refine(
      (record) => Object.keys(record).length <= MAX_METADATA_KEYS,
      `At most ${MAX_METADATA_KEYS} identifying metadata entries are allowed`
    )
);
export type IdentifyingMetadata = z.infer<typeof identifyingMetadataSchema>;

export const identityProposalSchema = lazySchema(() =>
  z.object({
    source: z.enum(ALERT_OUTCOME_SOURCES),
    connector_id: z.string().max(MAX_ID_LENGTH).nullable(),
    identifying_metadata: identifyingMetadataSchema,
  })
);
export type IdentityProposal = z.infer<typeof identityProposalSchema>;

/** One exact alert instance an adapter resolved and can check. */
export interface AlertRef {
  /** Adapter id that produced and checks this reference (for example `elastic_v1`). */
  adapter: string;
  connector_id?: string;
  /** Adapter-owned canonical identity and display metadata. */
  metadata: Record<string, unknown>;
}

export type ResolveResult =
  | { ref: AlertRef }
  | { untrackable: UntrackableReason; detail?: string }
  | { transient_error: string };

export type CheckResult =
  | {
      status: Exclude<CheckStatus, 'error'>;
      /** Set when the source says the alert will never be checkable again. */
      stop?: StopReason;
      recovered_at?: string;
      updated_at?: string;
    }
  | {
      status: 'error';
      /** Only confirmed access failures count toward stopping; transient ones retry until the cap. */
      kind: 'access_denied' | 'transient';
      message: string;
    };

/** One tracking record per investigation; its document id is the investigation id. */
export interface TrackingRecord {
  investigation_id: string;
  space_id: string;
  automation_id?: string;
  subject_type?: string;
  post_received_at: string;
  created_at: string;
  updated_at: string;
  state: TrackingState;
  untrackable_reason?: UntrackableReason;
  untrackable_detail?: string;
  stop_reason?: StopReason;
  source?: AlertOutcomeSource;
  adapter?: string;
  connector_id?: string;
  proposal?: IdentityProposal;
  ref?: AlertRef;
  last_status?: CheckStatus;
  last_checked_at?: string;
  /** The last check that saw the alert firing; the start of the recovery window. */
  last_firing_at?: string;
  next_check_at?: string;
  check_count?: number;
  consecutive_failures: number;
  recovered_seen_at?: string;
  /** The recovery time the source reported, kept with the claim so a retried round still has it. */
  reported_recovered_at?: string;
  recovering_since?: string;
  recovery_execution_id?: string;
}
