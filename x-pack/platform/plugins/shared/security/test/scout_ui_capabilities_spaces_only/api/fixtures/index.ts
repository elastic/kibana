/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutTestFixtures, ScoutWorkerFixtures } from '@kbn/scout';
import { apiTest as baseApiTest } from '@kbn/scout';

export const apiTest = baseApiTest.extend<ScoutTestFixtures, ScoutWorkerFixtures>({});

export { SPACE_IDS } from './constants';
export { CATALOGUE_EXPECTATIONS, FOO_EXPECTATIONS, NAV_LINKS_EXPECTATIONS } from './expectations';
export { createSpaces, deleteSpaces } from './helpers';

// Shared with the suite that runs with security enabled.
export {
  createNavLinksBuilder,
  getApplications,
  getCapabilitiesPath,
  getCapabilitiesRequestOptions,
  getExpectedCatalogue,
  getFeatures,
  type NavLinksBuilder,
  type UiCapabilitiesResponse,
} from '../../../scout_ui_capabilities_common';
