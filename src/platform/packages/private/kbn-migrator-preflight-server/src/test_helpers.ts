/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getBaseMappings, type IndexMapping } from '@kbn/core-saved-objects-utils-server';
import { MIGRATOR_MANIFEST_SCHEMA_VERSION, type MigratorManifest } from './manifest';

export const createTestManifest = (
  overrides: Partial<MigratorManifest> = {}
): MigratorManifest => ({
  schemaVersion: MIGRATOR_MANIFEST_SCHEMA_VERSION,
  kibanaVersion: '9.4.0',
  commitSha: 'abcdef1234567890abcdef1234567890abcdef12',
  baseRootMappings: getBaseMappings(),
  removedTypes: ['legacy-removed-type'],
  wipTypes: ['experimental-wip-type'],
  conditionalPredicates: [
    { path: 'xpack.infra.featureFlags.metricsExplorerEnabled', match: 'equals', value: true },
    {
      path: 'xpack.securitySolution.enableExperimental',
      match: 'arrayIncludes',
      value: 'disable:responseActionsScriptLibraryManagement',
    },
    { path: 'xpack.evals.mode', match: 'notEqualsWhenSet', value: 'runtime' },
  ],
  appliedEnablementAliases: [{ fromNamespace: 'xpack.uptime', toNamespace: 'xpack.synthetics' }],
  deprecatedEnablementAliases: [
    {
      kind: 'rename',
      scope: 'enabled',
      from: 'xpack.legacyPlugin.enabled',
      to: 'xpack.new.enabled',
    },
    { kind: 'rename', scope: 'namespace', from: 'xpack.oldNs', to: 'xpack.newNs' },
    { kind: 'unused', scope: 'enabled', path: 'xpack.removedPlugin.enabled' },
    { kind: 'custom', path: 'xpack.cloud.full_story.enabled', match: 'defined' },
    { kind: 'custom', path: 'telemetry.enabled', match: 'falseOrStringFalse' },
  ],
  plugins: {
    spaces: {
      group: 'platform',
      configPath: 'xpack.spaces',
      defaultEnabled: true,
      allowedEnabledValues: [true],
      requiredPlugins: [],
    },
    security: {
      group: 'platform',
      configPath: 'xpack.security',
      defaultEnabled: true,
      allowedEnabledValues: [],
      requiredPlugins: [],
    },
    developerToolbar: {
      group: 'platform',
      configPath: 'developer_toolbar',
      defaultEnabled: false,
      allowedEnabledValues: [false],
      requiredPlugins: [],
    },
    synthetics: {
      group: 'observability',
      configPath: 'xpack.synthetics',
      defaultEnabled: true,
      allowedEnabledValues: [true, false],
      requiredPlugins: ['spaces'],
    },
    alerting: {
      group: 'platform',
      configPath: 'xpack.alerting',
      defaultEnabled: true,
      allowedEnabledValues: [true, false],
      requiredPlugins: ['spaces'],
    },
    cases: {
      group: 'platform',
      configPath: 'xpack.cases',
      defaultEnabled: true,
      allowedEnabledValues: [true, false],
      requiredPlugins: ['alerting'],
    },
    commonHelper: {
      group: 'common',
      configPath: 'xpack.commonHelper',
      defaultEnabled: true,
      allowedEnabledValues: [true, false],
      requiredPlugins: [],
    },
  },
  indices: {
    '.kibana': [
      { name: 'config', latestModelVersion: 0, pluginId: 'core' },
      { name: 'space', latestModelVersion: 2, pluginId: 'spaces' },
      { name: 'synthetics-monitor', latestModelVersion: 3, pluginId: 'synthetics' },
    ],
    '.kibana_alerting_cases': [
      { name: 'alert', latestModelVersion: 4, pluginId: 'alerting' },
      { name: 'cases', latestModelVersion: 1, pluginId: 'cases' },
    ],
  },
  ...overrides,
});

export const createBaseValidConfig = (
  overrides: Record<string, unknown> = {}
): Record<string, unknown> => ({
  node: { roles: ['migrator'] },
  serverless: 'es',
  migrations: { algorithm: 'zdt' },
  elasticsearch: { hosts: ['http://127.0.0.1:9200'] },
  ...overrides,
});

export const createZdtIndexMappings = (
  mappingVersions: Record<string, string>,
  docVersions: Record<string, string> = mappingVersions,
  extraMeta: Record<string, unknown> = {}
): IndexMapping => ({
  ...getBaseMappings(),
  _meta: {
    migrationState: {
      convertingDocuments: false,
      ...extraMeta,
    },
    mappingVersions,
    docVersions,
  },
});

export const createZdtEsResponse = ({
  prefix,
  kibanaVersion = '9.4.0',
  indexName = `${prefix}_001`,
  mappingVersions,
  docVersions = mappingVersions,
  extraAliases = {},
  extraMeta = {},
}: {
  readonly prefix: string;
  readonly kibanaVersion?: string;
  readonly indexName?: string;
  readonly mappingVersions: Record<string, string>;
  readonly docVersions?: Record<string, string>;
  readonly extraAliases?: Record<string, Record<string, unknown>>;
  readonly extraMeta?: Record<string, unknown>;
}) => ({
  [indexName]: {
    aliases: {
      [prefix]: {},
      [`${prefix}_${kibanaVersion}`]: {},
      ...extraAliases,
    },
    mappings: createZdtIndexMappings(mappingVersions, docVersions, extraMeta),
  },
});
