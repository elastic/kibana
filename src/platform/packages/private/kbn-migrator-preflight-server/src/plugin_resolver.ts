/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { KibanaGroup } from '@kbn/projects-solutions-groups';
import { getConfigPath, hasConfigPath } from './config_path';
import type {
  ManifestPluginEntry,
  ManifestSavedObjectTypeEntry,
  MigratorManifest,
} from './manifest';

export interface ActivePrefixTypes {
  readonly indexPrefix: string;
  readonly types: readonly ManifestSavedObjectTypeEntry[];
}

export type PluginResolutionResult =
  | {
      readonly ok: true;
      readonly activePlugins: ReadonlySet<string>;
      readonly activePrefixes: readonly ActivePrefixTypes[];
      readonly manifestKnownTypes: ReadonlySet<string>;
      readonly removedTypesSet: ReadonlySet<string>;
    }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly detail: string;
    };

export interface ResolveActivePluginsInput {
  readonly config: Record<string, unknown>;
  readonly manifest: MigratorManifest;
  readonly allowlistPluginGroups?: readonly KibanaGroup[];
}

const buildToNamespaceAliasMap = (manifest: MigratorManifest): ReadonlyMap<string, string> =>
  new Map(
    manifest.appliedEnablementAliases.map(
      ({ fromNamespace, toNamespace }) => [toNamespace, fromNamespace] as const
    )
  );

const resolveConfiguredEnabledValue = (
  config: Record<string, unknown>,
  configPath: string,
  aliasMap: ReadonlyMap<string, string>
): unknown => {
  if (configPath === '') {
    return undefined;
  }

  const direct = getConfigPath(config, `${configPath}.enabled`);
  if (direct !== undefined) {
    return direct;
  }

  const fromNamespace = aliasMap.get(configPath);
  if (fromNamespace && !hasConfigPath(config, configPath) && hasConfigPath(config, fromNamespace)) {
    return getConfigPath(config, `${fromNamespace}.enabled`);
  }

  return undefined;
};

const isPluginInAllowlistGroups = (
  plugin: ManifestPluginEntry,
  allowlistGroupSet: ReadonlySet<string> | undefined
): boolean => {
  if (!allowlistGroupSet) {
    return true;
  }
  return (
    plugin.group === 'common' || (plugin.group !== undefined && allowlistGroupSet.has(plugin.group))
  );
};

const computeTransitiveActivePlugins = (
  initialActive: ReadonlySet<string>,
  plugins: Readonly<Record<string, ManifestPluginEntry>>
): ReadonlySet<string> => {
  const pruneStep = (current: ReadonlySet<string>): ReadonlySet<string> => {
    const next = new Set(
      [...current].filter((pluginId) =>
        plugins[pluginId].requiredPlugins.every((requiredId) => current.has(requiredId))
      )
    );
    return next.size === current.size ? current : pruneStep(next);
  };

  return pruneStep(initialActive);
};

const collectAllManifestKnownTypes = (manifest: MigratorManifest): ReadonlySet<string> =>
  new Set(Object.values(manifest.indices).flatMap((entries) => entries.map((entry) => entry.name)));

/** Resolves enabled plugins, transitive requiredPlugins closure, and active saved object types per index prefix. */
export const resolveActivePluginsAndIndices = ({
  config,
  manifest,
  allowlistPluginGroups,
}: ResolveActivePluginsInput): PluginResolutionResult => {
  const aliasMap = buildToNamespaceAliasMap(manifest);
  const pluginEntries = Object.entries(manifest.plugins);

  const resolvedEnabledEntries = pluginEntries.map(([pluginId, plugin]) => ({
    pluginId,
    plugin,
    configuredEnabled: resolveConfiguredEnabledValue(config, plugin.configPath, aliasMap),
  }));

  const invalidOverride = resolvedEnabledEntries.find(
    ({ plugin, configuredEnabled }) =>
      configuredEnabled !== undefined &&
      (typeof configuredEnabled !== 'boolean' ||
        !plugin.allowedEnabledValues.includes(configuredEnabled))
  );
  if (invalidOverride) {
    return {
      ok: false,
      reason: 'disallowed_plugin_enablement_override',
      detail: `Disallowed enabled override for plugin "${invalidOverride.pluginId}" at "${invalidOverride.plugin.configPath}.enabled"`,
    };
  }

  const allowlistGroupSet = allowlistPluginGroups
    ? new Set<string>(allowlistPluginGroups)
    : undefined;

  const nonAllowlistedOverride = resolvedEnabledEntries.find(
    ({ plugin, configuredEnabled }) =>
      configuredEnabled !== undefined && !isPluginInAllowlistGroups(plugin, allowlistGroupSet)
  );
  if (nonAllowlistedOverride) {
    return {
      ok: false,
      reason: 'non_allowlisted_plugin_enablement_override',
      detail: `Configured enabled override for plugin "${nonAllowlistedOverride.pluginId}" outside plugins.allowlistPluginGroups`,
    };
  }

  const initialActive = new Set(
    resolvedEnabledEntries
      .filter(
        ({ plugin, configuredEnabled }) =>
          isPluginInAllowlistGroups(plugin, allowlistGroupSet) &&
          ((configuredEnabled as boolean | undefined) ?? plugin.defaultEnabled) === true
      )
      .map(({ pluginId }) => pluginId)
  );

  const activePlugins = computeTransitiveActivePlugins(initialActive, manifest.plugins);
  const wipTypeSet = new Set(manifest.wipTypes);

  const activePrefixes: readonly ActivePrefixTypes[] = Object.entries(manifest.indices)
    .map(([indexPrefix, entries]) => ({
      indexPrefix,
      types: entries.filter(
        (entry) => entry.pluginId === 'core' || activePlugins.has(entry.pluginId)
      ),
    }))
    .filter(({ types }) => types.length > 0);

  const activeWipType = activePrefixes
    .flatMap(({ types }) => types)
    .find((entry) => wipTypeSet.has(entry.name));
  if (activeWipType) {
    return {
      ok: false,
      reason: 'active_wip_type',
      detail: `Active saved object type "${activeWipType.name}" is marked as WIP`,
    };
  }

  return {
    ok: true,
    activePlugins,
    activePrefixes,
    manifestKnownTypes: collectAllManifestKnownTypes(manifest),
    removedTypesSet: new Set(manifest.removedTypes),
  };
};
