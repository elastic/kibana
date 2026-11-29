/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { stripVersionQualifier } from '@kbn/std';
import type {
  DiscoveredPluginMetadata,
  DiscoveredPluginsMetadata,
  PluginEnablementDeprecation,
} from '@kbn/core-plugins-server-internal';
import { MAIN_SAVED_OBJECT_INDEX, type SavedObjectsType } from '@kbn/core-saved-objects-server';
import { getLatestModelVersion } from '@kbn/core-saved-objects-base-server-internal';
import { getBaseMappings, type IndexMappingSafe } from '@kbn/core-saved-objects-utils-server';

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

export interface BuildMigratorManifestInput {
  readonly kibanaVersion: string;
  readonly commitSha: string;
  readonly baseRootMappings?: IndexMappingSafe;
  readonly removedTypes: readonly string[];
  readonly wipTypes: readonly string[];
  readonly discoveredPluginsMetadata: DiscoveredPluginsMetadata;
  readonly savedObjectTypes: readonly SavedObjectsType[];
  readonly getTypeOwner: (typeName: string) => string | undefined;
}

export const CONDITIONAL_REGISTRATION_PREDICATES: readonly ConditionalPredicate[] = [
  { path: 'xpack.infra.featureFlags.metricsExplorerEnabled', match: 'equals', value: true },
  { path: 'xpack.streams.canvas.enabled', match: 'equals', value: true },
  {
    path: 'xpack.securitySolution.enableExperimental',
    match: 'arrayIncludes',
    value: 'disable:responseActionsScriptLibraryManagement',
  },
  { path: 'xpack.evals.mode', match: 'notEqualsWhenSet', value: 'runtime' },
  { path: 'xpack.mitreAttack.managedSourceEnabled', match: 'equals', value: false },
];

export const APPLIED_ENABLEMENT_ALIASES: readonly AppliedEnablementAlias[] = [
  { fromNamespace: 'xpack.uptime', toNamespace: 'xpack.synthetics' },
];

export const CUSTOM_ENABLEMENT_DEPRECATIONS: readonly CustomEnablementDeprecation[] = [
  { kind: 'custom', path: 'xpack.cloud.full_story.enabled', match: 'defined' },
  { kind: 'custom', path: 'telemetry.enabled', match: 'falseOrStringFalse' },
];

const compareAscii = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const sortUniqueStrings = (values: readonly string[]): readonly string[] =>
  [...new Set(values)].sort(compareAscii);

const sortObjectKeysDeep = <T>(value: T): T => {
  if (Array.isArray(value)) {
    return value.map((item) => sortObjectKeysDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([aKey], [bKey]) => compareAscii(aKey, bKey))
      .map(([key, entryValue]) => [key, sortObjectKeysDeep(entryValue)] as const);
    return Object.fromEntries(entries) as T;
  }
  return value;
};

const isAppliedNamespaceAlias = (
  entry: PluginEnablementDeprecation,
  appliedAliases: readonly AppliedEnablementAlias[]
): boolean =>
  entry.kind === 'rename' &&
  entry.scope === 'namespace' &&
  appliedAliases.some(
    (alias) => alias.fromNamespace === entry.from && alias.toNamespace === entry.to
  );

const deprecationSortKey = (entry: DeprecatedEnablementAlias): string => {
  switch (entry.kind) {
    case 'rename':
      return `rename:${entry.scope}:${entry.from}:${entry.to}`;
    case 'unused':
      return `unused:${entry.scope}:${entry.path}`;
    case 'custom':
      return `custom:${entry.match}:${entry.path}`;
  }
};

const buildDeprecatedEnablementAliases = (
  enablementDeprecations: readonly PluginEnablementDeprecation[],
  appliedAliases: readonly AppliedEnablementAlias[],
  customDeprecations: readonly CustomEnablementDeprecation[]
): readonly DeprecatedEnablementAlias[] => {
  const combined: readonly DeprecatedEnablementAlias[] = [
    ...enablementDeprecations.filter((entry) => !isAppliedNamespaceAlias(entry, appliedAliases)),
    ...customDeprecations,
  ];
  const uniqueByKey = new Map(combined.map((entry) => [deprecationSortKey(entry), entry] as const));
  return [...uniqueByKey.entries()]
    .sort(([aKey], [bKey]) => compareAscii(aKey, bKey))
    .map(([, entry]) => entry);
};

