/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { KIBANA_GROUPS, type KibanaGroup } from '@kbn/projects-solutions-groups';
import { getConfigPath, hasConfigPath } from './config_path';
import type { ConditionalPredicate, DeprecatedEnablementAlias, MigratorManifest } from './manifest';

export const VALID_SERVERLESS_MODES = ['es', 'oblt', 'security', 'vectordb'] as const;

export type ServerlessMode = (typeof VALID_SERVERLESS_MODES)[number];

export interface ValidatePreflightConfigInput {
  readonly config: Record<string, unknown>;
  readonly manifest: MigratorManifest;
  readonly env?: NodeJS.ProcessEnv;
}

export type ConfigValidationResult =
  | {
      readonly ok: true;
      readonly serverlessMode: ServerlessMode;
      readonly allowlistPluginGroups?: readonly KibanaGroup[];
    }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly detail: string;
    };

interface ConfigFailure {
  readonly reason: string;
  readonly detail: string;
}

const KIBANA_GROUP_SET: ReadonlySet<string> = new Set(KIBANA_GROUPS);
const SERVERLESS_MODE_SET: ReadonlySet<string> = new Set(VALID_SERVERLESS_MODES);

const isValidServerlessMode = (value: unknown): value is ServerlessMode =>
  typeof value === 'string' && SERVERLESS_MODE_SET.has(value);

const isValidAllowlistGroups = (value: unknown): value is readonly KibanaGroup[] =>
  Array.isArray(value) &&
  value.every((group) => typeof group === 'string' && KIBANA_GROUP_SET.has(group));

const isStrictlyMigratorRole = (value: unknown): boolean =>
  Array.isArray(value) && value.length === 1 && value[0] === 'migrator';

const isBooleanFalseOrUndefined = (value: unknown): boolean =>
  value === undefined || value === false;

const isBooleanTrueOrUndefined = (value: unknown): boolean => value === undefined || value === true;

const isEmptyArrayOrUndefined = (value: unknown): boolean =>
  value === undefined || (Array.isArray(value) && value.length === 0);

const isRunOnRolesValid = (value: unknown): boolean =>
  value === undefined || (Array.isArray(value) && value.includes('migrator'));

type ConfigCheck = (
  config: Record<string, unknown>,
  env: NodeJS.ProcessEnv
) => ConfigFailure | undefined;

const STATIC_CONFIG_CHECKS: readonly ConfigCheck[] = [
  (config) =>
    isStrictlyMigratorRole(getConfigPath(config, 'node.roles'))
      ? undefined
      : { reason: 'invalid_node_roles', detail: 'node.roles must be strictly ["migrator"]' },
  (config) =>
    isValidServerlessMode(getConfigPath(config, 'serverless'))
      ? undefined
      : {
          reason: 'invalid_serverless_mode',
          detail: 'serverless profile is missing or unsupported',
        },
  (config) => {
    const groups = getConfigPath(config, 'plugins.allowlistPluginGroups');
    return groups === undefined || isValidAllowlistGroups(groups)
      ? undefined
      : {
          reason: 'invalid_allowlist_plugin_groups',
          detail: 'plugins.allowlistPluginGroups contains invalid group entries',
        };
  },
  (config) =>
    getConfigPath(config, 'migrations.algorithm') === 'zdt'
      ? undefined
      : {
          reason: 'unsupported_migrations_algorithm',
          detail: 'migrations.algorithm must be "zdt"',
        },
  (config) =>
    isBooleanFalseOrUndefined(getConfigPath(config, 'migrations.skip'))
      ? undefined
      : { reason: 'migrations_skip_enabled', detail: 'migrations.skip must not be enabled' },
  (config) =>
    !hasConfigPath(config, 'migrations.discardUnknownObjects') &&
    !hasConfigPath(config, 'migrations.discardCorruptObjects')
      ? undefined
      : {
          reason: 'migrations_discard_objects_configured',
          detail: 'migrations.discardUnknownObjects/discardCorruptObjects are not supported',
        },
  (config) =>
    isRunOnRolesValid(getConfigPath(config, 'migrations.zdt.runOnRoles'))
      ? undefined
      : {
          reason: 'migrations_zdt_run_on_roles_excluded',
          detail: 'migrations.zdt.runOnRoles must include "migrator"',
        },
  (config) =>
    isEmptyArrayOrUndefined(getConfigPath(config, 'migrations.allowWipTypes'))
      ? undefined
      : {
          reason: 'migrations_allow_wip_types_configured',
          detail: 'migrations.allowWipTypes must be empty',
        },
  (config) =>
    isBooleanTrueOrUndefined(getConfigPath(config, 'plugins.initialize'))
      ? undefined
      : { reason: 'plugins_initialize_disabled', detail: 'plugins.initialize must not be false' },
  (config) =>
    isBooleanFalseOrUndefined(getConfigPath(config, 'plugins.forceEnableAllPlugins'))
      ? undefined
      : {
          reason: 'plugins_force_enable_all',
          detail: 'plugins.forceEnableAllPlugins must not be true',
        },
  (config) =>
    isEmptyArrayOrUndefined(getConfigPath(config, 'plugins.paths'))
      ? undefined
      : { reason: 'plugins_paths_configured', detail: 'plugins.paths must be empty' },
  (config) =>
    isBooleanTrueOrUndefined(getConfigPath(config, 'savedObjects.enableAccessControl'))
      ? undefined
      : {
          reason: 'saved_objects_access_control_disabled',
          detail: 'savedObjects.enableAccessControl must not be false',
        },
  (config) =>
    isBooleanFalseOrUndefined(getConfigPath(config, 'elasticsearch.skipStartupConnectionCheck'))
      ? undefined
      : {
          reason: 'elasticsearch_skip_startup_connection_check',
          detail: 'elasticsearch.skipStartupConnectionCheck must not be true',
        },
  (config) =>
    isBooleanFalseOrUndefined(getConfigPath(config, 'elasticsearch.ssl.alwaysPresentCertificate'))
      ? undefined
      : {
          reason: 'elasticsearch_ssl_always_present_certificate',
          detail: 'elasticsearch.ssl.alwaysPresentCertificate must not be true',
        },
  (config, env) =>
    (!env.KIBANA_INDEX || env.KIBANA_INDEX === '') && !hasConfigPath(config, 'kibana.index')
      ? undefined
      : {
          reason: 'legacy_kibana_index_configured',
          detail: 'Legacy KIBANA_INDEX or kibana.index configuration is not supported',
        },
  (config) =>
    isBooleanFalseOrUndefined(getConfigPath(config, 'core.enableStripUnknownConfigWorkaround'))
      ? undefined
      : {
          reason: 'strip_unknown_config_workaround_enabled',
          detail: 'core.enableStripUnknownConfigWorkaround must not be true',
        },
];

