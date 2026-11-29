/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DiscoveredPluginsMetadata } from '@kbn/core-plugins-server-internal';
import type { SavedObjectsType } from '@kbn/core-saved-objects-server';
import { getBaseMappings } from '@kbn/core-saved-objects-utils-server';
import {
  APPLIED_ENABLEMENT_ALIASES,
  CONDITIONAL_REGISTRATION_PREDICATES,
  CUSTOM_ENABLEMENT_DEPRECATIONS,
  MIGRATOR_MANIFEST_SCHEMA_VERSION,
  buildMigratorManifest,
  serializeMigratorManifest,
  type BuildMigratorManifestInput,
} from './migrator_manifest';
import { parseGenerateMigratorManifestCliArgs } from './generate_migrator_manifest';

const createSavedObjectType = (
  name: string,
  overrides: Partial<SavedObjectsType> = {}
): SavedObjectsType => ({
  name,
  hidden: false,
  namespaceType: 'single',
  mappings: { properties: {} },
  ...overrides,
});

const createBaseInput = (): BuildMigratorManifestInput => {
  const discoveredPluginsMetadata: DiscoveredPluginsMetadata = {
    plugins: [
      {
        id: 'synthetics',
        group: 'observability',
        configPath: 'xpack.synthetics',
        requiredPlugins: ['spaces', 'alerting'],
        defaultEnabled: true,
        allowedEnabledValues: [true, false],
      },
      {
        id: 'spaces',
        group: 'platform',
        configPath: 'xpack.spaces',
        requiredPlugins: ['licensing'],
        defaultEnabled: true,
        allowedEnabledValues: [true],
      },
      {
        id: 'licensing',
        group: 'platform',
        configPath: 'xpack.licensing',
        requiredPlugins: [],
        defaultEnabled: true,
        allowedEnabledValues: [],
      },
      {
        id: 'alerting',
        group: 'platform',
        configPath: 'xpack.alerting',
        requiredPlugins: ['spaces', 'taskManager'],
        defaultEnabled: true,
        allowedEnabledValues: [true, false],
      },
      {
        id: 'taskManager',
        group: 'platform',
        configPath: 'xpack.task_manager',
        requiredPlugins: [],
        defaultEnabled: true,
        allowedEnabledValues: [true, false],
      },
      {
        id: 'developerToolbar',
        group: 'platform',
        configPath: 'developer_toolbar',
        requiredPlugins: [],
        defaultEnabled: false,
        allowedEnabledValues: [false],
      },
    ],
    enablementDeprecations: [
      {
        kind: 'rename',
        scope: 'namespace',
        from: 'xpack.uptime',
        to: 'xpack.synthetics',
      },
      {
        kind: 'rename',
        scope: 'enabled',
        from: 'xpack.case.enabled',
        to: 'xpack.cases.enabled',
      },
      {
        kind: 'rename',
        scope: 'namespace',
        from: 'xpack.monitoring',
        to: 'monitoring',
      },
      {
        kind: 'unused',
        scope: 'enabled',
        path: 'xpack.digitalExperience.enabled',
      },
    ],
  };

  const savedObjectTypes: SavedObjectsType[] = [
    createSavedObjectType('alert', {
      indexPattern: '.kibana_alerting_cases',
      modelVersions: {
        1: { changes: [] },
        3: { changes: [] },
        2: { changes: [] },
      },
    }),
    createSavedObjectType('synthetics-private-location', {
      modelVersions: () => ({
        1: { changes: [] },
        4: { changes: [] },
      }),
    }),
    createSavedObjectType('config'),
    createSavedObjectType('space', {
      modelVersions: {
        1: { changes: [] },
      },
    }),
    createSavedObjectType('task', {
      indexPattern: '.kibana_task_manager',
    }),
  ];

  const owners: Record<string, string> = {
    alert: 'alerting',
    'synthetics-private-location': 'synthetics',
    config: 'core',
    space: 'spaces',
    task: 'taskManager',
  };

  return {
    kibanaVersion: '9.7.0-SNAPSHOT',
    commitSha: 'abcdef1234567890abcdef1234567890abcdef12',
    removedTypes: ['server', 'csp_rule', 'server'],
    wipTypes: ['beta-type', 'alpha-type'],
    discoveredPluginsMetadata,
    savedObjectTypes,
    getTypeOwner: (typeName) => owners[typeName],
  };
};

