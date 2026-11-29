/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConfigPath, PackageInfo } from '@kbn/config';
import { schema } from '@kbn/config-schema';
import { PluginType } from '@kbn/core-base-common';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { PluginConfigDescriptor } from '@kbn/core-plugins-server';
import type { ModuleGroup } from '@kbn/projects-solutions-groups';
import { PluginWrapper } from './plugin';
import {
  inspectDiscoveredPluginsMetadata,
  probePluginEnabledSchema,
} from './plugin_metadata_inspector';

const nonDistDevPackageInfo: PackageInfo = {
  version: '9.0.0',
  branch: 'main',
  buildNum: 1,
  buildSha: '0000000000000000000000000000000000000000',
  buildShaShort: '000000000000',
  buildDate: new Date('2026-01-01T00:00:00.000Z'),
  dist: false,
  buildFlavor: 'traditional',
};

const logger = loggingSystemMock.create();

const createPlugin = ({
  id,
  configPath,
  group,
  requiredPlugins = [],
  type = PluginType.standard,
}: {
  id: string;
  configPath: ConfigPath;
  group?: ModuleGroup;
  requiredPlugins?: string[];
  type?: PluginType;
}): PluginWrapper =>
  new PluginWrapper({
    path: `/kibana/x-pack/plugins/${id}`,
    group,
    manifest: {
      id,
      version: '1.0.0',
      configPath,
      kibanaVersion: '9.0.0',
      type,
      requiredPlugins,
      requiredBundles: [],
      optionalPlugins: [],
      runtimePluginDependencies: [],
      server: true,
      ui: false,
      owner: { name: 'Core', githubTeam: 'kibana-core' },
    },
    opaqueId: Symbol(id),
    initializerContext: { logger } as any,
    initialization: Promise.withResolvers<void>(),
  });

describe('probePluginEnabledSchema', () => {
  it('returns defaultEnabled=true and empty allowedEnabledValues when descriptor or enabled key is missing', () => {
    expect(probePluginEnabledSchema(undefined, nonDistDevPackageInfo)).toEqual({
      defaultEnabled: true,
      allowedEnabledValues: [],
    });

    expect(
      probePluginEnabledSchema(
        {
          schema: schema.object({
            someOtherKey: schema.string({ defaultValue: 'abc' }),
          }),
        },
        nonDistDevPackageInfo
      )
    ).toEqual({
      defaultEnabled: true,
      allowedEnabledValues: [],
    });
  });

  it('probes spaces-style enabled schema in isolation without tripping required sibling keys', () => {
    const spacesDescriptor: PluginConfigDescriptor = {
      schema: schema.object({
        enabled: schema.conditional(
          schema.contextRef('dev'),
          true,
          schema.boolean({ defaultValue: true }),
          schema.boolean({
            defaultValue: true,
            validate: (value) =>
              value === false ? 'Spaces cannot be disabled in production' : undefined,
          }),
          { defaultValue: true }
        ),
        allowFeatureVisibility: schema.boolean(),
        allowSolutionVisibility: schema.boolean(),
      }),
    };

    expect(probePluginEnabledSchema(spacesDescriptor, nonDistDevPackageInfo)).toEqual({
      defaultEnabled: true,
      allowedEnabledValues: [true],
    });
  });

  it('probes developer_toolbar-style dev-conditional enabled schema as false-only in prod', () => {
    const devToolbarDescriptor: PluginConfigDescriptor = {
      schema: schema.object({
        enabled: schema.conditional(
          schema.contextRef('dev'),
          true,
          schema.boolean(),
          schema.literal(false),
          { defaultValue: schema.contextRef('dev') }
        ),
      }),
    };

    expect(probePluginEnabledSchema(devToolbarDescriptor, nonDistDevPackageInfo)).toEqual({
      defaultEnabled: false,
      allowedEnabledValues: [false],
    });
  });

  it('probes serverless-conditional enabled schema (page_render_screenshotting style) using serverless=true', () => {
    const screenshottingDescriptor: PluginConfigDescriptor = {
      schema: schema.object({
        enabled: schema.conditional(
          schema.contextRef('serverless'),
          true,
          schema.boolean({ defaultValue: false }),
          schema.literal(false),
          { defaultValue: false }
        ),
      }),
    };

    expect(probePluginEnabledSchema(screenshottingDescriptor, nonDistDevPackageInfo)).toEqual({
      defaultEnabled: false,
      allowedEnabledValues: [true, false],
    });
  });

  it('treats schema.maybe(schema.boolean()) as defaultEnabled=true with [true, false] allowed', () => {
    const maybeDescriptor: PluginConfigDescriptor = {
      schema: schema.object({
        enabled: schema.maybe(schema.boolean()),
      }),
    };

    expect(probePluginEnabledSchema(maybeDescriptor, nonDistDevPackageInfo)).toEqual({
      defaultEnabled: true,
      allowedEnabledValues: [true, false],
    });
  });

  it('forces dist=true in the validation context even when packageInfo.dist is false', () => {
    const distConditionalDescriptor: PluginConfigDescriptor = {
      schema: schema.object({
        enabled: schema.conditional(
          schema.contextRef('dist'),
          true,
          schema.literal(false),
          schema.boolean({ defaultValue: true }),
          { defaultValue: false }
        ),
      }),
    };

    expect(probePluginEnabledSchema(distConditionalDescriptor, nonDistDevPackageInfo)).toEqual({
      defaultEnabled: false,
      allowedEnabledValues: [false],
    });
  });

  it('supports schema.allOf (IntersectionType) and non-ObjectType root wrappers', () => {
    const allOfDescriptor: PluginConfigDescriptor = {
      schema: schema.allOf([
        schema.object({ enabled: schema.boolean({ defaultValue: false }) }),
        schema.object({ other: schema.string() }),
      ]),
    };

    expect(probePluginEnabledSchema(allOfDescriptor, nonDistDevPackageInfo)).toEqual({
      defaultEnabled: false,
      allowedEnabledValues: [true, false],
    });

    const maybeObjectDescriptor: PluginConfigDescriptor = {
      schema: schema.maybe(
        schema.object({
          enabled: schema.boolean({ defaultValue: false }),
        })
      ),
    };

    expect(probePluginEnabledSchema(maybeObjectDescriptor, nonDistDevPackageInfo)).toEqual({
      defaultEnabled: false,
      allowedEnabledValues: [true, false],
    });
  });
});

