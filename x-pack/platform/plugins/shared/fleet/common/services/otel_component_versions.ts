/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import coerce from 'semver/functions/coerce';
import compare from 'semver/functions/compare';

/**
 * First agent version, per minor, whose bundled OpenTelemetry collector accepts a collector feature
 * that Fleet renders. Collector components fail on keys and component types they do not know, and
 * those can be added in patch releases, so one agent minor can contain both agents that accept a
 * feature and agents that reject it.
 *
 * A feature is accepted by an agent when an entry of the agent's minor is at or below the agent
 * version, or when the agent's minor is above the minor of every entry. A minor without an entry
 * below the highest one doesn't accept it. Versions were found with `elastic-agent otel validate`:
 * an entry is the first version known to accept the feature, so a later patch may be the first
 * one that actually does.
 *
 * A patch version listed here (not `.0`) gets its own version-specific policy, e.g. `policy#9.4.6`,
 * so that agents of that minor at or above it can be served a different collector config than the
 * older agents of the same minor.
 */
export const OTEL_FEATURE_MIN_AGENT_VERSIONS = {
  // `retry.retry_on_document_status` of the `elasticsearch` exporter
  retry_on_document_status: ['8.19.20', '9.4.6', '9.5.2', '9.6.0'],
  // `bulk_response_filter_path` of the `elasticsearch` exporter
  bulk_response_filter_path: ['8.19.20', '9.4.0'],
  // `suppress_conflict_errors` of the `elasticsearch` exporter
  suppress_conflict_errors: ['8.19.20', '9.4.0'],
  // `sending_queue.batch.sizer` of the `elasticsearch` exporter
  sending_queue_batch_sizer: ['8.19.20', '9.2.0'],
  // `include_source_on_error` of the `elasticsearch` exporter
  include_source_on_error: ['8.19.0', '9.1.0'],
  // `logs_dynamic_pipeline` of the `elasticsearch` exporter
  logs_dynamic_pipeline: ['8.19.0', '9.1.0'],
  // `azure_auth` extension, used by the OTLP output with Azure authentication
  azure_auth: ['9.3.6', '9.4.3', '9.5.0'],
} as const satisfies Record<string, readonly string[]>;

export type OtelFeature = keyof typeof OTEL_FEATURE_MIN_AGENT_VERSIONS;

const toMinor = (version: string): string | null => {
  const coerced = coerce(version);
  return coerced ? `${coerced.major}.${coerced.minor}` : null;
};

/**
 * Patch versions that get their own version-specific policy, sorted ascending.
 */
export const getPatchVariantVersions = (
  featureVersions: Readonly<Record<string, readonly string[]>> = OTEL_FEATURE_MIN_AGENT_VERSIONS
): string[] => {
  const versions = new Set<string>();
  for (const minVersions of Object.values(featureVersions)) {
    for (const version of minVersions) {
      const coerced = coerce(version);
      if (coerced && coerced.patch > 0) {
        versions.add(`${coerced.major}.${coerced.minor}.${coerced.patch}`);
      }
    }
  }
  return [...versions].sort(compare);
};

/**
 * Patch variant versions of the given minors, e.g. `['9.4']` -> `['9.4.3', '9.4.6']`.
 */
export const getPatchVariantVersionsForMinors = (
  minors: readonly string[],
  featureVersions: Readonly<Record<string, readonly string[]>> = OTEL_FEATURE_MIN_AGENT_VERSIONS
): string[] => {
  const minorSet = new Set(minors);
  return getPatchVariantVersions(featureVersions).filter((version) =>
    minorSet.has(toMinor(version) ?? '')
  );
};

/**
 * Version of the version-specific policy an agent is assigned to: the highest patch variant version of
 * the agent's minor that is at or below the agent version, otherwise the agent's minor. For example
 * `9.4.2` -> `9.4` and `9.4.8` -> `9.4.6`. Returns `null` for a version that can't be parsed.
 */
export const resolveVariantVersion = (
  agentVersion: string,
  featureVersions: Readonly<Record<string, readonly string[]>> = OTEL_FEATURE_MIN_AGENT_VERSIONS
): string | null => {
  const coerced = coerce(agentVersion);
  if (!coerced) {
    return null;
  }
  const minor = `${coerced.major}.${coerced.minor}`;
  const patchVariant = getPatchVariantVersions(featureVersions)
    .filter((version) => toMinor(version) === minor && compare(coerced, version) >= 0)
    .at(-1);
  return patchVariant ?? minor;
};

/**
 * Whether the collector of an agent of the given version accepts the feature. Without a version, e.g.
 * for the base policy that agents get before they are assigned to their version-specific policy, the
 * feature is considered not accepted, so that the config can be loaded by any supported agent.
 */
export const supportsOtelFeature = <
  TFeatureVersions extends Readonly<Record<string, readonly string[]>> =
    typeof OTEL_FEATURE_MIN_AGENT_VERSIONS,
>(
  feature: keyof TFeatureVersions & string,
  agentVersion: string | undefined,
  featureVersions: TFeatureVersions = OTEL_FEATURE_MIN_AGENT_VERSIONS as unknown as TFeatureVersions
): boolean => {
  const coerced = agentVersion ? coerce(agentVersion) : null;
  const minVersions = (featureVersions[feature] ?? [])
    .map((version) => coerce(version))
    .filter((version): version is NonNullable<typeof version> => version !== null);
  if (!coerced || minVersions.length === 0) {
    return false;
  }
  const isSameMinor = (version: (typeof minVersions)[number]) =>
    version.major === coerced.major && version.minor === coerced.minor;
  const sameMinor = minVersions.find(isSameMinor);
  if (sameMinor) {
    return compare(coerced, sameMinor) >= 0;
  }
  const highest = minVersions.reduce((max, version) => (compare(version, max) > 0 ? version : max));
  return compare(coerced, highest) > 0;
};
