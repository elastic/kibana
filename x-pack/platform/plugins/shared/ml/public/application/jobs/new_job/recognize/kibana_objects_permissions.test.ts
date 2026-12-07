/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Capabilities } from '@kbn/core/public';
import type { KibanaObject, KibanaObjects } from '@kbn/ml-common-types/modules';
import { getUnwritableKibanaObjectTypes } from './kibana_objects_permissions';

const createObject = (id: string, exists?: boolean): KibanaObject => ({
  id,
  title: id,
  config: { description: '', title: id, version: 1 },
  exists,
});

const kibanaObjects: KibanaObjects = {
  dashboard: [createObject('dashboard-1')],
  search: [createObject('search-1')],
  visualization: [createObject('visualization-1')],
};

const createCapabilities = (
  overrides: Partial<
    Record<
      'dashboard_v2' | 'discover_v2' | 'visualize_v2' | 'ml' | 'savedObjectsManagement',
      boolean
    >
  >
): Capabilities =>
  ({
    navLinks: {},
    management: {},
    catalogue: {},
    ml: { canManageKibanaSavedObjects: overrides.ml ?? false },
    savedObjectsManagement: { edit: overrides.savedObjectsManagement ?? false },
    dashboard_v2: { createNew: overrides.dashboard_v2 ?? false },
    discover_v2: { save: overrides.discover_v2 ?? false },
    visualize_v2: { save: overrides.visualize_v2 ?? false },
  }) as Capabilities;

describe('getUnwritableKibanaObjectTypes', () => {
  it('returns no types when the user can write all of them', () => {
    const capabilities = createCapabilities({
      dashboard_v2: true,
      discover_v2: true,
      visualize_v2: true,
    });
    expect(getUnwritableKibanaObjectTypes(kibanaObjects, capabilities)).toEqual([]);
  });

  it('returns each type the user cannot write', () => {
    const capabilities = createCapabilities({ visualize_v2: true });
    expect(getUnwritableKibanaObjectTypes(kibanaObjects, capabilities)).toEqual([
      'dashboard',
      'search',
    ]);
  });

  it('returns no types when the ML Kibana saved objects sub-feature is granted', () => {
    const capabilities = createCapabilities({ ml: true });
    expect(getUnwritableKibanaObjectTypes(kibanaObjects, capabilities)).toEqual([]);
  });

  it('returns no types when the user can edit in Saved Objects Management', () => {
    const capabilities = createCapabilities({ savedObjectsManagement: true });
    expect(getUnwritableKibanaObjectTypes(kibanaObjects, capabilities)).toEqual([]);
  });

  it('ignores types whose objects already exist', () => {
    const capabilities = createCapabilities({});
    const existing: KibanaObjects = {
      dashboard: [createObject('dashboard-1', true)],
      search: [createObject('search-1', false)],
    };
    expect(getUnwritableKibanaObjectTypes(existing, capabilities)).toEqual(['search']);
  });

  it('ignores types it has no write capability for', () => {
    const capabilities = createCapabilities({});
    const other: KibanaObjects = { 'index-pattern': [createObject('data-view-1')] };
    expect(getUnwritableKibanaObjectTypes(other, capabilities)).toEqual([]);
  });
});
