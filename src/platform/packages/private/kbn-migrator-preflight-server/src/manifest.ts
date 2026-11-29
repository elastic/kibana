/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFileSync } from 'fs';
import type { IndexMappingSafe } from '@kbn/core-saved-objects-utils-server';
import { isPlainRecord } from './config_path';

export const MIGRATOR_MANIFEST_SCHEMA_VERSION = 1 as const;

export type ConditionalPredicate =
  | {
      readonly path: string;
      readonly match: 'equals';
      readonly value: boolean;
    }
  | {
      readonly path: string;
      readonly match: 'arrayIncludes';
      readonly value: string;
    }
  | {
      readonly path: string;
      readonly match: 'notEqualsWhenSet';
      readonly value: string;
    };

export interface AppliedEnablementAlias {
  readonly fromNamespace: string;
  readonly toNamespace: string;
}

export type PluginEnablementDeprecation =
  | {
      readonly kind: 'rename';
      readonly scope: 'enabled' | 'namespace';
      readonly from: string;
      readonly to: string;
    }
  | {
      readonly kind: 'unused';
      readonly scope: 'enabled';
      readonly path: string;
    };

export interface CustomEnablementDeprecation {
  readonly kind: 'custom';
  readonly path: string;
  readonly match: 'defined' | 'falseOrStringFalse';
}

export type DeprecatedEnablementAlias = PluginEnablementDeprecation | CustomEnablementDeprecation;

export interface ManifestPluginEntry {
  readonly group?: string;
  readonly configPath: string;
  readonly defaultEnabled: boolean;
  readonly allowedEnabledValues: readonly boolean[];
  readonly requiredPlugins: readonly string[];
}

export interface ManifestSavedObjectTypeEntry {
  readonly name: string;
  readonly latestModelVersion: number;
  readonly pluginId: string;
}

export interface MigratorManifest {
  readonly schemaVersion: typeof MIGRATOR_MANIFEST_SCHEMA_VERSION;
  readonly kibanaVersion: string;
  readonly commitSha: string;
  readonly baseRootMappings: IndexMappingSafe;
  readonly removedTypes: readonly string[];
  readonly wipTypes: readonly string[];
  readonly conditionalPredicates: readonly ConditionalPredicate[];
  readonly appliedEnablementAliases: readonly AppliedEnablementAlias[];
  readonly deprecatedEnablementAliases: readonly DeprecatedEnablementAlias[];
  readonly plugins: Readonly<Record<string, ManifestPluginEntry>>;
  readonly indices: Readonly<Record<string, readonly ManifestSavedObjectTypeEntry[]>>;
}

export type ManifestLoadResult =
  | { readonly ok: true; readonly manifest: MigratorManifest }
  | { readonly ok: false; readonly reason: string; readonly detail: string };

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const isStringArray = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

const isNonEmptyStringArray = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every(isNonEmptyString);

const isBooleanArray = (value: unknown): value is readonly boolean[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'boolean');

const isConditionalPredicate = (value: unknown): value is ConditionalPredicate => {
  if (!isPlainRecord(value) || !isNonEmptyString(value.path)) {
    return false;
  }
  switch (value.match) {
    case 'equals':
      return typeof value.value === 'boolean';
    case 'arrayIncludes':
    case 'notEqualsWhenSet':
      return isNonEmptyString(value.value);
    default:
      return false;
  }
};

const isAppliedEnablementAlias = (value: unknown): value is AppliedEnablementAlias =>
  isPlainRecord(value) &&
  isNonEmptyString(value.fromNamespace) &&
  isNonEmptyString(value.toNamespace);

const isDeprecatedEnablementAlias = (value: unknown): value is DeprecatedEnablementAlias => {
  if (!isPlainRecord(value)) {
    return false;
  }
  switch (value.kind) {
    case 'rename':
      return (
        (value.scope === 'enabled' || value.scope === 'namespace') &&
        isNonEmptyString(value.from) &&
        isNonEmptyString(value.to)
      );
    case 'unused':
      return value.scope === 'enabled' && isNonEmptyString(value.path);
    case 'custom':
      return (
        (value.match === 'defined' || value.match === 'falseOrStringFalse') &&
        isNonEmptyString(value.path)
      );
    default:
      return false;
  }
};

const isManifestPluginEntry = (value: unknown): value is ManifestPluginEntry =>
  isPlainRecord(value) &&
  (value.group === undefined || isNonEmptyString(value.group)) &&
  typeof value.configPath === 'string' &&
  typeof value.defaultEnabled === 'boolean' &&
  isBooleanArray(value.allowedEnabledValues) &&
  isStringArray(value.requiredPlugins);

const isManifestTypeEntry = (
  value: unknown,
  plugins: Record<string, unknown>
): value is ManifestSavedObjectTypeEntry =>
  isPlainRecord(value) &&
  isNonEmptyString(value.name) &&
  typeof value.latestModelVersion === 'number' &&
  Number.isInteger(value.latestModelVersion) &&
  value.latestModelVersion >= 0 &&
  isNonEmptyString(value.pluginId) &&
  (value.pluginId === 'core' || Object.hasOwn(plugins, value.pluginId));

