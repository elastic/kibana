/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getFlattenedObject } from '@kbn/std';

/**
 * Top-level agent policy keys that can never be set through `overrides`.
 */
export const DENIED_AGENT_POLICY_OVERRIDE_KEYS = [
  'inputs',
  'output_permissions',
  'receivers',
  'exporters',
  'processors',
  'connectors',
  'extensions',
  'service',
] as const;

/**
 * Override keys that correspond to settings-managed configuration (outputs, Fleet Server, and agent
 * binary source). Gated behind Settings: All over REST.
 */
export const SETTINGS_GATED_AGENT_POLICY_OVERRIDE_KEYS = [
  'outputs',
  'fleet',
  'agent.download',
] as const;

/**
 * The agent expands dotted keys (`service.pipelines`) into nested ones, so a key is denied when it
 * is exactly a denied key or a dotted path below it.
 */
export function getDeniedAgentPolicyOverrideKey(key: string): string | undefined {
  return DENIED_AGENT_POLICY_OVERRIDE_KEYS.find(
    (denied) => key === denied || key.startsWith(`${denied}.`)
  );
}

/**
 * True when `overrides` sets any Settings-gated key, so the caller must hold Settings: All in
 * addition to Agent policies: All.
 *
 * A gated sub-path such as `agent.download` can be supplied either dotted
 * (`{ 'agent.download.sourceURI': ... }`) or nested (`{ agent: { download: { sourceURI: ... } } }`);
 * both forms are merged identically into the delivered agent policy, so we match against the
 * flattened dotted paths as well as the raw top-level keys (the latter keeps an inert `{ outputs: {} }`
 * flagged even though it flattens to nothing).
 */
export function overridesRequireSettingsPrivilege(
  overrides?: Record<string, unknown> | null
): boolean {
  if (!overrides) {
    return false;
  }
  const keys = [...Object.keys(overrides), ...Object.keys(getFlattenedObject(overrides))];
  return keys.some((key) =>
    SETTINGS_GATED_AGENT_POLICY_OVERRIDE_KEYS.some(
      (gated) => key === gated || key.startsWith(`${gated}.`)
    )
  );
}

/** Returns a copy of `overrides` without denied keys, and the list of keys that were removed. */
export function sanitizeAgentPolicyOverrides(overrides: Record<string, any>): {
  overrides: Record<string, any>;
  removedKeys: string[];
} {
  const removedKeys: string[] = [];
  const sanitized: Record<string, any> = {};
  for (const [key, value] of Object.entries(overrides)) {
    if (getDeniedAgentPolicyOverrideKey(key)) {
      removedKeys.push(key);
    } else {
      sanitized[key] = value;
    }
  }
  return { overrides: sanitized, removedKeys };
}
