/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { CoreStart } from '@kbn/core-di-browser';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { notificationServiceMock } from '@kbn/core-notifications-browser-mocks';
import { createDiTestWrapper } from '../test_utils/di_test_wrapper';
import { useRotateExternalSourceToken } from './use_rotate_external_source_token';

describe('useRotateExternalSourceToken', () => {
  const renderUseRotateToken = () => {
    const http = httpServiceMock.createStartContract();
    const notifications = notificationServiceMock.createStartContract();
    const { Wrapper } = createDiTestWrapper((container) => {
      container.bind(CoreStart('http')).toConstantValue(http);
      container.bind(CoreStart('notifications')).toConstantValue(notifications);
    });
    const rendered = renderHook(() => useRotateExternalSourceToken(), { wrapper: Wrapper });
    return { http, notifications, ...rendered };
  };

  it('rotates the token of the connector and resolves with it', async () => {
    const { http, notifications, result } = renderUseRotateToken();
    http.post.mockResolvedValue({ ingest_token: 'secret-token' });

    let minted: unknown;
    await act(async () => {
      minted = await result.current.mutateAsync('connector-1');
    });

    expect(http.post).toHaveBeenCalledWith(
      '/internal/actions/connector/connector-1/_rotate_event_token'
    );
    expect(minted).toEqual({ ingestToken: 'secret-token' });
    expect(notifications.toasts.addError).not.toHaveBeenCalled();
  });

  it('encodes the connector id in the path', async () => {
    const { http, result } = renderUseRotateToken();
    http.post.mockResolvedValue({ ingest_token: 'secret-token' });

    await act(async () => {
      await result.current.mutateAsync('a/b c');
    });

    expect(http.post).toHaveBeenCalledWith(
      '/internal/actions/connector/a%2Fb%20c/_rotate_event_token'
    );
  });

  it.each([
    ['is missing', {}],
    ['is empty', { ingest_token: '' }],
    ['is not a string', { ingest_token: 42 }],
  ])('fails and toasts when the token %s', async (_description, response) => {
    const { http, notifications, result } = renderUseRotateToken();
    http.post.mockResolvedValue(response);

    await act(async () => {
      await expect(result.current.mutateAsync('connector-1')).rejects.toThrow(
        'The server did not return an ingest token.'
      );
    });

    expect(notifications.toasts.addError).toHaveBeenCalledWith(expect.any(Error), {
      title: 'Failed to generate the ingest token',
    });
  });

  it('toasts the server message when the request fails', async () => {
    const { http, notifications, result } = renderUseRotateToken();
    http.post.mockRejectedValue(
      Object.assign(new Error('Forbidden'), {
        request: {},
        response: { status: 403 },
        body: { message: 'Unauthorized to rotate the token' },
      })
    );

    await act(async () => {
      await expect(result.current.mutateAsync('connector-1')).rejects.toThrow();
    });

    const [error, options] = notifications.toasts.addError.mock.calls[0];
    expect(error.message).toBe('Unauthorized to rotate the token');
    expect(options).toEqual({ title: 'Failed to generate the ingest token' });
  });
});
