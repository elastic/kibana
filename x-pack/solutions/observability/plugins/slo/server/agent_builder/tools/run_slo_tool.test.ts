/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { SLONotFound } from '../../errors';
import { runSloTool } from './run_slo_tool';
import { createSloClientMock, createSloToolDeps } from './test_helpers';

describe('runSloTool', () => {
  const request = httpServerMock.createKibanaRequest();

  it('returns the result of the client call', async () => {
    const sloClient = createSloClientMock();
    const deps = createSloToolDeps(sloClient);

    const result = await runSloTool(deps, {
      action: 'do something',
      request,
      run: async () => ({ id: 'my-slo-id' }),
    });

    expect(deps.getSloClient).toHaveBeenCalledWith(request);
    expect(result).toMatchObject({ results: [{ type: 'other', data: { id: 'my-slo-id' } }] });
  });

  it('logs an SLO error at debug level', async () => {
    const deps = createSloToolDeps(createSloClientMock());

    const result = await runSloTool(deps, {
      action: 'do something',
      request,
      run: async () => {
        throw new SLONotFound('SLO [my-slo-id] not found');
      },
    });

    expect(result).toMatchObject({
      results: [
        { type: 'error', data: { message: 'Failed to do something: SLO [my-slo-id] not found' } },
      ],
    });
    expect(deps.logger.debug).toHaveBeenCalledWith(
      'Failed to do something: SLO [my-slo-id] not found'
    );
    expect(deps.logger.warn).not.toHaveBeenCalled();
  });

  it('logs an unexpected error at warn level', async () => {
    const deps = createSloToolDeps(createSloClientMock());

    await runSloTool(deps, {
      action: 'do something',
      request,
      run: async () => {
        throw new Error('boom');
      },
    });

    expect(deps.logger.warn).toHaveBeenCalledWith('Failed to do something: boom');
  });
});
