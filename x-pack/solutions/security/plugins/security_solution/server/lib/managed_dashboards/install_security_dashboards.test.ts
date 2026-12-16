/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ISavedObjectsImporter, SavedObject } from '@kbn/core/server';
import { loggerMock } from '@kbn/logging-mocks';
import { ProductFeatureSecurityKey } from '@kbn/security-solution-features/keys';

import { SECURITY_MANAGED_DASHBOARDS } from './assets';
import { installSecurityDashboards } from './install_security_dashboards';

interface EsqlLayer {
  query: { esql: string };
}

interface DashboardAttributes {
  title: string;
  panelsJSON: string;
  pinned_panels?: { panels: Record<string, { config: { dataViewRefName?: string } }> };
}

const install = async (isProductFeatureEnabled = () => true) => {
  const imported: SavedObject[] = [];
  const importer = {
    import: jest.fn(async ({ readStream }) => {
      for await (const object of readStream) {
        imported.push(object as SavedObject);
      }
      return { success: true, successCount: imported.length, warnings: [] };
    }),
  } as unknown as ISavedObjectsImporter;

  const dashboardIds = await installSecurityDashboards({
    savedObjectsImporter: importer,
    logger: loggerMock.create(),
    spaceId: 'my-space',
    alertsIndex: '.alerts-security.alerts-my-space',
    eventsIndexPatterns: ['logs-*', 'auditbeat-*', '-*elastic-cloud-logs-*'],
    threatIndexPatterns: ['logs-ti_*'],
    isProductFeatureEnabled,
  });

  return { dashboardIds, imported, importer };
};

describe('installSecurityDashboards', () => {
  it('installs the Detection & Response and Overview dashboards with space-specific ids', async () => {
    const { dashboardIds, imported } = await install();

    expect(dashboardIds).toEqual([
      'security-detection-response-my-space',
      'security-overview-my-space',
    ]);
    expect(
      imported
        .filter(({ type }) => type === 'dashboard')
        .map(({ id, attributes }) => [id, (attributes as DashboardAttributes).title])
    ).toEqual([
      ['security-detection-response-my-space', '[Elastic Security] Detection & Response'],
      ['security-overview-my-space', '[Elastic Security] Overview'],
    ]);
  });

  it('resolves every placeholder and queries the space indices', async () => {
    const { imported } = await install();
    const serialized = JSON.stringify(imported);

    expect(serialized).not.toMatch(/<(spaceId|alertsIndex|eventsIndexPattern|threatIndexPattern)>/);
    expect(serialized).toContain('FROM .alerts-security.alerts-my-space');
    expect(serialized).toContain('FROM auditbeat-*,logs-*,-*elastic-cloud-logs-*');
    expect(serialized).toContain('FROM logs-ti_*');
  });

  it('nullifies unmapped fields only on panels over the configurable index patterns', async () => {
    const { imported } = await install();
    const queries = imported
      .filter(({ type }) => type === 'dashboard')
      .flatMap(({ attributes }) =>
        JSON.parse((attributes as DashboardAttributes).panelsJSON).map(
          (panel: {
            embeddableConfig: {
              attributes?: {
                state: { datasourceStates: { textBased: { layers: Record<string, EsqlLayer> } } };
              };
            };
          }) =>
            Object.values(
              panel.embeddableConfig.attributes?.state.datasourceStates.textBased.layers ?? {}
            )[0]?.query.esql
        )
      )
      .filter((query): query is string => query !== undefined);

    queries.forEach((query) => {
      expect(query.startsWith('SET unmapped_fields="nullify";')).toBe(
        !query.includes('.alerts-security.alerts-my-space')
      );
    });
  });

  it('builds dashboards with valid panels, tags and managed flags', async () => {
    const { imported } = await install();

    imported
      .filter(({ type }) => type === 'dashboard')
      .forEach(({ managed, references, attributes }) => {
        const { panelsJSON } = attributes as DashboardAttributes;
        const panels: Array<{ panelIndex: string }> = JSON.parse(panelsJSON);

        expect(managed).toBe(true);
        expect(panels.length).toBeGreaterThan(0);
        expect(new Set(panels.map(({ panelIndex }) => panelIndex)).size).toBe(panels.length);
        expect(references).toEqual(
          expect.arrayContaining([
            { type: 'tag', id: 'fleet-managed-my-space', name: 'tag-ref-fleet-managed' },
            { type: 'tag', id: 'security-solution-my-space', name: 'tag-ref-security-solution' },
          ])
        );
      });
  });

  it('references the default data view from the building-block control', async () => {
    const { imported } = await install();
    const detectionResponse = imported.find(
      ({ id }) => id === 'security-detection-response-my-space'
    );
    const { pinned_panels: pinnedPanels } = detectionResponse?.attributes as DashboardAttributes;
    const refName = Object.values(pinnedPanels?.panels ?? {})[0]?.config.dataViewRefName;

    expect(detectionResponse?.references).toContainEqual({
      name: refName,
      type: 'index-pattern',
      id: 'security-solution-my-space',
    });
  });

  it('skips dashboards whose product feature is disabled', async () => {
    const { dashboardIds, importer } = await install(() => false);

    expect(dashboardIds).toEqual([]);
    expect(importer.import).not.toHaveBeenCalled();
  });

  it('gates every dashboard on the detections product feature', () => {
    expect(SECURITY_MANAGED_DASHBOARDS.map(({ productFeatureKey }) => productFeatureKey)).toEqual([
      ProductFeatureSecurityKey.detections,
      ProductFeatureSecurityKey.detections,
    ]);
  });
});
