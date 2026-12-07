/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject, of } from 'rxjs';
import { waitFor } from '@testing-library/react';
import {
  ADD_CANVAS_ELEMENT_TRIGGER,
  ADD_PANEL_TRIGGER,
} from '@kbn/ui-actions-plugin/common/trigger_ids';
import { coreMock } from '@kbn/core/public/mocks';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';
import { embeddablePluginMock } from '@kbn/embeddable-plugin/public/mocks';
import { expressionsPluginMock } from '@kbn/expressions-plugin/public/mocks';
import { inspectorPluginMock } from '@kbn/inspector-plugin/public/mocks';
import { visualizationsPluginMock } from '@kbn/visualizations-plugin/public/mocks';
import { uiActionsPluginMock } from '@kbn/ui-actions-plugin/public/mocks';
import { unifiedSearchPluginMock } from '@kbn/unified-search-plugin/public/mocks';
import { dataViewPluginMocks } from '@kbn/data-views-plugin/public/mocks';
import type { MapsEmsPluginPublicStart } from '@kbn/maps-ems-plugin/public';
import type { UsageCollectionStart } from '@kbn/usage-collection-plugin/public';
import { VEGA_EMBEDDABLE_TYPE } from '@kbn/vega-constants';
import { ADD_VEGA_EMBEDDABLE_ACTION_ID } from './constants';
import { LEGACY_VEGA_PANEL_REPLACEMENT_FEATURE_FLAG } from '../common/constants';
import { VegaPlugin, type VegaPluginStartDependencies } from './plugin';
import type { getVegaLibraryVisTypeAlias } from './vega_library_vis_type_alias';

const mockOpenVegaLibraryEditor = jest.fn();
const mockCreateVegaFn = jest.fn();
const mockGetVegaVisRenderer = jest.fn();
const mockGetAddVegaEmbeddableAction = jest.fn(() => ({ id: ADD_VEGA_EMBEDDABLE_ACTION_ID }));

jest.mock('./embeddable/add_vega_embeddable_action', () => ({
  getAddVegaEmbeddableAction: () => mockGetAddVegaEmbeddableAction(),
}));

jest.mock('./library/open_vega_library_editor', () => ({
  openVegaLibraryEditor: (params: unknown) => mockOpenVegaLibraryEditor(params),
}));

const mockVegaLibraryVisTypeAlias = { name: 'vegaLibrary' };
const mockGetVegaLibraryVisTypeAlias = jest.fn(
  (_params: Parameters<typeof getVegaLibraryVisTypeAlias>[0]) => mockVegaLibraryVisTypeAlias
);
jest.mock('./vega_library_vis_type_alias', () => ({
  getVegaLibraryVisTypeAlias: (params: Parameters<typeof getVegaLibraryVisTypeAlias>[0]) =>
    mockGetVegaLibraryVisTypeAlias(params),
}));

const mockRegisterVegaAddFromLibrary = jest.fn();
jest.mock('./embeddable/register_vega_add_from_library', () => ({
  registerVegaAddFromLibrary: (embeddable: unknown) => mockRegisterVegaAddFromLibrary(embeddable),
}));

jest.mock('./async_module', () => ({
  createVegaFn: mockCreateVegaFn,
  getVegaVisRenderer: mockGetVegaVisRenderer,
  vegaVisType: {},
}));

