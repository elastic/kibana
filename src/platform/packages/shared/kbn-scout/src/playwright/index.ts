/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Needed for Scout tests dependent on .peggy grammar files (`@kbn/tinymath`)
import './peggy_setup';

// Config and utilities
export { createPlaywrightConfig } from './config';
export { createLazyPageObject } from './page_objects/utils';
export { extendPlaywrightPage } from './fixtures/scope/test/scout_page/single_thread';

// Matchers
export { expect } from './matchers/ui';

// Types for Playwright options
export type { ScoutPlaywrightOptions, ScoutTestOptions } from './types';

// Fixtures and Page Objects (can be extended with solution-specific logic)
export type {
  BrowserAuthFixture,
  GotoAppOptions,
  ScoutPage,
  PageObjects, // can be extended with solution specific Page Objects
} from './fixtures/scope/test';
export { browserAuthFixture } from './fixtures/scope/test';
export { networkFixture } from './fixtures/scope/test';

// Test and worker fixtures (can be extended with solution specific fixtures)
export type {
  ScoutTestFixtures,
  ScoutWorkerFixtures,
  ScoutParallelTestFixtures,
  ScoutParallelWorkerFixtures,
} from './test/ui';

// Worker primitives (for optional packages such as @kbn/scout-synthtrace)
export { coreWorkerFixtures, esArchiverFixture } from './fixtures/scope/worker';
export type { EsArchiverFixture } from './fixtures/scope/worker';
export type { NetworkFixture } from './fixtures/scope/test';

// API services (can be extended with solution specific API services)
export { apiServicesFixture } from './fixtures/scope/worker/apis';
export type { ApiServicesFixture } from './fixtures/scope/worker/apis';

// Raw HTTP client fixture, for UI suites that need to call Kibana routes directly
export { apiClientFixture } from './fixtures/scope/worker';

// API key auth, for UI suites that need to call Kibana routes as a given role
export { defaultRolesFixture, requestAuthFixture } from './fixtures/scope/worker';
export type { DefaultRolesFixture } from './fixtures/scope/worker';

// Other worker types
export type {
  LinkedProjectFixture,
  SamlAuth,
  RequestAuthFixture,
  ScoutSpaceParallelFixture,
  SpaceSolutionView,
  ApiClientFixture,
  ApiClientOptions,
  ApiClientResponse,
} from './fixtures/scope/worker';

// Tagging utility
export { getPlaywrightTagsFor, tags } from './tags';

// Test entrypoints
export { test, spaceTest, lighthouseTest, globalSetupHook, globalTeardownHook } from './test/ui';
export { apiTest } from './test/api';
export { upgradeTest } from './test/upgrade';
export type { UpgradeFixture } from './test/upgrade';

// Test helpers for EUI components
export * from './eui_components';

// Test helpers for Kibana components
export * from './ui_components';

// Page-object wrappers and helpers for shared Kibana surfaces.
export {
  AppMenu,
  CasesComponent,
  ContentListWrapper,
  EmbeddableAlertsTablePage,
  InspectorPage,
  ListingTable,
  PanelActions,
} from './page_objects';
export type { CasesComponentOptions } from './page_objects';
