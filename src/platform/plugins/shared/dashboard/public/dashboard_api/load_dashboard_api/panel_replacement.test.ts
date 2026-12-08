/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject, firstValueFrom, Subject } from 'rxjs';
import type { DashboardState } from '@kbn/as-code-dashboard-schema';
import { httpServiceMock } from '@kbn/core/public/mocks';
import type {
  DefaultEmbeddableApi,
  EmbeddablePublicDefinition,
} from '@kbn/embeddable-plugin/public';
import {
  getLegacyReferencePanelToSave,
  toLegacyReferenceState,
} from '@kbn/visualizations-plugin/common/utils';
import { getReplacementPanel as getLegacyVisReplacementPanel } from '@kbn/visualizations-plugin/public/embeddable/get_replacement_panel';
import { registerLegacyPanelReplacementGate } from '@kbn/visualizations-plugin/public/legacy_panel_replacement_gates';
import { setHttp } from '@kbn/visualizations-plugin/public/services';
import { DEFAULT_DASHBOARD_STATE } from '../../../common/default_dashboard_state';
import { dashboardClient } from '../../dashboard_client';
import { coreServices, embeddableService } from '../../services/kibana_services';
import { saveDashboard } from '../save_modal/save_dashboard';
import { loadDashboardApi } from './load_dashboard_api';

jest.mock('../telemetry/dashboard_load_telemetry', () => ({
  startTrackingDashboardLoadTelemetry: jest.fn(() => ({ unsubscribe: jest.fn() })),
}));

jest.mock('@kbn/content-management-content-insights-public', () => ({
  ContentInsightsClient: class {
    track() {}
  },
}));

jest.mock('../../dashboard_client', () => ({
  dashboardClient: { get: jest.fn() },
}));

jest.mock('../save_modal/save_dashboard', () => ({
  saveDashboard: jest.fn(),
}));

/**
 * The real `legacy_vis` member, and the shared legacy-reference member of a replacing panel type: a
 * by-reference `legacy_vis` panel of a legacy Vega visualization is replaced, through the
 * replacement route, by a legacy-referencing `vega` panel, which is stored as the `legacy_vis` panel.
 */
const definitions: Record<string, EmbeddablePublicDefinition> = {
  legacy_vis: {
    type: 'legacy_vis',
    buildEmbeddable: jest.fn(),
    getReplacementPanel: getLegacyVisReplacementPanel,
  },
  vega: {
    type: 'vega',
    buildEmbeddable: jest.fn(),
    // The embeddable registry erases each definition's state type, as this map does.
    getPanelToSave: getLegacyReferencePanelToSave,
  },
};
registerLegacyPanelReplacementGate(() => true);

/** The replacement route, which replaces the legacy Vega visualization and keeps any other. */
const http = httpServiceMock.createStartContract();
const replacementRoute = jest.mocked(http.post);
const replaceLegacyVega = async (_path: string, { body }: { body: string }) => {
  const { savedObjectId, ...panelConfig } = JSON.parse(body);
  return savedObjectId === 'legacy-vega'
    ? {
        replacementPanel: {
          type: 'vega',
          config: toLegacyReferenceState(savedObjectId, panelConfig),
        },
      }
    : {};
};

const grid = { x: 0, y: 0, w: 12, h: 8 };
const drilldowns = [{ label: 'Go to discover', trigger: 'on_apply_filter', type: 'discover' }];
// Carried through the replacement unchanged, so saving stores it again.
const uiState = { vis: { legendOpen: false } };
const legacyPanel = {
  type: 'legacy_vis',
  id: 'legacyPanel',
  grid,
  config: { savedObjectId: 'legacy-vega', title: 'Panel title', drilldowns, uiState },
};
const replacedPanel = {
  type: 'vega',
  id: 'legacyPanel',
  grid,
  config: {
    legacy_ref_id: 'legacy-vega',
    title: 'Panel title',
    drilldowns,
    legacy_ui_state: uiState,
  },
};
const keptPanel = {
  type: 'legacy_vis',
  id: 'keptPanel',
  grid,
  config: { savedObjectId: 'legacy-markdown', title: 'Markdown' },
};
const section = { id: 'section', title: 'Section', collapsed: false, grid: { y: 8 } };

const savedDashboard = {
  ...DEFAULT_DASHBOARD_STATE,
  title: 'Legacy panels',
  panels: [
    keptPanel,
    legacyPanel,
    { ...section, panels: [{ ...legacyPanel, id: 'legacyInSection' }] },
  ],
} as DashboardState;

const replacedPanels = [
  keptPanel,
  replacedPanel,
  { ...section, panels: [{ ...replacedPanel, id: 'legacyInSection' }] },
];