const toManifestPluginEntry = (plugin: DiscoveredPluginMetadata): ManifestPluginEntry => ({
  ...(plugin.group !== undefined ? { group: plugin.group } : {}),
  configPath: plugin.configPath,
  defaultEnabled: plugin.defaultEnabled,
  allowedEnabledValues: [...plugin.allowedEnabledValues],
  requiredPlugins: sortUniqueStrings(plugin.requiredPlugins),
});

const buildManifestPlugins = (
  plugins: readonly DiscoveredPluginMetadata[]
): Readonly<Record<string, ManifestPluginEntry>> =>
  Object.fromEntries(
    [...plugins]
      .sort((a, b) => compareAscii(a.id, b.id))
      .map((plugin) => [plugin.id, toManifestPluginEntry(plugin)] as const)
  );

const validateTypeOwnership = (
  typeName: string,
  owner: string | undefined,
  plugins: Readonly<Record<string, ManifestPluginEntry>>
): string => {
  const pluginId = owner?.trim();
  if (!pluginId) {
    throw new Error(`Saved object type "${typeName}" has no owning plugin recorded`);
  }
  if (pluginId === 'core') {
    return pluginId;
  }
  const ownerPlugin = plugins[pluginId];
  if (!ownerPlugin) {
    throw new Error(
      `Saved object type "${typeName}" is owned by unknown plugin "${pluginId}" not present in discovered plugins`
    );
  }
  if (!ownerPlugin.group?.trim()) {
    throw new Error(
      `Plugin "${pluginId}" owns saved object type "${typeName}" but has no package group`
    );
  }
  return pluginId;
};

const buildManifestIndices = (
  savedObjectTypes: readonly SavedObjectsType[],
  getTypeOwner: (typeName: string) => string | undefined,
  plugins: Readonly<Record<string, ManifestPluginEntry>>
): Readonly<Record<string, readonly ManifestSavedObjectTypeEntry[]>> => {
  const grouped = savedObjectTypes.reduce<Map<string, ManifestSavedObjectTypeEntry[]>>(
    (acc, type) => {
      const pluginId = validateTypeOwnership(type.name, getTypeOwner(type.name), plugins);
      const indexPrefix = type.indexPattern ?? MAIN_SAVED_OBJECT_INDEX;
      const entry: ManifestSavedObjectTypeEntry = {
        name: type.name,
        latestModelVersion: getLatestModelVersion(type),
        pluginId,
      };
      const existing = acc.get(indexPrefix);
      acc.set(indexPrefix, existing ? [...existing, entry] : [entry]);
      return acc;
    },
    new Map()
  );

  return Object.fromEntries(
    [...grouped.entries()]
      .sort(([aIndex], [bIndex]) => compareAscii(aIndex, bIndex))
      .map(([indexPrefix, entries]) => [
        indexPrefix,
        [...entries].sort((a, b) => compareAscii(a.name, b.name)),
      ])
  );
};

/** Builds a deterministic Serverless Saved Objects migrator manifest from discovered metadata and types. */
export const buildMigratorManifest = ({
  kibanaVersion,
  commitSha,
  baseRootMappings = getBaseMappings(),
  removedTypes,
  wipTypes,
  discoveredPluginsMetadata,
  savedObjectTypes,
  getTypeOwner,
}: BuildMigratorManifestInput): MigratorManifest => {
  const normalizedCommitSha = commitSha.trim();
  if (!normalizedCommitSha) {
    throw new Error('commitSha must be a non-empty string');
  }

  const plugins = buildManifestPlugins(discoveredPluginsMetadata.plugins);
  const indices = buildManifestIndices(savedObjectTypes, getTypeOwner, plugins);

  return {
    schemaVersion: MIGRATOR_MANIFEST_SCHEMA_VERSION,
    kibanaVersion: stripVersionQualifier(kibanaVersion),
    commitSha: normalizedCommitSha,
    baseRootMappings: sortObjectKeysDeep(baseRootMappings),
    removedTypes: sortUniqueStrings(removedTypes),
    wipTypes: sortUniqueStrings(wipTypes),
    conditionalPredicates: [...CONDITIONAL_REGISTRATION_PREDICATES],
    appliedEnablementAliases: [...APPLIED_ENABLEMENT_ALIASES],
    deprecatedEnablementAliases: buildDeprecatedEnablementAliases(
      discoveredPluginsMetadata.enablementDeprecations,
      APPLIED_ENABLEMENT_ALIASES,
      CUSTOM_ENABLEMENT_DEPRECATIONS
    ),
    plugins,
    indices,
  };
};

/** Serializes a migrator manifest as deterministic minified JSON. */
export const serializeMigratorManifest = (manifest: MigratorManifest): string =>
  JSON.stringify(manifest);
