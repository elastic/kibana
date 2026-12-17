/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutPage } from '..';
import type { ScoutLogger } from '../../common';
import type { ScoutTestConfig } from '../../types';
import { AppMenu } from './app_menu';
import { CasesComponent } from './cases';
import { Chrome } from './chrome';
import { CollapsibleNav } from './collapsible_nav';
import { Controls } from './controls';
import { DashboardApp } from './dashboard_app';
import { DataGrid } from './data_grid';
import { DataViewsManagementPage } from './data_views_management_page';
import { DatePicker } from './date_picker';
import { DiscoverApp } from './discover';
import { FilterBar } from './filter_bar';
import { InspectorPage } from './inspector';
import { MapsPage } from './maps_page';
import { PanelActions } from './panel_actions';
import { QueryBar } from './query_bar';
import { Toasts } from './toasts';
import { createLazyPageObject } from './utils';
import { LensApp } from './lens_app';
import { ListingTable } from './listing_table';
import { EmbeddableAlertsTablePage } from './embeddable_alerts_table';
import { LoginPage } from './login_page';
import { HomePage } from './home_page';
import { SavedObjectSaveModal } from './saved_object_save_modal';
import { VisualizeApp } from './visualize_app';
import { UnifiedTabs } from './unified_tabs';
import { ContentListWrapper } from './content_list';
import { EsqlEditor } from '../ui_components';
import type { KibanaUrl } from '../../common/services/kibana_url';

export {
  AppMenu,
  CasesComponent,
  ContentListWrapper,
  Controls,
  DiscoverApp,
  FilterBar,
  DataGrid,
  DataViewsManagementPage,
  InspectorPage,
  LensApp,
  QueryBar,
  UnifiedTabs,
  ListingTable,
  EmbeddableAlertsTablePage,
  PanelActions,
};
export type { CasesComponentOptions } from './cases';

export interface PageObjectsFixtures {
  page: ScoutPage;
  config: ScoutTestConfig;
  log: ScoutLogger;
  kbnUrl: KibanaUrl;
}

export interface PageObjects {
  cases: CasesComponent;
  controls: Controls;
  datePicker: DatePicker;
  dataGrid: DataGrid;
  dataViewsManagement: DataViewsManagementPage;
  discover: DiscoverApp;
  dashboard: DashboardApp;
  esqlEditor: EsqlEditor;
  filterBar: FilterBar;
  inspector: InspectorPage;
  listingTable: ListingTable;
  embeddableAlertsTable: EmbeddableAlertsTablePage;
  home: HomePage;
  maps: MapsPage;
  queryBar: QueryBar;
  chrome: Chrome;
  appMenu: AppMenu;
  collapsibleNav: CollapsibleNav;
  toasts: Toasts;
  lens: LensApp;
  login: LoginPage;
  visualize: VisualizeApp;
  saveModal: SavedObjectSaveModal;
  unifiedTabs: UnifiedTabs;
}

/**
 * Creates a set of core page objects, each lazily instantiated on first access.
 *
 * @param page - `ScoutPage` instance used for initializing page objects.
 * @returns An object containing lazy-loaded core page objects.
 */
export function createCorePageObjects(fixtures: PageObjectsFixtures): PageObjects {
  return {
    cases: createLazyPageObject(CasesComponent, fixtures.page),
    controls: createLazyPageObject(Controls, fixtures.page),
    datePicker: createLazyPageObject(DatePicker, fixtures.page),
    dataGrid: createLazyPageObject(DataGrid, fixtures.page),
    dataViewsManagement: createLazyPageObject(DataViewsManagementPage, fixtures.page),
    dashboard: createLazyPageObject(DashboardApp, fixtures.page),
    discover: createLazyPageObject(DiscoverApp, fixtures.page),
    esqlEditor: createLazyPageObject(EsqlEditor, fixtures.page),
    filterBar: createLazyPageObject(FilterBar, fixtures.page),
    inspector: createLazyPageObject(InspectorPage, fixtures.page),
    listingTable: createLazyPageObject(ListingTable, fixtures.page),
    embeddableAlertsTable: createLazyPageObject(EmbeddableAlertsTablePage, fixtures.page),
    home: createLazyPageObject(HomePage, fixtures.page),
    maps: createLazyPageObject(MapsPage, fixtures.page),
    queryBar: createLazyPageObject(QueryBar, fixtures.page),
    chrome: createLazyPageObject(Chrome, fixtures.page),
    appMenu: createLazyPageObject(AppMenu, fixtures.page),
    collapsibleNav: createLazyPageObject(CollapsibleNav, fixtures.page, fixtures.config),
    toasts: createLazyPageObject(Toasts, fixtures.page),
    lens: createLazyPageObject(LensApp, fixtures.page),
    login: createLazyPageObject(LoginPage, fixtures.page, fixtures.kbnUrl),
    visualize: createLazyPageObject(VisualizeApp, fixtures.page),
    saveModal: createLazyPageObject(SavedObjectSaveModal, fixtures.page),
    unifiedTabs: createLazyPageObject(UnifiedTabs, fixtures.page),
  };
}