const isConditionalPredicateTriggered = (
  config: Record<string, unknown>,
  predicate: ConditionalPredicate
): boolean => {
  const value = getConfigPath(config, predicate.path);
  switch (predicate.match) {
    case 'equals':
      return value === predicate.value;
    case 'arrayIncludes':
      return value !== undefined && (!Array.isArray(value) || value.includes(predicate.value));
    case 'notEqualsWhenSet':
      return value !== undefined && value !== predicate.value;
  }
};

const isDeprecatedAliasTriggered = (
  config: Record<string, unknown>,
  entry: DeprecatedEnablementAlias
): string | undefined => {
  switch (entry.kind) {
    case 'rename':
      return hasConfigPath(config, entry.from) ? entry.from : undefined;
    case 'unused':
      return hasConfigPath(config, entry.path) ? entry.path : undefined;
    case 'custom': {
      const value = getConfigPath(config, entry.path);
      switch (entry.match) {
        case 'defined':
          return value !== undefined ? entry.path : undefined;
        case 'falseOrStringFalse':
          return value === false || (typeof value === 'string' && value.toLowerCase() === 'false')
            ? entry.path
            : undefined;
      }
    }
  }
};

const checkManifestConfigGuards = (
  config: Record<string, unknown>,
  manifest: MigratorManifest
): ConfigFailure | undefined => {
  const triggeredPredicate = manifest.conditionalPredicates.find((predicate) =>
    isConditionalPredicateTriggered(config, predicate)
  );
  if (triggeredPredicate) {
    return {
      reason: 'conditional_registration_predicate_triggered',
      detail: `Conditional registration config override triggered: ${triggeredPredicate.path}`,
    };
  }

  const namespaceConflict = manifest.appliedEnablementAliases.find(
    ({ fromNamespace, toNamespace }) =>
      hasConfigPath(config, fromNamespace) && hasConfigPath(config, toNamespace)
  );
  if (namespaceConflict) {
    return {
      reason: 'enablement_alias_namespace_conflict',
      detail: `Conflicting enablement namespaces configured: ${namespaceConflict.fromNamespace} and ${namespaceConflict.toNamespace}`,
    };
  }

  const triggeredDeprecatedPath = manifest.deprecatedEnablementAliases
    .map((entry) => isDeprecatedAliasTriggered(config, entry))
    .find((path): path is string => path !== undefined);
  if (triggeredDeprecatedPath) {
    return {
      reason: 'deprecated_enablement_alias_configured',
      detail: `Deprecated enablement setting configured: ${triggeredDeprecatedPath}`,
    };
  }

  return undefined;
};

/** Validates merged Kibana configuration against all fail-closed preflight invariants. */
export const validatePreflightConfig = ({
  config,
  manifest,
  env = process.env,
}: ValidatePreflightConfigInput): ConfigValidationResult => {
  const staticFailure = STATIC_CONFIG_CHECKS.map((check) => check(config, env)).find(
    (failure): failure is ConfigFailure => failure !== undefined
  );
  if (staticFailure) {
    return { ok: false, ...staticFailure };
  }

  const manifestFailure = checkManifestConfigGuards(config, manifest);
  if (manifestFailure) {
    return { ok: false, ...manifestFailure };
  }

  const serverlessMode = getConfigPath(config, 'serverless') as ServerlessMode;
  const allowlistPluginGroups = getConfigPath(config, 'plugins.allowlistPluginGroups') as
    | readonly KibanaGroup[]
    | undefined;

  return {
    ok: true,
    serverlessMode,
    allowlistPluginGroups,
  };
};
