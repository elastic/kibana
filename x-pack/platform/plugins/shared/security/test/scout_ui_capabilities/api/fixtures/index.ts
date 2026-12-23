/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutTestFixtures, ScoutWorkerFixtures } from '@kbn/scout';
import { apiTest as baseApiTest } from '@kbn/scout';

export const apiTest = baseApiTest.extend<ScoutTestFixtures, ScoutWorkerFixtures>({});

export { CATALOGUE_EXPECTATIONS } from './catalogue_expectations';
export * as testData from './constants';
export { FOO_EXPECTATIONS } from './foo_expectations';
export { createScenarioSpaces, deleteScenarioSpaces } from './helpers';
export { NAV_LINKS_EXPECTATIONS } from './nav_links_expectations';
export {
  MANAGE_SECURITY_ROLE,
  READ_SECURITY_ROLE,
  SCENARIOS,
  USER_ROLES,
  type ScenarioId,
  type ScoutUserRole,
  type UserName,
} from './roles';

// Shared with the suite that runs with security disabled.
export {
  type BaseReadActions,
  createNavLinksBuilder,
  getApplications,
  getBaseReadActions,
  getCapabilitiesPath,
  getCapabilitiesRequestOptions,
  getExpectedCatalogue,
  getFeatures,
  type NavLinksBuilder,
} from '../../../scout_ui_capabilities_common';
