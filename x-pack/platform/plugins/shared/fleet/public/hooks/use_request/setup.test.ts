/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { sendRequest } from './use_request';
import { sendSetupIfNeeded } from './setup';

jest.mock('./use_request');

const mockSendRequest = sendRequest as jest.Mock;

const setupResponse = { data: { isInitialized: true, nonFatalErrors: [] }, error: null };

const mockResponses = (statusResponse: { data: unknown; error: unknown }) => {
  mockSendRequest.mockImplementation(async ({ method }: { method: string }) =>
    method === 'get' ? statusResponse : setupResponse
  );
};

describe('sendSetupIfNeeded', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('does not run setup when the last setup run completed without non-fatal errors', async () => {
    mockResponses({
      data: { isReady: true, setup: { status: 'completed', non_fatal_errors: [] } },
      error: null,
    });

    const result = await sendSetupIfNeeded();

    expect(mockSendRequest).toHaveBeenCalledTimes(1);
    expect(mockSendRequest).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/api/fleet/agents/setup', method: 'get' })
    );
    expect(result).toEqual({ data: { isInitialized: true, nonFatalErrors: [] }, error: null });
  });

  it('runs setup again when the last setup run completed with non-fatal errors', async () => {
    mockResponses({
      data: {
        isReady: true,
        setup: {
          status: 'completed',
          non_fatal_errors: [{ name: 'Error', message: 'Failed installing package' }],
        },
      },
      error: null,
    });

    const result = await sendSetupIfNeeded();

    expect(mockSendRequest).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/api/fleet/setup', method: 'post' })
    );
    expect(result).toEqual(setupResponse);
  });

  it.each(['in_progress', 'failed'])('runs setup when the last setup run is %s', async (status) => {
    mockResponses({
      data: { isReady: true, setup: { status, non_fatal_errors: [] } },
      error: null,
    });

    const result = await sendSetupIfNeeded();

    expect(mockSendRequest).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/api/fleet/setup', method: 'post' })
    );
    expect(result).toEqual(setupResponse);
  });

  it('runs setup when the status request fails', async () => {
    mockResponses({ data: null, error: new Error('Not Found') });

    const result = await sendSetupIfNeeded();

    expect(mockSendRequest).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/api/fleet/setup', method: 'post' })
    );
    expect(result).toEqual(setupResponse);
  });

  it('runs setup when the server does not return the setup status', async () => {
    mockResponses({ data: { isReady: true }, error: null });

    await sendSetupIfNeeded();

    expect(mockSendRequest).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/api/fleet/setup', method: 'post' })
    );
  });
});
