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
import type {
  DefaultEmbeddableApi,
  EmbeddablePublicDefinition,
} from '@kbn/embeddable-plugin/public';
import { DEFAULT_DASHBOARD_STATE } from '../../../common/default_dashboard_state';
import { dashboardClient } from '../../dashboard_client';
import { embeddableService } from '../../services/kibana_services';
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
 * Fake panel types: a `legacy` panel is replaced by a `modern` panel when its replacement route
 * says so, and a `modern` panel that references a legacy item is stored as the `legacy` panel.
 */
const replacementRoute = jest.fn();
const definitions: Record<string, EmbeddablePublicDefinition> = {
  legacy: {
    type: 'legacy',
    buildEmbeddable: jest.fn(),
    getReplacementPanel: (config) => replacementRoute(config),
  },
  modern: {
    type: 'modern',
    buildEmbeddable: jest.fn(),
    getPanelToSave: (config) => {
      if (!('legacy_id' in config)) return;
      const { legacy_id: legacyId, ...panelSettings } = config;
      return { type: 'legacy', config: { ...panelSettings, item_id: legacyId } };
    },
  },
};

const grid = { x: 0, y: 0, w: 12, h: 8 };
const drilldowns = [{ label: 'Go to discover', trigger: 'on_apply_filter' }];
const legacyPanel = {
  type: 'legacy',
  id: 'legacyPanel',
  grid,
  config: { item_id: 'legacy-item', title: 'Panel title', drilldowns },
};
const replacedPanel = {
  type: 'modern',
  id: 'legacyPanel',
  grid,
  config: { legacy_id: 'legacy-item', title: 'Panel title', drilldowns },
};
const otherPanel = { type: 'other', id: 'otherPanel', grid, config: { title: 'Other' } };
const section = { id: 'section', title: 'Section', collapsed: false, grid: { y: 8 } };

const savedDashboard = {
  ...DEFAULT_DASHBOARD_STATE,
  title: 'Legacy panels',
  panels: [
    otherPanel,
    legacyPanel,
    { ...section, panels: [{ ...legacyPanel, id: 'legacyInSection' }] },
  ],
} as DashboardState;

const replacedPanels = [
  otherPanel,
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
    jest
      .spyOn(embeddableService, 'getEmbeddableDefinition')
      .mockImplementation(async (type) => definitions[type]);
    replacementRoute.mockImplementation(async ({ item_id: legacyId, ...panelSettings }) => ({
      type: 'modern',
      config: { ...panelSettings, legacy_id: legacyId },
    }));
  });

  test('loads a replaced panel with its panel settings, and no unsaved changes', async () => {
    const dashboard = await loadDashboard();
    const { api, internalApi, cleanup } = dashboard;

    expect(getLoadedPanels(dashboard)).toEqual(replacedPanels);
    expect(api.getLastSavedStateForChild('legacyPanel')).toEqual(replacedPanel.config);
    expect(await firstValueFrom(internalApi.unsavedChanges$)).toEqual({});
    cleanup();
  });

  test('saves a replaced panel as it was stored', async () => {
    const { api, cleanup } = await loadDashboard();

    await api.runQuickSave();

    expect(getSavedPanels()).toEqual(savedDashboard.panels);
    cleanup();
  });

  test('saves the current panel settings of a replaced panel', async () => {
    const dashboard = await loadDashboard();
    const { api, cleanup } = dashboard;
    api.registerChildApi({
      type: 'modern',
      uuid: 'legacyPanel',
      serializeState: () => ({ ...replacedPanel.config, title: 'New title' }),
      latestState$: new BehaviorSubject({ ...replacedPanel.config, title: 'New title' }),
      anyStateChange$: new Subject<void>(),
      applySerializedState: jest.fn(),
    } as unknown as DefaultEmbeddableApi);
    await new Promise((resolve) => setTimeout(resolve, 0));

    await api.runQuickSave();

    expect(getSavedPanels()).toContainEqual({
      ...legacyPanel,
      config: { ...legacyPanel.config, title: 'New title' },
    });
    // The replaced panel stays loaded, and it is now the last saved state.
    expect(getLoadedPanels(dashboard)).toContainEqual({
      ...replacedPanel,
      config: { ...replacedPanel.config, title: 'New title' },
    });
    expect(api.getLastSavedStateForChild('legacyPanel')).toEqual({
      ...replacedPanel.config,
      title: 'New title',
    });
    cleanup();
  });

  test('keeps a panel whose replacement is declined or fails', async () => {
    replacementRoute.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Not found'));
    const dashboard = await loadDashboard();

    expect(getLoadedPanels(dashboard)).toEqual(savedDashboard.panels);
    dashboard.cleanup();
  });

  test('serializes a replaced panel as it was stored', async () => {
    const { api, cleanup } = await loadDashboard();

    expect(api.getSerializedState().attributes.panels).toEqual(savedDashboard.panels);
    cleanup();
  });
});