describe('inspectDiscoveredPluginsMetadata', () => {
  it('captures own, cross-plugin, namespace, and unused enablement deprecations while excluding sub-feature settings', () => {
    const alerting = createPlugin({
      id: 'alerting',
      configPath: ['xpack', 'alerting'],
      group: 'platform',
    });
    const maintenanceWindows = createPlugin({
      id: 'maintenanceWindows',
      configPath: ['xpack', 'maintenanceWindows'],
      group: 'platform',
    });
    const synthetics = createPlugin({
      id: 'synthetics',
      configPath: ['xpack', 'synthetics'],
      group: 'observability',
      requiredPlugins: ['alerting'],
    });
    const monitoring = createPlugin({
      id: 'monitoring',
      configPath: 'monitoring',
      group: 'platform',
    });
    const digitalExperience = createPlugin({
      id: 'digitalExperience',
      configPath: ['xpack', 'digitalExperience'],
      group: 'observability',
    });
    const security = createPlugin({
      id: 'security',
      configPath: ['xpack', 'security'],
      group: 'platform',
    });

    const details = { level: 'warning' as const };
    const descriptors = new Map<string, PluginConfigDescriptor>([
      [
        'alerting',
        {
          schema: schema.object({ enabled: schema.boolean({ defaultValue: true }) }),
          deprecations: ({ rename, renameFromRoot, deprecate }) => [
            rename('legacy.enabled', 'enabled', details),
            renameFromRoot(
              'xpack.alerting.maintenanceWindow.enabled',
              'xpack.maintenanceWindows.enabled',
              details
            ),
            deprecate('custom.setting', 'custom message', details),
          ],
        },
      ],
      [
        'synthetics',
        {
          schema: schema.object({ enabled: schema.boolean({ defaultValue: true }) }),
          deprecations: ({ renameFromRoot }) => [
            renameFromRoot('xpack.uptime', 'xpack.synthetics', details),
            // duplicate entry to verify deduplication
            renameFromRoot('xpack.uptime', 'xpack.synthetics', details),
          ],
        },
      ],
      [
        'monitoring',
        {
          schema: schema.object({ enabled: schema.boolean({ defaultValue: true }) }),
          deprecations: ({ renameFromRoot, unusedFromRoot }) => [
            renameFromRoot('xpack.monitoring', 'monitoring', details),
            renameFromRoot('xpack.monitoring.ccs.enabled', 'monitoring.ccs.enabled', details),
            unusedFromRoot('xpack.monitoring.legacy.enabled', details),
          ],
        },
      ],
      [
        'digitalExperience',
        {
          schema: schema.object({}),
          deprecations: ({ unused }) => [unused('enabled', details)],
        },
      ],
      [
        'security',
        {
          schema: schema.object({ enabled: schema.boolean({ defaultValue: true }) }),
          deprecations: ({ rename, unused }) => [
            rename('experimental.fipsMode.enabled', 'fipsMode.enabled', details),
            unused('audit.enabled', details),
          ],
        },
      ],
    ]);

    const result = inspectDiscoveredPluginsMetadata({
      discoveredPlugins: [
        synthetics,
        security,
        monitoring,
        maintenanceWindows,
        digitalExperience,
        alerting,
      ],
      pluginConfigDescriptors: descriptors,
      packageInfo: nonDistDevPackageInfo,
    });

    expect(result.plugins.map((plugin) => plugin.id)).toEqual([
      'alerting',
      'digitalExperience',
      'maintenanceWindows',
      'monitoring',
      'security',
      'synthetics',
    ]);

    expect(result.plugins.find((plugin) => plugin.id === 'synthetics')).toEqual({
      id: 'synthetics',
      group: 'observability',
      configPath: 'xpack.synthetics',
      requiredPlugins: ['alerting'],
      defaultEnabled: true,
      allowedEnabledValues: [true, false],
    });

    expect(result.enablementDeprecations).toEqual([
      {
        kind: 'rename',
        scope: 'enabled',
        from: 'xpack.alerting.legacy.enabled',
        to: 'xpack.alerting.enabled',
      },
      {
        kind: 'rename',
        scope: 'enabled',
        from: 'xpack.alerting.maintenanceWindow.enabled',
        to: 'xpack.maintenanceWindows.enabled',
      },
      {
        kind: 'rename',
        scope: 'namespace',
        from: 'xpack.monitoring',
        to: 'monitoring',
      },
      {
        kind: 'rename',
        scope: 'namespace',
        from: 'xpack.uptime',
        to: 'xpack.synthetics',
      },
      {
        kind: 'unused',
        scope: 'enabled',
        path: 'xpack.digitalExperience.enabled',
      },
    ]);
  });
});
