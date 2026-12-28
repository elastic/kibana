/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { coreContextMock } from '@kbn/core-base-browser/mocks';
import { applicationServiceMock } from '@kbn/core-application-browser-internal/mocks';
import { httpServiceMock } from '@kbn/core-http-browser/mocks';
import { injectedMetadataServiceMock } from '@kbn/core-injected-metadata-browser/mocks';
import { notificationServiceMock } from '@kbn/core-notifications-browser-mocks';
import { CoreAppsService } from './core_app';

const setupCoreApps = ({ anonymousStatusPage }: { anonymousStatusPage: boolean }) => {
  const application = applicationServiceMock.createInternalSetupContract();
  const http = httpServiceMock.createSetupContract();
  const injectedMetadata = injectedMetadataServiceMock.createSetupContract();
  const notifications = notificationServiceMock.createSetupContract();

  injectedMetadata.getAnonymousStatusPage.mockReturnValue(anonymousStatusPage);

  new CoreAppsService(coreContextMock.create()).setup({
    application,
    http,
    injectedMetadata,
    notifications,
  });

  return { application, http };
};

describe('CoreAppsService', () => {
  describe('#setup', () => {
    it('registers the status app', () => {
      const { application } = setupCoreApps({ anonymousStatusPage: false });

      expect(application.register).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ id: 'status', appRoute: '/status' })
      );
    });

    // Without this the security plugin's `UnauthorizedResponseHttpInterceptor` treats `/status`
    // like any other route and sends an unauthenticated visitor to the login page, even though
    // the server rendered the anonymous status page for them.
    it('registers /status as an anonymous path when the status page is anonymous', () => {
      const { http } = setupCoreApps({ anonymousStatusPage: true });

      expect(http.anonymousPaths.register).toHaveBeenCalledWith('/status');
    });

    it('does not register /status as an anonymous path otherwise', () => {
      const { http } = setupCoreApps({ anonymousStatusPage: false });

      expect(http.anonymousPaths.register).not.toHaveBeenCalled();
    });
  });
});
