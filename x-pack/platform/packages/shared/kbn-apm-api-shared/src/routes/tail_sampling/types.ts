/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { z, lazySchema } from '@kbn/zod/v4';

export const MAX_TAIL_SAMPLING_POLICY_NAME_LENGTH = 256;
export const MAX_TAIL_SAMPLING_POLICY_TYPE_LENGTH = 64;

/**
 * The tail-sampling processors Kibana accepts. A project uses exactly one at a time.
 * Uses the collector's own names. 'adaptive_tail_sampling' may follow later.
 */
export const TAIL_SAMPLING_PROCESSOR = 'tail_sampling';
export type TailSamplingProcessor = typeof TAIL_SAMPLING_PROCESSOR;

/**
 * One policy of the upstream OpenTelemetry `tail_sampling` processor, for example
 * `{ name: 'keep-errors', type: 'status_code', status_code: { status_codes: ['ERROR'] } }`.
 *
 * The route only checks this outer shape. The block for each `type` is checked by the
 * policy validator in the handler, so `_validate` can return diagnostics instead of a 400.
 */
export interface TailSamplingPolicy {
  name: string;
  type: string;
  [block: string]: unknown;
}

export const tailSamplingPolicySchema = lazySchema(() =>
  z.looseObject({
    name: z.string().min(1).max(MAX_TAIL_SAMPLING_POLICY_NAME_LENGTH),
    type: z.string().max(MAX_TAIL_SAMPLING_POLICY_TYPE_LENGTH),
  })
);

/**
 * No limit on the number of policies: policies can be nested, so a count would not
 * bound the size. The control API enforces a size limit on the whole config.
 */
export const tailSamplingPoliciesSchema = lazySchema(() => z.array(tailSamplingPolicySchema));

/** The config of the `tail_sampling` processor. */
export interface TailSamplingConfig {
  policies: TailSamplingPolicy[];
}

/**
 * The processor and its config, as sent to `_validate` and `PUT`. A second processor
 * would turn this into a union keyed on `processor`.
 *
 * `config` is strict: only `policies` can be set. Other processor settings, such as
 * `decision_wait`, are controlled by Elastic and are rejected.
 */
export const tailSamplingSettingsSchema = lazySchema(() =>
  z.object({
    processor: z.literal(TAIL_SAMPLING_PROCESSOR),
    config: z.strictObject({ policies: tailSamplingPoliciesSchema }),
  })
);

/**
 * An error. Errors make the config invalid.
 *
 * `policyName` and `policyIndex` are set when the error comes from one policy. They are
 * left out when it is about the whole config.
 */
export interface TailSamplingDiagnostic {
  message: string;
  // Kind of problem, for example 'duplicate_name'. Set by Kibana's own checks.
  // The control API may not send one.
  code?: string;
  policyName?: string;
  // Position of the policy that caused the diagnostic.
  policyIndex?: number;
}

/**
 * Whether the control API has accepted the stored config.
 * - 'pending': saved in Kibana, the control API call has not succeeded yet.
 * - 'synced': the control API accepted the config.
 * - 'failed': the control API call failed and needs attention. The saved config is still the
 *   one the user sent, but it may not be applied.
 */
export type TailSamplingPolicyState = 'pending' | 'synced' | 'failed';

export interface TailSamplingResponse {
  // False until a config has been saved once. The page shows its empty state.
  saved: boolean;
  enabled: boolean;
  processor: TailSamplingProcessor;
  config: TailSamplingConfig;
  hash: string | null;
  // Left out until a config has been saved. A newer Kibana may add states, so the page
  // should treat an unrecognized value like 'pending'.
  policyState?: TailSamplingPolicyState;
  // Version of the stored document. Send it back on save to detect concurrent edits.
  version?: string;
  updatedBy?: string;
  updatedAt?: string;
}

export interface ValidateTailSamplingResponse {
  // False only when there are errors. Warnings do not affect it.
  valid: boolean;
  diagnostics: TailSamplingDiagnostic[];
  // Non-blocking. A warning about one policy sets `policyIndex`, a set-level one does not.
  // Always empty for now: the warning rules and their codes arrive in a separate change.
  warnings: TailSamplingDiagnostic[];
  // Hash of the config as validated.
  hash: string;
}
