/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { z } from '@kbn/zod';
import type { DashboardPanel, DashboardSection } from '@kbn/as-code-dashboard-schema';
import * as kibanaServices from '../../kibana_services';
import { getDashboardStateSchema } from '../dashboard_state_schemas';
import { transformDashboardOut } from '../transforms';
import { read } from './read';

const grid = { x: 0, y: 0, w: 24, h: 15 };

const storedPanel = (panelIndex: string, type: string, sectionId?: string) => ({
  type,
  panelIndex,
  gridData: { ...grid, i: panelIndex, ...(sectionId && { sectionId }) },
  embeddableConfig: { ref: `so-${panelIndex}` },
});

const loadReplacementPanel = jest.fn(async ({ ref }: { ref: string }) =>
  ref === 'so-kept' ? undefined : { type: 'target', config: { loaded: ref } }
);
const registry: Record<string, object> = {
  source: { loadReplacementPanel },
  failing: {
    loadReplacementPanel: async () => {
      throw new Error('Unable to load the panel');
    },
  },
  // Rejects every replacement config, to show that replacements aren't validated on read.
  target: { schema: z.object({ other: z.string() }).strict() },
};

const logger = loggingSystemMock.createLogger();
const savedObjectsClient = savedObjectsClientMock.create();

const resolveDashboard = (panels: object[], sections: object[] = []) =>
  savedObjectsClient.resolve.mockResolvedValue({
    saved_object: {
      id: 'dashboard-1',
      type: 'dashboard',
      attributes: { title: 'Dashboard', panelsJSON: JSON.stringify(panels), sections },
      references: [],
    },
    outcome: 'exactMatch',
  });

const readPanels = async (isDashboardAppRequest: boolean) =>
  (
    await read(
      savedObjectsClient,
      getDashboardStateSchema(false, true),
      'dashboard-1',
      undefined,
      isDashboardAppRequest
    )
  ).body.data.panels;

describe('read', () => {
  beforeAll(() => {
    Object.assign(kibanaServices, {
      logger,
      embeddableService: {
        getTransforms: (type: string) => registry[type],
        getAllEmbeddableSchemas: () => ({}),
      },
    });
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('Dashboard app read', () => {
    it('replaces a panel with the panel its type returns, keeping its id and grid', async () => {
      resolveDashboard([storedPanel('replaced', 'source')]);

      expect(await readPanels(true)).toEqual([
        { id: 'replaced', type: 'target', grid, config: { loaded: 'so-replaced' } },
      ]);
      expect(loadReplacementPanel).toHaveBeenCalledWith(
        { ref: 'so-replaced' },
        { savedObjectsClient }
      );
    });

    it('keeps a panel when its type returns nothing', async () => {
      resolveDashboard([storedPanel('kept', 'source')]);

      expect(await readPanels(true)).toEqual([
        { id: 'kept', type: 'source', grid, config: { ref: 'so-kept' } },
      ]);
    });

    it('keeps only the panel whose replacement throws, and logs a warning', async () => {
      resolveDashboard([storedPanel('failed', 'failing'), storedPanel('replaced', 'source')]);

      expect(await readPanels(true)).toEqual([
        { id: 'failed', type: 'failing', grid, config: { ref: 'so-failed' } },
        { id: 'replaced', type: 'target', grid, config: { loaded: 'so-replaced' } },
      ]);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('Unable to load the panel'));
    });

    it('replaces panels in sections', async () => {
      resolveDashboard(
        [storedPanel('replaced', 'source', 'section-1')],
        [{ title: 'Section', collapsed: false, gridData: { y: 0, i: 'section-1' } }]
      );

      const [section] = (await readPanels(true)) as DashboardSection[];

      expect(section.panels).toEqual([
        { id: 'replaced', type: 'target', grid, config: { loaded: 'so-replaced' } },
      ]);
    });
  });

  it('does not replace panels in the public read', async () => {
    resolveDashboard([storedPanel('replaced', 'source')]);

    await readPanels(false);

    expect(loadReplacementPanel).not.toHaveBeenCalled();
  });

  it('does not replace panels when other callers transform a dashboard', () => {
    const { dashboardState } = transformDashboardOut(
      { title: 'Dashboard', panelsJSON: JSON.stringify([storedPanel('replaced', 'source')]) },
      [],
      true,
      getDashboardStateSchema(false, true),
      true
    );

    expect((dashboardState.panels as DashboardPanel[])[0].type).toBe('source');
    expect(loadReplacementPanel).not.toHaveBeenCalled();
  });
});
