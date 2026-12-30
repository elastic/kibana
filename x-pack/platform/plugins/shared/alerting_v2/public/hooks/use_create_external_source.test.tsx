/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import type { CreateExternalSourceData } from '@kbn/alerting-v2-schemas';
import { ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH } from '@kbn/alerting-v2-constants';
import { CoreStart } from '@kbn/core-di-browser';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { notificationServiceMock } from '@kbn/core-notifications-browser-mocks';
import { createDiTestWrapper } from '../test_utils/di_test_wrapper';
import { externalSourceKeys } from './query_key_factory';
import { useCreateExternalSource } from './use_create_external_source';

const payload: CreateExternalSourceData = {
  type: 'datadog',
  kind: 'alert',
  metadata: { name: 'Production Datadog' },
};

const createHttpFetchError = (status: number, body?: { message: string; code?: string }) =>
  Object.assign(new Error('Request failed'), {
    request: {},
    response: { status },
    body,
  });

describe('useCreateExternalSource', () => {
  const renderUseCreateExternalSource = () => {
    const http = httpServiceMock.createStartContract();
    const notifications = notificationServiceMock.createStartContract();
    const { Wrapper, queryClient } = createDiTestWrapper((container) => {
      container.bind(CoreStart('http')).toConstantValue(http);
      container.bind(CoreStart('notifications')).toConstantValue(notifications);
    });
    const invalidateQueries = jest.spyOn(queryClient, 'invalidateQueries');
    const rendered = renderHook(() => useCreateExternalSource(), { wrapper: Wrapper });
    return { http, notifications, invalidateQueries, ...rendered };
  };

  it('posts the payload to the external sources API and resolves with the created source', async () => {
    const { http, notifications, result } = renderUseCreateExternalSource();
    http.post.mockResolvedValue({ id: 'source-1', type: 'datadog', connector_id: 'connector-1' });

    let created: unknown;
    await act(async () => {
      created = await result.current.mutateAsync(payload);
    });

    expect(http.post).toHaveBeenCalledWith(ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH, {
      body: JSON.stringify(payload),
    });
    expect(created).toEqual({ id: 'source-1', type: 'datadog', connector_id: 'connector-1' });
    expect(notifications.toasts.addError).not.toHaveBeenCalled();
  });

  it('shows a success toast and refreshes the external sources list once created', async () => {
    const { http, notifications, invalidateQueries, result } = renderUseCreateExternalSource();
    http.post.mockResolvedValue({ id: 'source-1', type: 'datadog', connector_id: 'connector-1' });

    await act(async () => {
      await result.current.mutateAsync(payload);
    });

    expect(notifications.toasts.addSuccess).toHaveBeenCalledWith(
      'Connected external source "Production Datadog"'
    );
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: externalSourceKeys.all });
  });

  it('neither shows a success toast nor refreshes the list when the create fails', async () => {
    const { http, notifications, invalidateQueries, result } = renderUseCreateExternalSource();
    http.post.mockRejectedValue(new Error('Network down'));

    await act(async () => {
      await expect(result.current.mutateAsync(payload)).rejects.toThrow('Network down');
    });

    expect(notifications.toasts.addSuccess).not.toHaveBeenCalled();
    expect(invalidateQueries).not.toHaveBeenCalled();
  });

  it('names both privileges in the toast when the request is forbidden', async () => {
    const { http, notifications, result } = renderUseCreateExternalSource();
    http.post.mockRejectedValue(createHttpFetchError(403));

    await act(async () => {
      await expect(result.current.mutateAsync(payload)).rejects.toThrow('Request failed');
    });

    expect(notifications.toasts.addError).toHaveBeenCalledWith(expect.any(Error), {
      title: "You don't have permission to create an external source",
      toastMessage:
        'Creating an external source requires the privileges Alerts: All and Actions and Connectors: All. Contact your administrator for assistance.',
    });
  });

  it('shows the server message and a generic title when the type is unavailable on the cluster', async () => {
    const { http, notifications, result } = renderUseCreateExternalSource();
    http.post.mockRejectedValue(
      createHttpFetchError(403, {
        message: 'External source type "datadog" is not available on this cluster.',
        code: 'EXTERNAL_SOURCE_TYPE_UNAVAILABLE',
      })
    );

    await act(async () => {
      await expect(result.current.mutateAsync(payload)).rejects.toThrow();
    });

    expect(notifications.toasts.addError).toHaveBeenCalledTimes(1);
    const [error, options] = notifications.toasts.addError.mock.calls[0];
    expect(error.message).toBe('External source type "datadog" is not available on this cluster.');
    expect(options).toEqual({ title: 'Failed to create the external source' });
  });

  it('shows the server message in the error and a generic title for other failures', async () => {
    const { http, notifications, result } = renderUseCreateExternalSource();
    http.post.mockRejectedValue(createHttpFetchError(400, { message: 'name is too long' }));

    await act(async () => {
      await expect(result.current.mutateAsync(payload)).rejects.toThrow();
    });

    expect(notifications.toasts.addError).toHaveBeenCalledTimes(1);
    const [error, options] = notifications.toasts.addError.mock.calls[0];
    expect(error.message).toBe('name is too long');
    expect(options).toEqual({ title: 'Failed to create the external source' });
  });

  it('uses the generic title for an error that is not an HTTP error', async () => {
    const { http, notifications, result } = renderUseCreateExternalSource();
    http.post.mockRejectedValue(new Error('Network down'));

    await act(async () => {
      await expect(result.current.mutateAsync(payload)).rejects.toThrow('Network down');
    });

    expect(notifications.toasts.addError).toHaveBeenCalledWith(expect.any(Error), {
      title: 'Failed to create the external source',
    });
  });
});
