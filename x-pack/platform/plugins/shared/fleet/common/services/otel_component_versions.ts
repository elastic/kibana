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
 * A patch version listed here (not `.0`) gets its own version-specific policy, e.g. `policy#9.4.6`,
 * so that agents of that minor at or above it can be served a different collector config than the
 * older agents of the same minor.
 */
export const OTEL_FEATURE_MIN_AGENT_VERSIONS: Readonly<Record<string, readonly string[]>> = {
  // `retry.retry_on_document_status` of the `elasticsearch` exporter
  retry_on_document_status: ['9.4.6', '9.5.2', '9.6.0'],
  // `azure_auth` extension, used by the OTLP output with Azure authentication
  azure_auth: ['9.3.6', '9.4.3', '9.5.0'],
};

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

// `getPatchVariantVersions()` of the default table, computed once: `resolveVariantVersion` runs per agent
const DEFAULT_PATCH_VARIANT_VERSIONS = getPatchVariantVersions();

const getPatchVariantVersionsOf = (
  featureVersions: Readonly<Record<string, readonly string[]>>
): string[] =>
  featureVersions === OTEL_FEATURE_MIN_AGENT_VERSIONS
    ? DEFAULT_PATCH_VARIANT_VERSIONS
    : getPatchVariantVersions(featureVersions);

/**
 * Patch variant versions of the given minors, e.g. `['9.4']` -> `['9.4.3', '9.4.6']`.
 */
export const getPatchVariantVersionsForMinors = (
  minors: readonly string[],
  featureVersions: Readonly<Record<string, readonly string[]>> = OTEL_FEATURE_MIN_AGENT_VERSIONS
): string[] => {
  const minorSet = new Set(minors);
  return getPatchVariantVersionsOf(featureVersions).filter((version) =>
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
  const patchVariant = getPatchVariantVersionsOf(featureVersions)
    .filter((version) => toMinor(version) === minor && compare(coerced, version) >= 0)
    .at(-1);
  return patchVariant ?? minor;
};