const loadDashboard = async () => {
  const result = await loadDashboardApi({
    getCreationOptions: async () => ({ useSessionStorageIntegration: false }),
    savedObjectId: 'dashboard-id',
  });
  if (!result) throw new Error('Dashboard did not load');
  return result;
};

type LoadedDashboard = NonNullable<Awaited<ReturnType<typeof loadDashboardApi>>>;

/** The panels the dashboard has loaded, as they are before saving. */
const getLoadedPanels = ({ internalApi }: LoadedDashboard) => internalApi.serializeLayout().panels;

const getSavedPanels = () => {
  const [[{ dashboardState }]] = jest.mocked(saveDashboard).mock.calls;
  return dashboardState.panels;
};

describe('loading and saving a dashboard with replaced panels', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    window.performance.getEntriesByName = jest.fn().mockReturnValue([]);
    jest.mocked(dashboardClient.get).mockResolvedValue({
      id: 'dashboard-id',
      data: savedDashboard,
      meta: { outcome: 'exactMatch', managed: false },
    } as unknown as Awaited<ReturnType<typeof dashboardClient.get>>);
    jest.mocked(saveDashboard).mockResolvedValue({ id: 'dashboard-id' });
    // Definitions load lazily, after a task, as their modules do.
    jest.spyOn(embeddableService, 'getEmbeddableDefinition').mockImplementation(async (type) => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      return definitions[type];
    });
    replacementRoute.mockReset().mockImplementation(replaceLegacyVega as typeof http.post);
    setHttp(http);
  });

  test('loads a replaced panel with its panel settings, and no unsaved changes', async () => {
    const dashboard = await loadDashboard();
    const { api, internalApi, cleanup } = dashboard;

    expect(getLoadedPanels(dashboard)).toEqual(replacedPanels);
    expect(api.getLastSavedStateForChild('legacyPanel')).toEqual(replacedPanel.config);
    expect(await firstValueFrom(internalApi.unsavedChanges$)).toEqual({});
    cleanup();
  });

  test('saves a replaced panel as it was stored, right after loading', async () => {
    const { api, cleanup } = await loadDashboard();

    await api.runQuickSave();

    expect(getSavedPanels()).toEqual(savedDashboard.panels);
    cleanup();
  });

  test('reports the stored panel types when saving', async () => {
    const { api, cleanup } = await loadDashboard();

    await api.runQuickSave();

    expect(coreServices.analytics.reportEvent).toHaveBeenCalledWith(
      'dashboard_saved',
      expect.objectContaining({ panel_types: ['legacy_vis', 'legacy_vis', 'legacy_vis'] })
    );
    cleanup();
  });

  test('saves the current panel settings of a replaced panel', async () => {
    const dashboard = await loadDashboard();
    const { api, cleanup } = dashboard;
    const newDrilldowns = [{ ...drilldowns[0], label: 'Go to Discover now' }];
    const currentConfig = {
      ...replacedPanel.config,
      title: 'New title',
      drilldowns: newDrilldowns,
    };
    api.registerChildApi({
      type: 'vega',
      uuid: 'legacyPanel',
      serializeState: () => currentConfig,
      latestState$: new BehaviorSubject(currentConfig),
      anyStateChange$: new Subject<void>(),
      applySerializedState: jest.fn(),
    } as unknown as DefaultEmbeddableApi);
    // The layout picks up the registered child after a task.
    await new Promise((resolve) => setTimeout(resolve, 0));

    await api.runQuickSave();

    expect(getSavedPanels()).toContainEqual({
      ...legacyPanel,
      config: { ...legacyPanel.config, title: 'New title', drilldowns: newDrilldowns },
    });
    // The replaced panel stays loaded, and it is now the last saved state.
    expect(getLoadedPanels(dashboard)).toContainEqual({ ...replacedPanel, config: currentConfig });
    expect(api.getLastSavedStateForChild('legacyPanel')).toEqual(currentConfig);
    cleanup();
  });

  test('keeps a panel whose replacement is declined or fails', async () => {
    replacementRoute
      .mockImplementationOnce(replaceLegacyVega as typeof http.post)
      .mockRejectedValueOnce(new Error('Not found'));
    const dashboard = await loadDashboard();

    // The route keeps the markdown panel, and the request for the first Vega panel fails.
    expect(getLoadedPanels(dashboard)).toEqual([
      keptPanel,
      legacyPanel,
      { ...section, panels: [{ ...replacedPanel, id: 'legacyInSection' }] },
    ]);
    dashboard.cleanup();
  });

  test('serializes a replaced panel as it was stored', async () => {
    const { api, cleanup } = await loadDashboard();

    expect(api.getSerializedState().attributes.panels).toEqual(savedDashboard.panels);
    cleanup();
  });
});
