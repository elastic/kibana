/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  ConfigDeprecation,
  ConfigDeprecationFactory,
  ConfigPath,
  PackageInfo,
} from '@kbn/config';
import { ObjectType, type Type } from '@kbn/config-schema';
import type { PluginName } from '@kbn/core-base-common';
import type { PluginConfigDescriptor } from '@kbn/core-plugins-server';
import type { ModuleGroup } from '@kbn/projects-solutions-groups';
import type { PluginWrapper } from './plugin';

/** @internal */
export interface DiscoveredPluginMetadata {
  readonly id: string;
  readonly group?: ModuleGroup;
  readonly configPath: string;
  readonly requiredPlugins: readonly string[];
  readonly defaultEnabled: boolean;
  readonly allowedEnabledValues: readonly boolean[];
}

/** @internal */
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

/** @internal */
export interface DiscoveredPluginsMetadata {
  readonly plugins: readonly DiscoveredPluginMetadata[];
  readonly enablementDeprecations: readonly PluginEnablementDeprecation[];
}

type JoiSchema = ReturnType<Type<unknown>['getSchema']>;

interface JoiSchemaWithIds {
  readonly _ids?: {
    readonly _byKey?: ReadonlyMap<string, { readonly schema?: JoiSchema }>;
  };
}

type RawCapturedDeprecation =
  | { readonly kind: 'rename'; readonly from: string; readonly to: string }
  | { readonly kind: 'unused'; readonly path: string };

const ENABLED_CANDIDATES = [true, false] as const;

const noopDeprecation: ConfigDeprecation = () => undefined;

const compareAscii = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const normalizeConfigPath = (configPath: ConfigPath): string =>
  Array.isArray(configPath) ? configPath.join('.') : configPath;

const resolveDeprecationPath = (rootPath: string, subPath: string): string =>
  rootPath !== '' ? `${rootPath}.${subPath}` : subPath;

const extractEnabledJoiSchema = (configSchema: Type<unknown>): JoiSchema | undefined => {
  if (configSchema instanceof ObjectType) {
    return configSchema.getPropSchemas().enabled?.getSchema();
  }

  return (configSchema.getSchema() as JoiSchemaWithIds)._ids?._byKey?.get('enabled')?.schema;
};

const createServerlessValidationContext = (packageInfo: PackageInfo): Record<string, unknown> => ({
  ...packageInfo,
  buildFlavor: 'serverless',
  dev: false,
  prod: true,
  serverless: true,
  dist: true,
});

export const probePluginEnabledSchema = (
  configDescriptor: PluginConfigDescriptor | undefined,
  packageInfo: PackageInfo
): Pick<DiscoveredPluginMetadata, 'defaultEnabled' | 'allowedEnabledValues'> => {
  const enabledSchema = configDescriptor
    ? extractEnabledJoiSchema(configDescriptor.schema)
    : undefined;
  if (!enabledSchema) {
    return {
      defaultEnabled: true,
      allowedEnabledValues: [],
    };
  }

  const validateOptions = {
    context: createServerlessValidationContext(packageInfo),
    presence: 'required' as const,
  };
  const defaultResult = enabledSchema.validate(undefined, validateOptions);
  const defaultEnabled = defaultResult.error ? true : defaultResult.value !== false;
  const allowedEnabledValues = ENABLED_CANDIDATES.filter(
    (candidate) => !enabledSchema.validate(candidate, validateOptions).error
  );

  return {
    defaultEnabled,
    allowedEnabledValues,
  };
};

