/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import type { SloClient } from '@kbn/slo-plugin/server';
import { getApmSloClient } from './get_apm_slo_client';

describe('getApmSloClient', () => {
  const sloClient: SloClient = {
    getSummaryIndices: jest.fn(),
    getGroupedStats: jest.fn(),
    findSlos: jest.fn(),
    getSlo: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    getDefinition: jest.fn(),
    findDefinitions: jest.fn(),
  };

  const setup = ({ licenseType }: { licenseType: 'basic' | 'platinum' }) => {
    const getSloClientWithRequest = jest.fn().mockResolvedValue(sloClient);
    const request = httpServerMock.createKibanaRequest();

    const result = getApmSloClient({
      context: {
        licensing: Promise.resolve(
          licensingMock.createRequestHandlerContext({ license: { type: licenseType } })
        ),
      },
      plugins: {
        slo: { setup: {}, start: async () => ({ getSloClientWithRequest }) },
      },
      request,
    });

    return { result, getSloClientWithRequest, request };
  };

  it('returns the SLO client with a platinum license', async () => {
    const { result, getSloClientWithRequest, request } = setup({ licenseType: 'platinum' });

    await expect(result).resolves.toBe(sloClient);
    expect(getSloClientWithRequest).toHaveBeenCalledWith(request);
  });

  it('returns undefined without a platinum license', async () => {
    const { result, getSloClientWithRequest } = setup({ licenseType: 'basic' });

    await expect(result).resolves.toBeUndefined();
    expect(getSloClientWithRequest).not.toHaveBeenCalled();
  });

  it('returns undefined when the SLO plugin is disabled', async () => {
    const result = getApmSloClient({
      context: {
        licensing: Promise.resolve(
          licensingMock.createRequestHandlerContext({ license: { type: 'platinum' } })
        ),
      },
      plugins: {},
      request: httpServerMock.createKibanaRequest(),
    });

    await expect(result).resolves.toBeUndefined();
  });
});
