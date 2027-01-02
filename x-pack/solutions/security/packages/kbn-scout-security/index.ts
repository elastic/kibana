/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Security-specific test framework
export { test, spaceTest } from './src/playwright';

// Security-specific test constants
export { getEndpointArtifactsApiService } from './src/playwright/fixtures/worker/apis/endpoint_artifacts';
export type {
  CreateEndpointArtifactItemInput,
  CreateEndpointArtifactListInput,
  CreatedEndpointArtifactItem,
  EndpointArtifactsApiService,
  FindEndpointArtifactItemIdsInput,
} from './src/playwright/fixtures/worker/apis/endpoint_artifacts';
export {
  CUSTOM_QUERY_RULE,
  DEFAULT_SECURITY_SOLUTION_INDEXES,
  EQL_RULE,
  ESQL_RULE,
} from './src/playwright/constants/detection_rules';
export type {
  CustomQueryRule,
  CustomQueryRuleResponseAction,
  EsqlRule,
  SavedQueryRule,
  ThreatMatchRule,
} from './src/playwright/constants/detection_rules';
export { APP_LOAD_TIMEOUT_MS, DATA_LOAD_TIMEOUT_MS } from './src/playwright/constants/timeouts';
export { PREVALENCE_HOST_NAME } from './src/playwright/fixtures/worker/apis/prevalence';
export { THREAT_INDICATOR_IP } from './src/playwright/fixtures/worker/apis/threat_intelligence';
export { ANALYZER_ORIGIN_PROCESS_NAME } from './src/playwright/fixtures/worker/apis/analyzer';
export { NETWORK_SOURCE_IP } from './src/playwright/fixtures/worker/apis/network';
export { HOST_NAME } from './src/playwright/fixtures/worker/apis/host';
export { USER_NAME } from './src/playwright/fixtures/worker/apis/user';
export {
  CURRENT_USER_PROFILE_API_PATH,
  AlertWorkflowStatus,
  ALERT_CLOSE_MENU_ITEM_TEST_SUBJ,
  ClosingReasonOption,
  closedAlertsToastText,
} from './src/playwright/constants/alert_workflows';
export { INVESTIGATE_IN_TIMELINE_MENU_ITEM_TEST_SUBJ } from './src/playwright/constants/take_action';
export { FULL_KIBANA_SECURITY_ROLE } from './src/playwright/constants/roles';
export { ES as SECURITY_ARCHIVES } from './src/playwright/constants/archives';
export {
  ELASTIC_INTERNAL_ORIGIN_HEADER,
  PUBLIC_API_HEADERS,
  INTERNAL_API_HEADERS,
} from './src/playwright/constants/api_headers';

// Security-specific test enums
export {
  AddExceptionButtonType,
  SecurityCasesPage,
} from './src/playwright/fixtures/test/page_objects';

// re-exported test framework from @kbn/scout
export {
  lighthouseTest,
  apiTest,
  upgradeTest,
  globalSetupHook,
  globalTeardownHook,
  getPlaywrightTagsFor,
  tags,
} from '@kbn/scout';

// re-exported fixtures & configuration from @kbn/scout
export {
  browserAuthFixture,
  apiServicesFixture,
  createPlaywrightConfig,
  createLazyPageObject,
} from '@kbn/scout';

// re-exported Playwright integration from @kbn/scout
export { mergeTests, playwrightTest } from '@kbn/scout';

// re-exported performance monitoring from @kbn/scout
export { measurePerformance, measurePerformanceAsync } from '@kbn/scout';

// re-exported EUI components from @kbn/scout
export * from '@kbn/scout/src/playwright/eui_components';

// re-exported CLI tools from @kbn/scout
export { cli } from '@kbn/scout';

// re-exported config-set constants from @kbn/scout
export { ELASTICSEARCH_MAX_RESPONSE_SIZE_BYTES } from '@kbn/scout';

// TYPE EXPORTS

// Observability-specific types
export type {
  SecurityApiServicesFixture,
  SecurityPageObjects,
  SecurityTestFixtures,
  SecurityWorkerFixtures,
  SecurityParallelTestFixtures,
  SecurityParallelApiServicesFixture,
  SecurityParallelWorkerFixtures,
  RuleCreateWizardPage,
  ThreatMatchRuleCreatePage,
} from './src/playwright';

export * from './src/playwright/fixtures/test';

// Re-exported Scout core types
export type {
  ScoutPlaywrightOptions,
  ScoutTestOptions,
  ScoutPage,
  PageObjects,
  ScoutTestFixtures,
  ScoutWorkerFixtures,
  ScoutParallelTestFixtures,
  ScoutParallelWorkerFixtures,
} from '@kbn/scout';

// Re-exported fixture types
export type {
  ApiClientFixture,
  ApiServicesFixture,
  BrowserAuthFixture,
  SamlAuth,
} from '@kbn/scout';

// Re-exported service & configuration types
export type {
  EsClient,
  KbnClient,
  KibanaUrl,
  ScoutLogger,
  ScoutServerConfig,
  ScoutTestConfig,
  KibanaRole,
  ElasticsearchRoleDescriptor,
} from '@kbn/scout';

// Re-exported authentication types
export type { RoleApiCredentials } from '@kbn/scout';

// Re-exported Playwright types
export type { Locator, CDPSession } from '@kbn/scout';
