/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

jest.mock('axios');
jest.mock('../axios_utils');
jest.mock('./url');

import axios from 'axios';
import type { AxiosResponse } from 'axios';
import { loggerMock } from '@kbn/logging-mocks';
import { actionsConfigMock } from '../../actions_config.mock';
import { request } from '../axios_utils';
import { getEarsEndpointsForProvider, resolveEarsUrl } from './url';
import { getEarsRedirectError } from './ears_redirect_error';
import { requestEarsToken } from './request_ears_token';
import { requestEarsRefreshToken } from './request_ears_refresh_token';

const mockRequest = request as jest.MockedFunction<typeof request>;
const mockGetEarsEndpointsForProvider = getEarsEndpointsForProvider as jest.MockedFunction<
  typeof getEarsEndpointsForProvider
>;
const mockResolveEarsUrl = resolveEarsUrl as jest.MockedFunction<typeof resolveEarsUrl>;

const REDIRECT_MESSAGE =
  'Auth redirect service returned a redirect (HTTP 307). Set xpack.actions.auth.ears.url to an EARS base URL that serves its endpoints without redirecting.';

describe('getEarsRedirectError', () => {
  test.each([301, 302, 307, 308])('returns an error for HTTP %s', (status) => {
    expect(getEarsRedirectError(status)?.message).toContain(`(HTTP ${status})`);
  });

  test.each([200, 400, 500])('returns undefined for HTTP %s', (status) => {
    expect(getEarsRedirectError(status)).toBeUndefined();
  });
});

describe('EARS token requests', () => {
  const logger = loggerMock.create();
  const configurationUtilities = actionsConfigMock.create();

  const calls = [
    [
      'requestEarsToken',
      () =>
        requestEarsToken(
          'my-provider',
          logger,
          { code: 'auth-code', pkceVerifier: 'pkce-verifier' },
          configurationUtilities
        ),
    ],
    [
      'requestEarsRefreshToken',
      () =>
        requestEarsRefreshToken(
          'my-provider',
          logger,
          { refreshToken: 'refresh-token' },
          configurationUtilities
        ),
    ],
  ] as const;

  beforeEach(() => {
    jest.clearAllMocks();
    (axios.create as jest.Mock).mockReturnValue({});
    mockGetEarsEndpointsForProvider.mockReturnValue({
      authorizeEndpoint: 'v1/my-provider/oauth/authorize',
      tokenEndpoint: 'v1/my-provider/oauth/token',
      refreshEndpoint: 'v1/my-provider/oauth/refresh',
    });
    mockResolveEarsUrl.mockReturnValue('https://ears.example.com/v1/my-provider/oauth/token');
  });

  test.each(calls)('%s does not follow redirects', async (_name, call) => {
    mockRequest.mockResolvedValueOnce({
      status: 200,
      data: { access_token: 'access-token', token_type: 'Bearer' },
    } as unknown as AxiosResponse);

    await call();

    expect(mockRequest).toHaveBeenCalledWith(expect.objectContaining({ maxRedirects: 0 }));
  });

  test.each(calls)(
    '%s throws an error naming the EARS URL setting on a redirect',
    async (_name, call) => {
      mockRequest.mockResolvedValueOnce({
        status: 307,
        data: '',
        headers: { location: 'https://other.example.com' },
      } as unknown as AxiosResponse);

      await expect(call()).rejects.toThrow(REDIRECT_MESSAGE);
      expect(logger.warn).toHaveBeenCalledWith(REDIRECT_MESSAGE);
    }
  );
});