const capturePluginDeprecations = (
  rootPath: string,
  configDescriptor: PluginConfigDescriptor | undefined
): readonly RawCapturedDeprecation[] => {
  if (!configDescriptor?.deprecations) {
    return [];
  }

  const captured: RawCapturedDeprecation[] = [];
  const factory: ConfigDeprecationFactory = {
    deprecate: () => noopDeprecation,
    deprecateFromRoot: () => noopDeprecation,
    rename: (oldKey, newKey) => {
      captured.push({
        kind: 'rename',
        from: resolveDeprecationPath(rootPath, oldKey),
        to: resolveDeprecationPath(rootPath, newKey),
      });
      return noopDeprecation;
    },
    renameFromRoot: (oldKey, newKey) => {
      captured.push({
        kind: 'rename',
        from: oldKey,
        to: newKey,
      });
      return noopDeprecation;
    },
    unused: (unusedKey) => {
      captured.push({
        kind: 'unused',
        path: resolveDeprecationPath(rootPath, unusedKey),
      });
      return noopDeprecation;
    },
    unusedFromRoot: (unusedKey) => {
      captured.push({
        kind: 'unused',
        path: unusedKey,
      });
      return noopDeprecation;
    },
  };

  configDescriptor.deprecations(factory);
  return captured;
};

const filterEnablementDeprecation = (
  entry: RawCapturedDeprecation,
  allConfigPaths: ReadonlySet<string>,
  allEnabledPaths: ReadonlySet<string>
): PluginEnablementDeprecation | undefined => {
  switch (entry.kind) {
    case 'rename':
      if (allEnabledPaths.has(entry.to)) {
        return { kind: 'rename', scope: 'enabled', from: entry.from, to: entry.to };
      }
      if (allConfigPaths.has(entry.to)) {
        return { kind: 'rename', scope: 'namespace', from: entry.from, to: entry.to };
      }
      return undefined;
    case 'unused':
      if (allEnabledPaths.has(entry.path)) {
        return { kind: 'unused', scope: 'enabled', path: entry.path };
      }
      return undefined;
  }
};

const deprecationSortKey = (entry: PluginEnablementDeprecation): string =>
  entry.kind === 'rename'
    ? `rename:${entry.scope}:${entry.from}:${entry.to}`
    : `unused:${entry.scope}:${entry.path}`;

/** Inspects discovered plugins for Serverless enablement defaults, allowed values, and enablement deprecations. */
export const inspectDiscoveredPluginsMetadata = ({
  discoveredPlugins,
  pluginConfigDescriptors,
  packageInfo,
}: {
  readonly discoveredPlugins: readonly PluginWrapper[];
  readonly pluginConfigDescriptors: ReadonlyMap<PluginName, PluginConfigDescriptor>;
  readonly packageInfo: PackageInfo;
}): DiscoveredPluginsMetadata => {
  const plugins = discoveredPlugins
    .map((plugin): DiscoveredPluginMetadata => {
      const configPath = normalizeConfigPath(plugin.configPath);
      const { defaultEnabled, allowedEnabledValues } = probePluginEnabledSchema(
        pluginConfigDescriptors.get(plugin.name),
        packageInfo
      );

      return {
        id: plugin.name,
        ...(plugin.group !== undefined ? { group: plugin.group } : {}),
        configPath,
        requiredPlugins: [...plugin.requiredPlugins],
        defaultEnabled,
        allowedEnabledValues,
      };
    })
    .sort((a, b) => compareAscii(a.id, b.id));

  const allConfigPaths = new Set(
    plugins.map((plugin) => plugin.configPath).filter((configPath) => configPath !== '')
  );
  const allEnabledPaths = new Set([...allConfigPaths].map((configPath) => `${configPath}.enabled`));

  const filteredDeprecations = discoveredPlugins
    .flatMap((plugin) =>
      capturePluginDeprecations(
        normalizeConfigPath(plugin.configPath),
        pluginConfigDescriptors.get(plugin.name)
      )
    )
    .map((entry) => filterEnablementDeprecation(entry, allConfigPaths, allEnabledPaths))
    .filter((entry): entry is PluginEnablementDeprecation => entry !== undefined);

  const enablementDeprecations = [
    ...new Map(
      filteredDeprecations.map((entry) => [deprecationSortKey(entry), entry] as const)
    ).entries(),
  ]
    .sort(([aKey], [bKey]) => compareAscii(aKey, bKey))
    .map(([, entry]) => entry);

  return {
    plugins,
    enablementDeprecations,
  };
};