describe('VegaPlugin', () => {
  const setup = () => {
    const core = coreMock.createSetup();
    const startCore = coreMock.createStart();
    const startDeps = {
      expressions: { getFunction: jest.fn() },
      uiActions: { executeTriggerActions: jest.fn() },
      unifiedSearch: { ui: { SearchBar: jest.fn() } },
    };
    core.getStartServices.mockResolvedValue([startCore, startDeps, {}]);

    const embeddable = embeddablePluginMock.createSetupContract();
    const expressions = expressionsPluginMock.createSetupContract();
    const visualizations = visualizationsPluginMock.createSetupContract();
    embeddable.registerEmbeddablePublicDefinition = jest.fn();
    const plugin = new VegaPlugin(
      coreMock.createPluginInitializerContext({ enableExternalUrls: false })
    );
    plugin.setup(core, {
      embeddable,
      expressions,
      visualizations,
      inspector: inspectorPluginMock.createSetupContract(),
      data: dataPluginMock.createSetupContract(),
    });

    return { core, embeddable, expressions, plugin, startCore, startDeps, visualizations };
  };

  const startPlugin = (setupResult: ReturnType<typeof setup>) => {
    const { plugin, startCore } = setupResult;
    const uiActions = uiActionsPluginMock.createStartContract();
    const deps: VegaPluginStartDependencies = {
      data: dataPluginMock.createStartContract(),
      dataViews: dataViewPluginMocks.createStartContract(),
      embeddable: embeddablePluginMock.createStartContract(),
      expressions: expressionsPluginMock.createStartContract(),
      inspector: inspectorPluginMock.createStartContract(),
      uiActions,
      unifiedSearch: unifiedSearchPluginMock.createStartContract(),
      // No public start mocks exist for these; the plugin only stores them at start.
      mapsEms: {} as MapsEmsPluginPublicStart,
      usageCollection: {} as UsageCollectionStart,
    };
    plugin.start(startCore, deps);
    return { ...setupResult, uiActions };
  };

  beforeEach(() => {
    mockOpenVegaLibraryEditor.mockReset().mockResolvedValue(undefined);
    mockGetVegaLibraryVisTypeAlias.mockClear();
    mockRegisterVegaAddFromLibrary.mockClear();
  });

  it('gates legacy panel replacement on the vega.legacyPanelReplacement flag', () => {
    const setupResult = setup();
    const replacementFlag$ = new BehaviorSubject(false);
    setupResult.startCore.featureFlags.getBooleanValue$.mockImplementation((key, fallback) =>
      key === 'vega.legacyPanelReplacement' ? replacementFlag$ : of(fallback)
    );
    const { plugin, visualizations } = startPlugin(setupResult);
    const [gate] = jest.mocked(visualizations.registerLegacyPanelReplacementGate).mock.calls[0];

    expect(gate()).toBe(false);
    replacementFlag$.next(true);
    expect(gate()).toBe(true);
    plugin.stop();
  });

  it('registers the Vega embeddable definition', async () => {
    const { embeddable } = startPlugin(setup());
    const embeddableLoader = jest.mocked(embeddable.registerEmbeddablePublicDefinition).mock
      .calls[0][1];

    await embeddableLoader();

    expect(embeddable.registerEmbeddablePublicDefinition).toHaveBeenCalledWith(
      VEGA_EMBEDDABLE_TYPE,
      expect.any(Function)
    );
  });

  it('registers the expression runtime once for the legacy visualization', async () => {
    const { expressions, visualizations } = setup();
    const legacyLoader = jest.mocked(visualizations.createBaseVisualizationAsync).mock.calls[0][1];

    await legacyLoader();

    expect(expressions.registerFunction).toHaveBeenCalledTimes(1);
    expect(expressions.registerRenderer).toHaveBeenCalledTimes(1);
  });

  it('loads the add action through its registered loader', async () => {
    const { uiActions } = startPlugin(setup());
    const loader = uiActions.registerActionAsync.mock.calls.find(
      ([actionId]) => actionId === ADD_VEGA_EMBEDDABLE_ACTION_ID
    )?.[1];
    if (!loader) throw new Error('Expected add action loader');

    expect((await loader()).id).toBe(ADD_VEGA_EMBEDDABLE_ACTION_ID);
  });

  it('attaches the add action to the Dashboard and Canvas add menus', () => {
    const { uiActions } = startPlugin(setup());

    expect(uiActions.attachAction).toHaveBeenCalledWith(
      ADD_PANEL_TRIGGER,
      ADD_VEGA_EMBEDDABLE_ACTION_ID
    );
    expect(uiActions.attachAction).toHaveBeenCalledWith(
      ADD_CANVAS_ELEMENT_TRIGGER,
      ADD_VEGA_EMBEDDABLE_ACTION_ID
    );
  });

  it('lists and offers library items', async () => {
    const { embeddable, visualizations } = setup();

    await waitFor(() =>
      expect(visualizations.registerAlias).toHaveBeenCalledWith(mockVegaLibraryVisTypeAlias)
    );
    expect(mockRegisterVegaAddFromLibrary).toHaveBeenCalledWith(embeddable);
  });

  const getAliasParams = async () => {
    await waitFor(() => expect(mockGetVegaLibraryVisTypeAlias).toHaveBeenCalled());
    return mockGetVegaLibraryVisTypeAlias.mock.calls[0][0];
  };

  it('opens the library editor with the start services', async () => {
    const { startCore, startDeps } = setup();
    const { openLibraryEditor } = await getAliasParams();

    await openLibraryEditor('item-1');

    expect(mockOpenVegaLibraryEditor).toHaveBeenCalledWith({
      core: startCore,
      deps: startDeps,
      id: 'item-1',
    });
  });

  it('opens a legacy Vega visualization in the library editor', async () => {
    const { startCore, startDeps } = setup();
    const { openLegacyVisualization } = await getAliasParams();

    await openLegacyVisualization('legacy-1');

    expect(mockOpenVegaLibraryEditor).toHaveBeenCalledWith({
      core: startCore,
      deps: startDeps,
      legacyId: 'legacy-1',
    });
  });

  it('finishes opening a legacy Vega visualization when the editor closes', async () => {
    // The Visualize listing reloads once `onEdit` resolves, so it lists the item that Save created.
    let closeEditor: (created: unknown) => void = () => {};
    mockOpenVegaLibraryEditor.mockReturnValue(new Promise((resolve) => (closeEditor = resolve)));
    setup();
    const { openLegacyVisualization } = await getAliasParams();
    const onEdit = jest.fn();

    const opening = openLegacyVisualization('legacy-1').then(onEdit);
    await waitFor(() => expect(mockOpenVegaLibraryEditor).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onEdit).not.toHaveBeenCalled();

    closeEditor({ id: 'item-1', data: { title: 'Legacy chart' } });
    await opening;
    expect(onEdit).toHaveBeenCalled();
  });

  it('lists legacy Vega visualizations as legacy entries while the flag is on', async () => {
    const setupResult = setup();
    const flag$ = new BehaviorSubject(false);
    setupResult.startCore.featureFlags.getBooleanValue$.mockImplementation(
      (flagName, fallbackValue) =>
        flagName === LEGACY_VEGA_PANEL_REPLACEMENT_FEATURE_FLAG ? flag$ : of(fallbackValue)
    );
    const { plugin } = startPlugin(setupResult);
    const { isLegacyListingEnabled } = await getAliasParams();

    expect(isLegacyListingEnabled()).toBe(false);
    flag$.next(true);
    expect(isLegacyListingEnabled()).toBe(true);
    plugin.stop();
  });
});
