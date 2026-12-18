/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import type { OsqueryPluginSetup } from '@kbn/osquery-plugin/server';
import {
  createOsqueryResponseActionCheckers,
  OSQUERY_UNAVAILABLE_ERROR_MESSAGE,
} from './osquery_response_action_checkers';

describe('createOsqueryResponseActionCheckers', () => {
  const request = httpServerMock.createKibanaRequest();
  const actionParams = { saved_query_id: 'saved-query-1' };

  describe('when the osquery plugin is available', () => {
    const osquery = {
      checkResponseActionAuthz: jest.fn().mockResolvedValue(undefined),
      checkResponseActionCapabilities: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<OsqueryPluginSetup>;

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('should delegate the full check to osquery with the bound request', async () => {
      await createOsqueryResponseActionCheckers(osquery).getAuthzChecker(request)(actionParams);

      expect(osquery.checkResponseActionAuthz).toHaveBeenCalledWith(request, actionParams);
      expect(osquery.checkResponseActionCapabilities).not.toHaveBeenCalled();
    });

    it('should delegate the capability-only check to osquery with the bound request', async () => {
      await createOsqueryResponseActionCheckers(osquery).getCapabilityChecker(request)(
        actionParams
      );

      expect(osquery.checkResponseActionCapabilities).toHaveBeenCalledWith(request, actionParams);
      expect(osquery.checkResponseActionAuthz).not.toHaveBeenCalled();
    });

    it('should propagate a rejection from osquery', async () => {
      const error = Object.assign(new Error('not authorized'), { statusCode: 403 });
      osquery.checkResponseActionCapabilities.mockRejectedValueOnce(error);

      await expect(
        createOsqueryResponseActionCheckers(osquery).getCapabilityChecker(request)(actionParams)
      ).rejects.toBe(error);
    });
  });

  describe('when the osquery plugin is unavailable', () => {
    it.each([
      ['full', 'getAuthzChecker'],
      ['capability-only', 'getCapabilityChecker'],
    ] as const)('should reject the %s check with a 403', async (_, getter) => {
      const error = await createOsqueryResponseActionCheckers(undefined)
        [getter](request)(actionParams)
        .catch((e) => e);

      expect(error.message).toBe(OSQUERY_UNAVAILABLE_ERROR_MESSAGE);
      expect(error.statusCode).toBe(403);
    });
  });
});
