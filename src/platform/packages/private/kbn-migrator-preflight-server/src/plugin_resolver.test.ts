/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { resolveActivePluginsAndIndices } from './plugin_resolver';
import { createBaseValidConfig, createTestManifest } from './test_helpers';

describe('resolveActivePluginsAndIndices', () => {
  const manifest = createTestManifest();

  it('resolves all enabled plugins, core types, and active prefixes by default', () => {
    const result = resolveActivePluginsAndIndices({
      config: createBaseValidConfig(),
      manifest,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.activePlugins.has('spaces')).toBe(true);
    expect(result.activePlugins.has('synthetics')).toBe(true);
    expect(result.activePlugins.has('alerting')).toBe(true);
    expect(result.activePlugins.has('cases')).toBe(true);
    expect(result.activePlugins.has('developerToolbar')).toBe(false);
    expect(result.activePrefixes.map((p) => p.indexPrefix)).toEqual([
      '.kibana',
      '.kibana_alerting_cases',
    ]);
  });

  it('applies appliedEnablementAliases (xpack.uptime -> xpack.synthetics)', () => {
    const result = resolveActivePluginsAndIndices({
      config: createBaseValidConfig({ xpack: { uptime: { enabled: false } } }),
      manifest,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.activePlugins.has('synthetics')).toBe(false);
    const kibanaPrefix = result.activePrefixes.find((p) => p.indexPrefix === '.kibana');
    expect(kibanaPrefix?.types.map((t) => t.name)).toEqual(['config', 'space']);
  });

  it('fails closed on disallowed plugin enablement overrides', () => {
    expect(
      resolveActivePluginsAndIndices({
        config: createBaseValidConfig({ xpack: { spaces: { enabled: false } } }),
        manifest,
      })
    ).toMatchObject({ ok: false, reason: 'disallowed_plugin_enablement_override' });

    expect(
      resolveActivePluginsAndIndices({
        config: createBaseValidConfig({ xpack: { security: { enabled: false } } }),
        manifest,
      })
    ).toMatchObject({ ok: false, reason: 'disallowed_plugin_enablement_override' });

    expect(
      resolveActivePluginsAndIndices({
        config: createBaseValidConfig({ developer_toolbar: { enabled: true } }),
        manifest,
      })
    ).toMatchObject({ ok: false, reason: 'disallowed_plugin_enablement_override' });

    expect(
      resolveActivePluginsAndIndices({
        config: createBaseValidConfig({ xpack: { alerting: { enabled: 'yes' } } }),
        manifest,
      })
    ).toMatchObject({ ok: false, reason: 'disallowed_plugin_enablement_override' });
  });

  it('filters plugins by allowlistPluginGroups while preserving group "common"', () => {
    const result = resolveActivePluginsAndIndices({
      config: createBaseValidConfig(),
      manifest,
      allowlistPluginGroups: ['platform'],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.activePlugins.has('spaces')).toBe(true);
    expect(result.activePlugins.has('commonHelper')).toBe(true);
    expect(result.activePlugins.has('synthetics')).toBe(false);
  });

  it('fails closed when .enabled is configured for a plugin outside allowlistPluginGroups', () => {
    expect(
      resolveActivePluginsAndIndices({
        config: createBaseValidConfig({ xpack: { synthetics: { enabled: false } } }),
        manifest,
        allowlistPluginGroups: ['platform'],
      })
    ).toMatchObject({ ok: false, reason: 'non_allowlisted_plugin_enablement_override' });

    expect(
      resolveActivePluginsAndIndices({
        config: createBaseValidConfig({ xpack: { synthetics: { enabled: true } } }),
        manifest,
        allowlistPluginGroups: ['platform'],
      })
    ).toMatchObject({ ok: false, reason: 'non_allowlisted_plugin_enablement_override' });

    expect(
      resolveActivePluginsAndIndices({
        config: createBaseValidConfig({ xpack: { uptime: { enabled: false } } }),
        manifest,
        allowlistPluginGroups: ['platform'],
      })
    ).toMatchObject({ ok: false, reason: 'non_allowlisted_plugin_enablement_override' });
  });

  it('prunes transitive requiredPlugins dependents and drops prefixes with zero active types', () => {
    const result = resolveActivePluginsAndIndices({
      config: createBaseValidConfig({ xpack: { alerting: { enabled: false } } }),
      manifest,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.activePlugins.has('alerting')).toBe(false);
    expect(result.activePlugins.has('cases')).toBe(false);
    expect(result.activePrefixes.map((p) => p.indexPrefix)).toEqual(['.kibana']);
  });

  it('prunes multi-hop transitive chains to fixed point', () => {
    const multiHopManifest = createTestManifest({
      plugins: {
        base: {
          group: 'platform',
          configPath: 'xpack.base',
          defaultEnabled: false,
          allowedEnabledValues: [true, false],
          requiredPlugins: [],
        },
        mid: {
          group: 'platform',
          configPath: 'xpack.mid',
          defaultEnabled: true,
          allowedEnabledValues: [true, false],
          requiredPlugins: ['base'],
        },
        leaf: {
          group: 'platform',
          configPath: 'xpack.leaf',
          defaultEnabled: true,
          allowedEnabledValues: [true, false],
          requiredPlugins: ['mid'],
        },
      },
      indices: {
        '.kibana': [
          { name: 'config', latestModelVersion: 0, pluginId: 'core' },
          { name: 'leaf-obj', latestModelVersion: 1, pluginId: 'leaf' },
        ],
      },
    });

    const result = resolveActivePluginsAndIndices({
      config: createBaseValidConfig(),
      manifest: multiHopManifest,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.activePlugins.size).toBe(0);
    expect(result.activePrefixes[0].types.map((t) => t.name)).toEqual(['config']);
  });

  it('fails closed when an active resolved type is in manifest.wipTypes', () => {
    const wipManifest = createTestManifest({
      indices: {
        '.kibana': [
          { name: 'config', latestModelVersion: 0, pluginId: 'core' },
          { name: 'experimental-wip-type', latestModelVersion: 0, pluginId: 'spaces' },
        ],
      },
    });

    const result = resolveActivePluginsAndIndices({
      config: createBaseValidConfig(),
      manifest: wipManifest,
    });

    expect(result).toMatchObject({ ok: false, reason: 'active_wip_type' });
  });
});
