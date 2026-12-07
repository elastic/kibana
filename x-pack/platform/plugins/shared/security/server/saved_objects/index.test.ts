/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';

import { setupSavedObjects } from '.';
import { SavedObjectsOlsExtension } from './saved_objects_ols_extension';
import { licenseMock } from '../../common/licensing/index.mock';
import { auditServiceMock } from '../audit/mocks';
import { authorizationMock } from '../authorization/index.mock';
import type { OlsService } from '../authorization/ols/ols_service';
import { scopedOlsServiceMock } from '../authorization/ols/scoped_ols_service.mock';

describe('setupSavedObjects', () => {
  describe('the OLS extension factory', () => {
    const setup = ({
      olsEnabled,
      licenseAvailable,
    }: {
      olsEnabled: boolean;
      licenseAvailable: boolean;
    }) => {
      const coreSetup = coreMock.createSetup();
      const license = licenseMock.create();
      license.isLicenseAvailable.mockReturnValue(licenseAvailable);
      const scopedOlsService = scopedOlsServiceMock.create();
      const olsService = { asScoped: jest.fn().mockReturnValue(scopedOlsService) };

      setupSavedObjects({
        audit: auditServiceMock.create(),
        authz: authorizationMock.create(),
        savedObjects: coreSetup.savedObjects,
        getCurrentUser: jest.fn(),
        olsEnabled,
        license,
        getOlsService: () => olsService as unknown as OlsService,
        logger: loggingSystemMock.createLogger(),
      });

      const [[factory]] = coreSetup.savedObjects.setOlsExtension.mock.calls;
      const request = httpServerMock.createKibanaRequest();
      return { extension: factory({ request, typeRegistry: {} as never }), olsService, request };
    };

    it('provides an extension built on the OLS service of the request', () => {
      const { extension, olsService, request } = setup({
        olsEnabled: true,
        licenseAvailable: true,
      });

      expect(extension).toBeInstanceOf(SavedObjectsOlsExtension);
      expect(olsService.asScoped).toHaveBeenCalledWith(request);
    });

    // Core then uses its fail-closed extension, as `core.security.authz.ols` gives no service.
    it('provides no extension while OLS is enabled and Kibana has no license yet', () => {
      const { extension, olsService } = setup({ olsEnabled: true, licenseAvailable: false });

      expect(extension).toBeUndefined();
      expect(olsService.asScoped).not.toHaveBeenCalled();
    });

    // Disabled OLS is a deliberate state, so it is not left to the fail-closed extension.
    it('provides an extension while OLS is disabled, also without a license', () => {
      const { extension } = setup({ olsEnabled: false, licenseAvailable: false });

      expect(extension).toBeInstanceOf(SavedObjectsOlsExtension);
    });
  });
});
