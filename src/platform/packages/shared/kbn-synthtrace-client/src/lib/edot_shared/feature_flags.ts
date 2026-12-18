/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createSeededRandom } from '../utils/seeded_random';
import { pickWeighted } from './random';

// The OpenTelemetry semantic conventions event of a feature flag evaluation, which the OpenFeature
// OTel hooks emit for every evaluation of a flag
export const EVENT_FEATURE_FLAG_EVALUATION = 'feature_flag.evaluation';

export const ATTR_FEATURE_FLAG_KEY = 'feature_flag.key';
export const ATTR_FEATURE_FLAG_PROVIDER = 'feature_flag.provider.name';
export const ATTR_FEATURE_FLAG_VARIANT = 'feature_flag.result.variant';
export const ATTR_FEATURE_FLAG_VALUE = 'feature_flag.result.value';
export const ATTR_FEATURE_FLAG_REASON = 'feature_flag.result.reason';
export const ATTR_FEATURE_FLAG_CONTEXT_ID = 'feature_flag.context.id';

/** A variant of a flag, served to a share of the evaluation contexts. */
export interface FeatureFlagVariant {
  name: string;
  /** Share of the contexts that get the variant, relative to the flag's other variants. */
  weight: number;
  value: string | number | boolean;
}

export interface FeatureFlag {
  key: string;
  /** The OpenFeature provider that serves the flag, e.g. `flagd`. */
  provider: string;
  variants: readonly [FeatureFlagVariant, ...FeatureFlagVariant[]];
}

/** What one evaluation of a flag returned, for the `feature_flag.evaluation` event. */
export interface FeatureFlagEvaluation {
  key: string;
  provider: string;
  variant: string;
  value: string | number | boolean;
  /**
   * Why the provider served the variant: `split` for a percentage rollout, `static` for a flag with
   * a single variant, as the semantic conventions word OpenFeature's resolution reasons.
   */
  reason: 'split' | 'static';
  /** The targeting key of the evaluation context: the user's ID, or the visitor's. */
  contextId: string;
}

/**
 * The variant of `flag` that the context `contextId` gets. Providers hash the targeting key, so a
 * context always gets the same variant: the draw only depends on the flag and the context.
 */
export const evaluateFeatureFlag = (
  seed: string,
  flag: FeatureFlag,
  contextId: string
): FeatureFlagEvaluation => {
  const { key, provider, variants } = flag;
  const variant = pickWeighted(
    createSeededRandom(`${seed}:flag:${key}:${contextId}`),
    variants,
    ({ weight }) => weight
  );
  return {
    key,
    provider,
    variant: variant.name,
    value: variant.value,
    reason: variants.length > 1 ? 'split' : 'static',
    contextId,
  };
};

/** The attributes of a `feature_flag.evaluation` event. */
export const featureFlagAttributes = ({
  key,
  provider,
  variant,
  value,
  reason,
  contextId,
}: FeatureFlagEvaluation): Record<string, unknown> => ({
  [ATTR_FEATURE_FLAG_KEY]: key,
  [ATTR_FEATURE_FLAG_PROVIDER]: provider,
  [ATTR_FEATURE_FLAG_VARIANT]: variant,
  // A value of any type, written as a string so that the field keeps one type across flags
  [ATTR_FEATURE_FLAG_VALUE]: String(value),
  [ATTR_FEATURE_FLAG_REASON]: reason,
  [ATTR_FEATURE_FLAG_CONTEXT_ID]: contextId,
});
