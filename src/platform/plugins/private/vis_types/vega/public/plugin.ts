/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { distinctUntilChanged, type Subscription } from 'rxjs';
import type { PluginInitializerContext, CoreSetup, CoreStart, Plugin } from '@kbn/core/public';
import type { Plugin as ExpressionsPublicPlugin } from '@kbn/expressions-plugin/public';
import type { DataPublicPluginSetup, DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { DataViewsPublicPluginStart } from '@kbn/data-views-plugin/public';
import type { VisualizationsSetup } from '@kbn/visualizations-plugin/public';
import type {
  Setup as InspectorSetup,
  Start as InspectorStart,
} from '@kbn/inspector-plugin/public';

import type { MapsEmsPluginPublicStart } from '@kbn/maps-ems-plugin/public';
import type { UsageCollectionStart } from '@kbn/usage-collection-plugin/public';
import type { EmbeddableSetup, EmbeddableStart } from '@kbn/embeddable-plugin/public';
import type { UiActionsStart } from '@kbn/ui-actions-plugin/public';
import type { UnifiedSearchPublicPluginStart } from '@kbn/unified-search-plugin/public';
import type { SavedObjectTaggingOssPluginStart } from '@kbn/saved-objects-tagging-oss-plugin/public';
import {
  ADD_CANVAS_ELEMENT_TRIGGER,
  ADD_PANEL_TRIGGER,
} from '@kbn/ui-actions-plugin/common/trigger_ids';
import { VEGA_EMBEDDABLE_TYPE, VEGA_VIS_NAME } from '@kbn/vega-constants';
import {
  setNotifications,
  setData,
  setDataViews,
  setInjectedVars,
  setThemeService,
  setDocLinks,
  setMapsEms,
  setUsageCollectionStart,
  setHttp,
} from './services';

import type { IServiceSettings } from './vega_view/vega_map_view/service_settings/service_settings_types';

import type { ConfigSchema } from '../server/config';

import { getVegaInspectorView } from './vega_inspector/vega_inspector';
import { getServiceSettingsLazy } from './vega_view/vega_map_view/service_settings/get_service_settings_lazy';
import { ADD_VEGA_EMBEDDABLE_ACTION_ID } from './constants';
import {
  LEGACY_VEGA_PANEL_REPLACEMENT_DEFAULT,
  LEGACY_VEGA_PANEL_REPLACEMENT_FEATURE_FLAG,
} from '../common/constants';

/** @internal */
export interface VegaVisualizationDependencies {
  core: CoreSetup;
  plugins: {
    data: DataPublicPluginSetup;
  };
  getServiceSettings: () => Promise<IServiceSettings>;
}

/** @internal */
export interface VegaPluginSetupDependencies {
  embeddable: EmbeddableSetup;
  expressions: ReturnType<ExpressionsPublicPlugin['setup']>;
  visualizations: VisualizationsSetup;
  inspector: InspectorSetup;
  data: DataPublicPluginSetup;
}

/** @internal */
export interface VegaPluginStartDependencies {
  data: DataPublicPluginStart;
  embeddable: EmbeddableStart;
  expressions: ReturnType<ExpressionsPublicPlugin['start']>;
  mapsEms: MapsEmsPluginPublicStart;
  dataViews: DataViewsPublicPluginStart;
  uiActions: UiActionsStart;
  unifiedSearch: UnifiedSearchPublicPluginStart;
  savedObjectsTaggingOss?: SavedObjectTaggingOssPluginStart;
  usageCollection: UsageCollectionStart;
  inspector: InspectorStart;
}

/** @internal */
export class VegaPlugin implements Plugin<void, void> {
  initializerContext: PluginInitializerContext<ConfigSchema>;
  private legacyPanelReplacementEnabled = LEGACY_VEGA_PANEL_REPLACEMENT_DEFAULT;
  private legacyPanelReplacementSubscription?: Subscription;

  constructor(initializerContext: PluginInitializerContext<ConfigSchema>) {
    this.initializerContext = initializerContext;
  }

  public setup(
    core: CoreSetup<VegaPluginStartDependencies>,
    { embeddable, inspector, data, expressions, visualizations }: VegaPluginSetupDependencies
  ) {
    setInjectedVars({
      enableExternalUrls: this.initializerContext.config.get().enableExternalUrls,
    });

    const visualizationDependencies: Readonly<VegaVisualizationDependencies> = {
      core,
      plugins: {
        data,
      },
      getServiceSettings: getServiceSettingsLazy,
    };

    inspector.registerView(getVegaInspectorView({ uiSettings: core.uiSettings }));

    // Resolves when the editor closes.
    const openLibraryEditor = async (id: string) => {
      const [[coreStart, startDeps], { openVegaLibraryEditor }] = await Promise.all([
        core.getStartServices(),
        import('./library/open_vega_library_editor'),
      ]);
      await openVegaLibraryEditor({ core: coreStart, deps: startDeps, id });
    };

    visualizations.createBaseVisualizationAsync(VEGA_VIS_NAME, async () => {
      const [[, startPlugins], { vegaVisType, createVegaFn, getVegaVisRenderer }] =
        await Promise.all([core.getStartServices(), import('./async_module')]);
      if (!startPlugins.expressions.getFunction('vega')) {
        expressions.registerFunction(() => createVegaFn(visualizationDependencies));
        expressions.registerRenderer(getVegaVisRenderer(visualizationDependencies));
      }
      return vegaVisType;
    });

    embeddable.registerEmbeddablePublicDefinition(VEGA_EMBEDDABLE_TYPE, async () => {
      const [[startCore, startDeps], { vegaEmbeddableFactory }] = await Promise.all([
        core.getStartServices(),
        import('./embeddable/vega_embeddable'),
      ]);
      return vegaEmbeddableFactory(startCore, {
        uiActions: startDeps.uiActions,
        SearchBar: startDeps.unifiedSearch.ui.SearchBar,
        visualizationDependencies,
        libraryEditorDependencies: startDeps,
      });
    });

    visualizations.registerLegacyPanelReplacementGate(() => this.legacyPanelReplacementEnabled);

    void import('./library/register_vega_library').then(({ registerVegaLibrary }) =>
      registerVegaLibrary({ visualizations, embeddable, openLibraryEditor })
    );
  }

  public start(core: CoreStart, deps: VegaPluginStartDependencies) {
    setNotifications(core.notifications);
    setHttp(core.http);
    setData(deps.data);
    setDataViews(deps.dataViews);
    setDocLinks(core.docLinks);
    setMapsEms(deps.mapsEms);
    setThemeService(core.theme);
    setUsageCollectionStart(deps.usageCollection);
    this.legacyPanelReplacementSubscription = core.featureFlags
      .getBooleanValue$(
        LEGACY_VEGA_PANEL_REPLACEMENT_FEATURE_FLAG,
        LEGACY_VEGA_PANEL_REPLACEMENT_DEFAULT
      )
      .pipe(distinctUntilChanged())
      .subscribe((enabled) => {
        this.legacyPanelReplacementEnabled = enabled;
      });

    deps.uiActions.registerActionAsync(ADD_VEGA_EMBEDDABLE_ACTION_ID, async () => {
      const { getAddVegaEmbeddableAction } =
        await import('./embeddable/add_vega_embeddable_action');
      return getAddVegaEmbeddableAction(core);
    });
    deps.uiActions.attachAction(ADD_PANEL_TRIGGER, ADD_VEGA_EMBEDDABLE_ACTION_ID);
    deps.uiActions.attachAction(ADD_CANVAS_ELEMENT_TRIGGER, ADD_VEGA_EMBEDDABLE_ACTION_ID);
  }

  public stop() {
    this.legacyPanelReplacementSubscription?.unsubscribe();
  }
}
