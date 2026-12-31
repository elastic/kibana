/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { coreFeatureFlagsMock } from '@kbn/core-feature-flags-server-internal/mocks';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-internal/mocks';
import { savedObjectsServiceMock } from '@kbn/core-saved-objects-server-internal/mocks';
import { uiSettingsServiceMock } from '@kbn/core-ui-settings-server/mocks';
import { deprecationsServiceMock } from '@kbn/core-deprecations-server-internal/mocks';
import { securityServiceMock } from '@kbn/core-security-server-internal/mocks';
import { userProfileServiceMock } from '@kbn/core-user-profile-server/mocks';

export const createCoreRouteHandlerContextParamsMock = () => {
  return {
    featureFlags: coreFeatureFlagsMock.createInternalStart(),
    elasticsearch: elasticsearchServiceMock.createInternalStart(),
    savedObjects: savedObjectsServiceMock.createInternalStartContract(),
    uiSettings: uiSettingsServiceMock.createStartContract(),
    deprecations: deprecationsServiceMock.createInternalStartContract(),
    security: securityServiceMock.createInternalStart(),
    userProfile: userProfileServiceMock.createInternalStart(),
  };
};