const isValidBaseRootMappings = (value: unknown): value is IndexMappingSafe =>
  isPlainRecord(value) && isPlainRecord(value.properties);

const isValidPluginsMap = (value: unknown): value is Record<string, ManifestPluginEntry> =>
  isPlainRecord(value) &&
  Object.entries(value).every(
    ([id, entry]) => isNonEmptyString(id) && isManifestPluginEntry(entry)
  );

const isValidIndicesMap = (
  value: unknown,
  plugins: Record<string, unknown>
): value is Record<string, readonly ManifestSavedObjectTypeEntry[]> => {
  if (!isPlainRecord(value)) {
    return false;
  }
  const entries = Object.entries(value);
  return (
    entries.length > 0 &&
    entries.every(
      ([prefix, types]) =>
        isNonEmptyString(prefix) &&
        Array.isArray(types) &&
        types.every((entry) => isManifestTypeEntry(entry, plugins))
    )
  );
};

interface ManifestRule {
  readonly check: (raw: Record<string, unknown>) => boolean;
  readonly reason: string;
  readonly detail: string;
}

const MANIFEST_RULES: readonly ManifestRule[] = [
  {
    check: (raw) => raw.schemaVersion === MIGRATOR_MANIFEST_SCHEMA_VERSION,
    reason: 'unsupported_manifest_schema_version',
    detail: `Expected manifest schemaVersion ${MIGRATOR_MANIFEST_SCHEMA_VERSION}`,
  },
  {
    check: (raw) => isNonEmptyString(raw.kibanaVersion),
    reason: 'invalid_manifest',
    detail: 'Manifest kibanaVersion must be a non-empty string',
  },
  {
    check: (raw) => isNonEmptyString(raw.commitSha),
    reason: 'invalid_manifest',
    detail: 'Manifest commitSha must be a non-empty string',
  },
  {
    check: (raw) => isValidBaseRootMappings(raw.baseRootMappings),
    reason: 'invalid_manifest',
    detail: 'Manifest baseRootMappings must define properties',
  },
  {
    check: (raw) => isNonEmptyStringArray(raw.removedTypes),
    reason: 'invalid_manifest',
    detail: 'Manifest removedTypes must be an array of non-empty strings',
  },
  {
    check: (raw) => isNonEmptyStringArray(raw.wipTypes),
    reason: 'invalid_manifest',
    detail: 'Manifest wipTypes must be an array of non-empty strings',
  },
  {
    check: (raw) =>
      Array.isArray(raw.conditionalPredicates) &&
      raw.conditionalPredicates.every(isConditionalPredicate),
    reason: 'invalid_manifest',
    detail: 'Manifest conditionalPredicates contains an invalid entry',
  },
  {
    check: (raw) =>
      Array.isArray(raw.appliedEnablementAliases) &&
      raw.appliedEnablementAliases.every(isAppliedEnablementAlias),
    reason: 'invalid_manifest',
    detail: 'Manifest appliedEnablementAliases contains an invalid entry',
  },
  {
    check: (raw) =>
      Array.isArray(raw.deprecatedEnablementAliases) &&
      raw.deprecatedEnablementAliases.every(isDeprecatedEnablementAlias),
    reason: 'invalid_manifest',
    detail: 'Manifest deprecatedEnablementAliases contains an invalid entry',
  },
  {
    check: (raw) => isValidPluginsMap(raw.plugins),
    reason: 'invalid_manifest',
    detail: 'Manifest plugins map contains an invalid entry',
  },
  {
    check: (raw) => isPlainRecord(raw.plugins) && isValidIndicesMap(raw.indices, raw.plugins),
    reason: 'invalid_manifest',
    detail: 'Manifest indices map is empty or contains an invalid type entry',
  },
];

/** Validates that a parsed JSON value conforms to the v1 migrator manifest schema. */
export const validateMigratorManifest = (raw: unknown): ManifestLoadResult => {
  if (!isPlainRecord(raw)) {
    return {
      ok: false,
      reason: 'invalid_manifest',
      detail: 'Manifest root must be a JSON object',
    };
  }

  const failedRule = MANIFEST_RULES.find((rule) => !rule.check(raw));
  if (failedRule) {
    return {
      ok: false,
      reason: failedRule.reason,
      detail: failedRule.detail,
    };
  }

  return {
    ok: true,
    manifest: raw as unknown as MigratorManifest,
  };
};

/** Loads and validates a migrator manifest JSON file from disk. */
export const loadManifestFromFile = (manifestPath: string | undefined): ManifestLoadResult => {
  if (!isNonEmptyString(manifestPath)) {
    return {
      ok: false,
      reason: 'missing_manifest',
      detail: 'Manifest path is not configured',
    };
  }

  try {
    const rawContent = readFileSync(manifestPath, 'utf8');
    const parsed: unknown = JSON.parse(rawContent);
    return validateMigratorManifest(parsed);
  } catch (error) {
    const isMissing =
      typeof error === 'object' &&
      error !== null &&
      (error as NodeJS.ErrnoException).code === 'ENOENT';
    return {
      ok: false,
      reason: isMissing ? 'missing_manifest' : 'invalid_manifest',
      detail: error instanceof Error ? error.message : String(error),
    };
  }
};
