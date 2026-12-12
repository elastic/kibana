/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { executeConnectorRoute } from './execute';
import { httpServiceMock } from '@kbn/core/server/mocks';
import { licenseStateMock } from '../../../lib/license_state.mock';
import { mockHandlerArguments } from '../../_mock_handler_arguments';
import { asHttpRequestExecutionSource } from '../../../lib';
import { actionsClientMock } from '../../../actions_client/actions_client.mock';
import type { ActionTypeExecutorResult } from '../../../types';
import { verifyAccessAndContext } from '../../verify_access_and_context';
import { NEVER, Subject } from 'rxjs';
import { actionsConfigMock } from '../../../actions_config.mock';

jest.mock('../../verify_access_and_context', () => ({
  verifyAccessAndContext: jest.fn(),
}));

function mockRequest(overrides: Record<string, unknown> = {}) {
  return {
    events: { aborted$: NEVER },
    ...overrides,
  };
}

beforeEach(() => {
  jest.resetAllMocks();
  (verifyAccessAndContext as jest.Mock).mockImplementation((license, handler) => handler);
});

describe('executeConnectorRoute', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('executes an action with proper parameters', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();

    const actionsClient = actionsClientMock.create();
    actionsClient.execute.mockResolvedValueOnce({ status: 'ok', actionId: '1' });

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      mockRequest({
        body: {
          params: {
            someData: 'data',
          },
        },
        params: {
          id: '1',
        },
      }),
      ['ok']
    );

    const executeResult = {
      connector_id: '1',
      status: 'ok',
    };

    executeConnectorRoute(router, licenseState, actionsConfigMock.create());

    const [config, handler] = router.post.mock.calls[0];

    expect(config.path).toMatchInlineSnapshot(`"/api/actions/connector/{id}/_execute"`);

    expect(await handler(context, req, res)).toEqual({ body: executeResult });

    expect(actionsClient.execute).toHaveBeenCalledWith({
      actionId: '1',
      params: {
        someData: 'data',
      },
      source: asHttpRequestExecutionSource(req),
      relatedSavedObjects: [],
      signal: expect.any(AbortSignal),
    });

    expect(res.ok).toHaveBeenCalled();
  });

  it('returns a "204 NO CONTENT" when the executor returns a nullish value', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();

    const actionsClient = actionsClientMock.create();
    actionsClient.execute.mockResolvedValueOnce(null as unknown as ActionTypeExecutorResult<void>);

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      mockRequest({
        body: {
          params: {},
        },
        params: {
          id: '1',
        },
      }),
      ['noContent']
    );

    executeConnectorRoute(router, licenseState, actionsConfigMock.create());

    const [, handler] = router.post.mock.calls[0];

    expect(await handler(context, req, res)).toEqual(undefined);

    expect(actionsClient.execute).toHaveBeenCalledWith({
      actionId: '1',
      params: {},
      relatedSavedObjects: [],
      source: asHttpRequestExecutionSource(req),
      signal: expect.any(AbortSignal),
    });

    expect(res.ok).not.toHaveBeenCalled();
    expect(res.noContent).toHaveBeenCalled();
  });

  it('does not leak specVersion into the HTTP response body', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();

    const actionsClient = actionsClientMock.create();
    actionsClient.execute.mockResolvedValueOnce({
      status: 'ok',
      actionId: '1',
      data: { foo: 'bar' },
      specVersion: '1.2',
    });

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      mockRequest({ body: { params: {} }, params: { id: '1' } }),
      ['ok']
    );

    executeConnectorRoute(router, licenseState, actionsConfigMock.create());
    const [, handler] = router.post.mock.calls[0];
    await handler(context, req, res);

    expect(res.ok).toHaveBeenCalledWith({
      body: { connector_id: '1', status: 'ok', data: { foo: 'bar' } },
    });
    const [{ body }] = (res.ok as jest.Mock).mock.calls[0];
    expect(body).not.toHaveProperty('specVersion');
    expect(body).not.toHaveProperty('spec_version');
  });

  it('ensures the license allows action execution', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();

    const actionsClient = actionsClientMock.create();
    actionsClient.execute.mockResolvedValue({
      actionId: '1',
      status: 'ok',
    });

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      mockRequest({
        body: {},
        params: {},
      }),
      ['ok']
    );

    executeConnectorRoute(router, licenseState, actionsConfigMock.create());

    const [, handler] = router.post.mock.calls[0];

    await handler(context, req, res);

    expect(verifyAccessAndContext).toHaveBeenCalledWith(licenseState, expect.any(Function));
  });

  it('ensures the license check prevents action execution', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();

    const actionsClient = actionsClientMock.create();
    actionsClient.execute.mockResolvedValue({
      actionId: '1',
      status: 'ok',
    });

    (verifyAccessAndContext as jest.Mock).mockImplementation(() => async () => {
      throw new Error('OMG');
    });

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      mockRequest({
        body: {},
        params: {},
      }),
      ['ok']
    );

    executeConnectorRoute(router, licenseState, actionsConfigMock.create());

    const [, handler] = router.post.mock.calls[0];

    await expect(handler(context, req, res)).rejects.toMatchInlineSnapshot(`[Error: OMG]`);

    expect(verifyAccessAndContext).toHaveBeenCalledWith(licenseState, expect.any(Function));
  });

  it('returns a bad request for system connectors', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();

    const actionsClient = actionsClientMock.create();
    actionsClient.isSystemAction.mockReturnValue(true);

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      mockRequest({
        body: {
          params: {},
        },
        params: {
          id: 'system-connector-.test-connector',
        },
      }),
      ['ok']
    );

    executeConnectorRoute(router, licenseState, actionsConfigMock.create());

    const [_, handler] = router.post.mock.calls[0];

    await handler(context, req, res);

    expect(actionsClient.execute).not.toHaveBeenCalled();
    expect(res.ok).not.toHaveBeenCalled();
    expect(res.badRequest).toHaveBeenCalled();
  });

  it('throws an error if the executor throws', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();

    const actionsClient = actionsClientMock.create();
    const errorMessage = 'an error occurred while running the action';

    actionsClient.execute.mockRejectedValueOnce(new Error(errorMessage));

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      mockRequest({
        body: {
          params: {
            someData: 'data',
          },
        },
        params: {
          id: 'test-connector',
        },
      }),
      ['ok']
    );

    executeConnectorRoute(router, licenseState, actionsConfigMock.create());

    const [, handler] = router.post.mock.calls[0];

    await expect(handler(context, req, res)).rejects.toThrow(errorMessage);

    expect(actionsClient.execute).toHaveBeenCalledWith({
      actionId: 'test-connector',
      params: {
        someData: 'data',
      },
      source: asHttpRequestExecutionSource(req),
      relatedSavedObjects: [],
      signal: expect.any(AbortSignal),
    });
  });

  it('passes an AbortSignal to actionsClient.execute that aborts when request is aborted', async () => {
    const licenseState = licenseStateMock.create();
    const router = httpServiceMock.createRouter();

    const abortedSubject = new Subject<void>();
    let capturedSignal: AbortSignal | undefined;

    const actionsClient = actionsClientMock.create();
    actionsClient.execute.mockImplementation((opts) => {
      capturedSignal = opts.signal;
      return Promise.resolve({ status: 'ok', actionId: '1' });
    });

    const [context, req, res] = mockHandlerArguments(
      { actionsClient },
      mockRequest({
        body: { params: {} },
        params: { id: '1' },
        events: { aborted$: abortedSubject.asObservable() },
      }),
      ['ok']
    );

    executeConnectorRoute(router, licenseState, actionsConfigMock.create());

    const [, handler] = router.post.mock.calls[0];

    const handlerPromise = handler(context, req, res);
    await Promise.resolve();

    expect(actionsClient.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        actionId: '1',
        params: {},
        source: asHttpRequestExecutionSource(req),
        relatedSavedObjects: [],
        signal: expect.any(AbortSignal),
      })
    );
    expect(capturedSignal).toBeDefined();
    expect(capturedSignal!.aborted).toBe(false);

    abortedSubject.next();

    expect(capturedSignal!.aborted).toBe(true);

    await handlerPromise;
  });
});