describe('buildMigratorManifest', () => {
  it('builds a complete manifest with stripped version, base mappings, predicates, aliases, plugins, and indices', () => {
    const manifest = buildMigratorManifest(createBaseInput());

    expect(manifest.schemaVersion).toBe(MIGRATOR_MANIFEST_SCHEMA_VERSION);
    expect(manifest.kibanaVersion).toBe('9.7.0');
    expect(manifest.commitSha).toBe('abcdef1234567890abcdef1234567890abcdef12');
    expect(manifest.baseRootMappings).toEqual(getBaseMappings());
    expect(manifest.removedTypes).toEqual(['csp_rule', 'server']);
    expect(manifest.wipTypes).toEqual(['alpha-type', 'beta-type']);
    expect(manifest.conditionalPredicates).toEqual(CONDITIONAL_REGISTRATION_PREDICATES);
    expect(manifest.appliedEnablementAliases).toEqual(APPLIED_ENABLEMENT_ALIASES);

    expect(manifest.deprecatedEnablementAliases).toEqual([
      { kind: 'custom', path: 'xpack.cloud.full_story.enabled', match: 'defined' },
      { kind: 'custom', path: 'telemetry.enabled', match: 'falseOrStringFalse' },
      {
        kind: 'rename',
        scope: 'enabled',
        from: 'xpack.case.enabled',
        to: 'xpack.cases.enabled',
      },
      {
        kind: 'rename',
        scope: 'namespace',
        from: 'xpack.monitoring',
        to: 'monitoring',
      },
      {
        kind: 'unused',
        scope: 'enabled',
        path: 'xpack.digitalExperience.enabled',
      },
    ]);
    expect(manifest.deprecatedEnablementAliases).not.toContainEqual({
      kind: 'rename',
      scope: 'namespace',
      from: 'xpack.uptime',
      to: 'xpack.synthetics',
    });

    expect(Object.keys(manifest.plugins)).toEqual([
      'alerting',
      'developerToolbar',
      'licensing',
      'spaces',
      'synthetics',
      'taskManager',
    ]);
    expect(manifest.plugins.licensing).toEqual({
      group: 'platform',
      configPath: 'xpack.licensing',
      defaultEnabled: true,
      allowedEnabledValues: [],
      requiredPlugins: [],
    });
    expect(manifest.plugins.spaces).toEqual({
      group: 'platform',
      configPath: 'xpack.spaces',
      defaultEnabled: true,
      allowedEnabledValues: [true],
      requiredPlugins: ['licensing'],
    });
    expect(manifest.plugins.developerToolbar).toEqual({
      group: 'platform',
      configPath: 'developer_toolbar',
      defaultEnabled: false,
      allowedEnabledValues: [false],
      requiredPlugins: [],
    });
    expect(manifest.plugins.synthetics.requiredPlugins).toEqual(['alerting', 'spaces']);

    expect(Object.keys(manifest.indices)).toEqual([
      '.kibana',
      '.kibana_alerting_cases',
      '.kibana_task_manager',
    ]);
    expect(manifest.indices['.kibana']).toEqual([
      { name: 'config', latestModelVersion: 0, pluginId: 'core' },
      { name: 'space', latestModelVersion: 1, pluginId: 'spaces' },
      { name: 'synthetics-private-location', latestModelVersion: 4, pluginId: 'synthetics' },
    ]);
    expect(manifest.indices['.kibana_alerting_cases']).toEqual([
      { name: 'alert', latestModelVersion: 3, pluginId: 'alerting' },
    ]);
    expect(manifest.indices['.kibana_task_manager']).toEqual([
      { name: 'task', latestModelVersion: 0, pluginId: 'taskManager' },
    ]);
  });

  it('produces byte-identical minified JSON regardless of input ordering', () => {
    const firstInput = createBaseInput();
    const reversedInput: BuildMigratorManifestInput = {
      ...firstInput,
      removedTypes: [...firstInput.removedTypes].reverse(),
      wipTypes: [...firstInput.wipTypes].reverse(),
      savedObjectTypes: [...firstInput.savedObjectTypes].reverse(),
      discoveredPluginsMetadata: {
        plugins: [...firstInput.discoveredPluginsMetadata.plugins].reverse().map((plugin) => ({
          ...plugin,
          requiredPlugins: [...plugin.requiredPlugins].reverse(),
        })),
        enablementDeprecations: [
          ...firstInput.discoveredPluginsMetadata.enablementDeprecations,
        ].reverse(),
      },
    };

    const firstJson = serializeMigratorManifest(buildMigratorManifest(firstInput));
    const secondJson = serializeMigratorManifest(buildMigratorManifest(reversedInput));

    expect(firstJson).toBe(secondJson);
    expect(firstJson).not.toContain('\n');
  });

  it('includes both custom non-factory enablement deprecation guards even when factory list is empty', () => {
    const input = createBaseInput();
    const manifest = buildMigratorManifest({
      ...input,
      discoveredPluginsMetadata: {
        ...input.discoveredPluginsMetadata,
        enablementDeprecations: [],
      },
    });

    expect(manifest.deprecatedEnablementAliases).toEqual(CUSTOM_ENABLEMENT_DEPRECATIONS);
  });

  it('allows non-SO plugins without a group while rejecting SO-owning plugins without a group', () => {
    const input = createBaseInput();
    const manifestWithGrouplessNonSoPlugin = buildMigratorManifest({
      ...input,
      discoveredPluginsMetadata: {
        ...input.discoveredPluginsMetadata,
        plugins: [
          ...input.discoveredPluginsMetadata.plugins,
          {
            id: 'unownedGroupNonSoPlugin',
            configPath: 'xpack.nonSo',
            requiredPlugins: [],
            defaultEnabled: true,
            allowedEnabledValues: [true, false],
          },
        ],
      },
    });
    expect(manifestWithGrouplessNonSoPlugin.plugins.unownedGroupNonSoPlugin).toEqual({
      configPath: 'xpack.nonSo',
      defaultEnabled: true,
      allowedEnabledValues: [true, false],
      requiredPlugins: [],
    });

    expect(() =>
      buildMigratorManifest({
        ...input,
        discoveredPluginsMetadata: {
          ...input.discoveredPluginsMetadata,
          plugins: input.discoveredPluginsMetadata.plugins.map((plugin) =>
            plugin.id === 'spaces' ? { ...plugin, group: undefined } : plugin
          ),
        },
      })
    ).toThrow('Plugin "spaces" owns saved object type "space" but has no package group');
  });

  it('fails loudly when any saved object type has no owner or an unknown plugin owner', () => {
    const input = createBaseInput();

    expect(() =>
      buildMigratorManifest({
        ...input,
        getTypeOwner: (typeName) =>
          typeName === 'space' ? undefined : input.getTypeOwner(typeName),
      })
    ).toThrow('Saved object type "space" has no owning plugin recorded');

    expect(() =>
      buildMigratorManifest({
        ...input,
        getTypeOwner: (typeName) =>
          typeName === 'space' ? 'missingPlugin' : input.getTypeOwner(typeName),
      })
    ).toThrow(
      'Saved object type "space" is owned by unknown plugin "missingPlugin" not present in discovered plugins'
    );
  });

  it('fails loudly when commitSha is blank', () => {
    const input = createBaseInput();
    expect(() => buildMigratorManifest({ ...input, commitSha: '   ' })).toThrow(
      'commitSha must be a non-empty string'
    );
  });
});

describe('parseGenerateMigratorManifestCliArgs', () => {
  it('parses --output and optional --commit-sha flags', () => {
    expect(parseGenerateMigratorManifestCliArgs(['--output', '/tmp/manifest.json'])).toEqual({
      outputPath: '/tmp/manifest.json',
    });

    expect(
      parseGenerateMigratorManifestCliArgs([
        '--output=/tmp/manifest.json',
        '--commit-sha',
        'deadbeef',
      ])
    ).toEqual({
      outputPath: '/tmp/manifest.json',
      commitSha: 'deadbeef',
    });
  });

  it('rejects missing --output or unknown flags', () => {
    expect(() => parseGenerateMigratorManifestCliArgs([])).toThrow(
      'Missing required option: --output <path>'
    );
    expect(() =>
      parseGenerateMigratorManifestCliArgs(['--output', '/tmp/manifest.json', '--bogus'])
    ).toThrow();
  });
});
