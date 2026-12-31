/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import semver from 'semver';

const SEPARATOR = '#';

/**
 * The version of the variant that Fleet assigns an agent of the version to, among the deployed
 * policies of the agent policy: the newest patch variant of its minor at or below the agent version
 * (e.g. `9.4.6` for 9.4.8), otherwise its minor (e.g. `9.4`). Patch variants are only deployed for the
 * versions whose OpenTelemetry components changed in a patch.
 */
export const getVariantVersion = (
  policyIds: Iterable<string>,
  agentPolicyId: string,
  agentVersion: string
): string => {
  const agent = semver.coerce(agentVersion)!;
  const patchVariants = [...policyIds]
    .filter((policyId) => policyId.startsWith(`${agentPolicyId}${SEPARATOR}`))
    .map((policyId) => policyId.slice(agentPolicyId.length + SEPARATOR.length))
    .filter((version) => /^\d+\.\d+\.\d+$/.test(version))
    .filter((version) => {
      const { major, minor } = semver.parse(version)!;
      return major === agent.major && minor === agent.minor && semver.lte(version, agent);
    })
    .sort(semver.rcompare);
  return patchVariants[0] ?? `${agent.major}.${agent.minor}`;
};

/** The id of the variant that Fleet assigns an agent of the version to, see `getVariantVersion`. */
export const getVariantPolicyId = (
  policyIds: Iterable<string>,
  agentPolicyId: string,
  agentVersion: string
): string =>
  `${agentPolicyId}${SEPARATOR}${getVariantVersion(policyIds, agentPolicyId, agentVersion)}`;

/** Whether an agent version condition lets the input into a variant: Fleet evaluates it at the variant version. */
export const isConditionMetForVariant = (variantVersion: string, condition?: string): boolean =>
  condition === undefined || semver.satisfies(semver.coerce(variantVersion)!, condition);
