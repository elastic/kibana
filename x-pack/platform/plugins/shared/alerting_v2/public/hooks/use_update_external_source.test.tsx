/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH } from '@kbn/alerting-v2-constants';
import { CoreStart } from '@kbn/core-di-browser';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { notificationServiceMock } from '@kbn/core-notifications-browser-mocks';
import { createDiTestWrapper } from '../test_utils/di_test_wrapper';
import { invalidateExternalSourcesContentList } from './invalidate_external_sources_content_list';
import { externalSourceKeys } from './query_key_factory';
import {
  useUpdateExternalSource,
  type UpdateExternalSourceVariables,
} from './use_update_external_source';

jest.mock('./invalidate_external_sources_content_list', () => ({
  invalidateExternalSourcesContentList: jest.fn(),
}));

const variables: UpdateExternalSourceVariables = {
  id: 'source/1',
  data: { metadata: { name: 'Datadog EU', description: null } },
};

const UPDATED_SOURCE = {
  id: 'source/1',
  type: 'datadog',
  kind: 'alert',
  connector_id: 'connector-1',
  metadata: { name: 'Datadog EU' },
};

const createHttpFetchError = (status: number, body?: { message: string }) =>
  Object.assign(new Error('Request failed'), {
    request: {},
    response: { status },
    body,
  });

describe('useUpdateExternalSource', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const renderUseUpdateExternalSource = () => {
    const http = httpServiceMock.createStartContract();
    const notifications = notificationServiceMock.createStartContract();
    const { Wrapper, queryClient } = createDiTestWrapper((container) => {
      container.bind(CoreStart('http')).toConstantValue(http);
      container.bind(CoreStart('notifications')).toConstantValue(notifications);
    });
    const invalidateQueries = jest.spyOn(queryClient, 'invalidateQueries');
    const rendered = renderHook(() => useUpdateExternalSource(), { wrapper: Wrapper });
    return { http, notifications, invalidateQueries, ...rendered };
  };

  it('patches the external source at its encoded id and resolves with the updated source', async () => {
    const { http, result } = renderUseUpdateExternalSource();
    http.patch.mockResolvedValue(UPDATED_SOURCE);

    let updated: unknown;
    await act(async () => {
      updated = await result.current.mutateAsync(variables);
    });

    expect(http.patch).toHaveBeenCalledWith(
      `${ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH}/source%2F1`,
      { body: JSON.stringify(variables.data) }
    );
    expect(updated).toEqual(UPDATED_SOURCE);
  });

  it('shows a success toast with the saved name and refreshes the list once updated', async () => {
    const { http, notifications, invalidateQueries, result } = renderUseUpdateExternalSource();
    http.patch.mockResolvedValue(UPDATED_SOURCE);

    await act(async () => {
      await result.current.mutateAsync(variables);
    });

    expect(notifications.toasts.addSuccess).toHaveBeenCalledWith(
      'Updated external source "Datadog EU"'
    );
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: externalSourceKeys.all });
    expect(invalidateExternalSourcesContentList).toHaveBeenCalledTimes(1);
  });

  it('neither shows a success toast nor refreshes the list when the update fails', async () => {
    const { http, notifications, invalidateQueries, result } = renderUseUpdateExternalSource();
    http.patch.mockRejectedValue(new Error('Network down'));

    await act(async () => {
      await expect(result.current.mutateAsync(variables)).rejects.toThrow('Network down');
    });

    expect(notifications.toasts.addSuccess).not.toHaveBeenCalled();
    expect(invalidateQueries).not.toHaveBeenCalled();
    expect(invalidateExternalSourcesContentList).not.toHaveBeenCalled();
  });

  it('names the alerts privilege in the toast when the request is forbidden', async () => {
    const { http, notifications, result } = renderUseUpdateExternalSource();
    http.patch.mockRejectedValue(createHttpFetchError(403));

    await act(async () => {
      await expect(result.current.mutateAsync(variables)).rejects.toThrow('Request failed');
    });

    expect(notifications.toasts.addError).toHaveBeenCalledWith(expect.any(Error), {
      title: "You don't have permission to edit an external source",
      toastMessage:
        'Editing an external source requires the privilege Alerts: All. Contact your administrator for assistance.',
    });
  });

  it('shows the server message in the error and a generic title for other failures', async () => {
    const { http, notifications, result } = renderUseUpdateExternalSource();
    http.patch.mockRejectedValue(
      createHttpFetchError(404, { message: 'External source not found' })
    );

    await act(async () => {
      await expect(result.current.mutateAsync(variables)).rejects.toThrow();
    });

    const [error, options] = notifications.toasts.addError.mock.calls[0];
    expect(error.message).toBe('External source not found');
    expect(options).toEqual({ title: 'Failed to update the external source' });
  });
});
