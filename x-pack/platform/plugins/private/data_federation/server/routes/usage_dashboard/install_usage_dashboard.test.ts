/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject } from 'rxjs';
import type { ISavedObjectsImporter, RequestHandler } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import {
  coreMock,
  httpServerMock,
  httpServiceMock,
  loggingSystemMock,
  savedObjectsClientMock,
} from '@kbn/core/server/mocks';
import { License } from '@kbn/license-api-guard-plugin/server';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { MINIMUM_LICENSE_TYPE, PLUGIN_ID, PLUGIN_NAME, USAGE_DASHBOARD_ID } from '../../../common';
import { registerInstallUsageDashboard } from './install_usage_dashboard';

const setup = ({ hasPrivileges }: { hasPrivileges: boolean }) => {
  const router = httpServiceMock.createRouter();
  const license = new License();
  license.setup({ pluginName: PLUGIN_NAME, logger: loggingSystemMock.createLogger() });
  license.start({
    pluginId: PLUGIN_ID,
    minimumLicenseType: MINIMUM_LICENSE_TYPE,
    licensing: {
      license$: new BehaviorSubject(
        licensingMock.createLicense({ license: { type: 'enterprise' } })
      ),
    },
  });

  const savedObjects = coreMock.createStart().savedObjects;
  const savedObjectsClient = savedObjectsClientMock.create();
  savedObjects.getScopedClient.mockReturnValue(savedObjectsClient);
  const importer: jest.Mocked<ISavedObjectsImporter> = {
    import: jest.fn().mockResolvedValue({ success: true, successCount: 5, warnings: [] }),
    resolveImportErrors: jest.fn(),
  };
  savedObjects.createImporter.mockReturnValue(importer);

  registerInstallUsageDashboard(router, license, {
    logger: loggingSystemMock.createLogger(),
    getSavedObjects: async () => savedObjects,
  });

  const core = coreMock.createRequestHandlerContext();
  core.elasticsearch.client.asCurrentUser.security.hasPrivileges.mockResolvedValue({
    has_all_requested: hasPrivileges,
  } as never);

  const [, handler] = router.post.mock.calls[0];
  const run = async () => {
    const response = httpServerMock.createResponseFactory();
    await (handler as RequestHandler)(
      coreMock.createCustomRequestHandlerContext({ core }),
      httpServerMock.createKibanaRequest(),
      response
    );
    return response;
  };

  return { run, savedObjectsClient, importer };
};

describe('registerInstallUsageDashboard', () => {
  it('returns 403 without the query log privileges', async () => {
    const { run, importer } = setup({ hasPrivileges: false });

    const response = await run();

    expect(response.forbidden).toHaveBeenCalled();
    expect(importer.import).not.toHaveBeenCalled();
  });

  it('does not install the dashboard when it already exists', async () => {
    const { run, savedObjectsClient, importer } = setup({ hasPrivileges: true });
    savedObjectsClient.get.mockResolvedValue({
      id: USAGE_DASHBOARD_ID,
      type: 'dashboard',
      attributes: {},
      references: [],
    });

    const response = await run();

    expect(importer.import).not.toHaveBeenCalled();
    expect(response.ok).toHaveBeenCalledWith({ body: { id: USAGE_DASHBOARD_ID } });
  });

  it('installs the dashboard when it is missing', async () => {
    const { run, savedObjectsClient, importer } = setup({ hasPrivileges: true });
    savedObjectsClient.get.mockRejectedValue(
      SavedObjectsErrorHelpers.createGenericNotFoundError('dashboard', USAGE_DASHBOARD_ID)
    );

    const response = await run();

    expect(importer.import).toHaveBeenCalledTimes(1);
    expect(response.ok).toHaveBeenCalledWith({ body: { id: USAGE_DASHBOARD_ID } });
  });

  it('returns an error when the install fails', async () => {
    const { run, savedObjectsClient, importer } = setup({ hasPrivileges: true });
    savedObjectsClient.get.mockRejectedValue(
      SavedObjectsErrorHelpers.createGenericNotFoundError('dashboard', USAGE_DASHBOARD_ID)
    );
    importer.import.mockResolvedValue({
      success: false,
      successCount: 0,
      warnings: [],
      errors: [{ type: 'dashboard', id: USAGE_DASHBOARD_ID, error: { type: 'unknown' } }],
    } as never);

    const response = await run();

    expect(response.customError).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 500 }));
  });
});
