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
import type { SSLSettings } from '@kbn/actions-utils';
import { loggerMock } from '@kbn/logging-mocks';
import { actionsConfigMock } from '../../actions_config.mock';
import { request } from '../axios_utils';
import { getEarsEndpointsForProvider, resolveEarsUrl } from './url';
import {
  MAX_EARS_REVOKE_BATCH_SIZE,
  requestEarsRevoke,
  requestEarsRevokeBatch,
} from './request_ears_revoke';

const mockRequest = request as jest.MockedFunction<typeof request>;
const mockGetEarsEndpointsForProvider = getEarsEndpointsForProvider as jest.MockedFunction<
  typeof getEarsEndpointsForProvider
>;
const mockResolveEarsUrl = resolveEarsUrl as jest.MockedFunction<typeof resolveEarsUrl>;

const REVOKE_URL = 'https://ears.example.com/v1/my-provider/oauth/revoke';
const REVOKE_BATCH_URL = 'https://ears.example.com/v1/my-provider/oauth/revoke-batch';

describe('requestEarsRevoke', () => {
  const logger = loggerMock.create();
  const configurationUtilities = actionsConfigMock.create();

  beforeEach(() => {
    jest.clearAllMocks();
    (axios.create as jest.Mock).mockReturnValue({});
    mockGetEarsEndpointsForProvider.mockReturnValue({
      authorizeEndpoint: 'v1/my-provider/oauth/authorize',
      tokenEndpoint: 'v1/my-provider/oauth/token',
      refreshEndpoint: 'v1/my-provider/oauth/refresh',
      revokeEndpoint: 'v1/my-provider/oauth/revoke',
      revokeBatchEndpoint: 'v1/my-provider/oauth/revoke-batch',
    });
    mockResolveEarsUrl.mockReturnValue(REVOKE_URL);
    mockRequest.mockResolvedValue({
      status: 200,
      data: {},
    } as unknown as AxiosResponse);
  });

  it('sends the token to the resolved revoke URL', async () => {
    await requestEarsRevoke('my-provider', logger, { token: 'some-token' }, configurationUtilities);

    expect(mockRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        url: REVOKE_URL,
        method: 'post',
        data: { token: 'some-token' },
      })
    );
  });

  it('does not follow redirects, so the token is never resent to another host', async () => {
    await requestEarsRevoke('my-provider', logger, { token: 'some-token' }, configurationUtilities);

    expect(mockRequest).toHaveBeenCalledWith(expect.objectContaining({ maxRedirects: 0 }));
  });

  it('passes sslOverrides from getEARSSSLSettings to the request call', async () => {
    const sslSettings: SSLSettings = { verificationMode: 'full', cert: Buffer.from('cert') };
    configurationUtilities.getEARSSSLSettings.mockReturnValue(sslSettings);

    await requestEarsRevoke('my-provider', logger, { token: 'some-token' }, configurationUtilities);

    expect(mockRequest).toHaveBeenCalledWith(
      expect.objectContaining({ sslOverrides: sslSettings })
    );
  });

  it('rejects with a catchable error (does not crash) when the configured EARS ssl files cannot be read', async () => {
    configurationUtilities.getEARSSSLSettings.mockImplementationOnce(() => {
      throw new Error("ENOENT: no such file or directory, open '/bad/cert.pem'");
    });

    await expect(
      requestEarsRevoke('my-provider', logger, { token: 'some-token' }, configurationUtilities)
    ).rejects.toThrow("ENOENT: no such file or directory, open '/bad/cert.pem'");

    expect(mockRequest).not.toHaveBeenCalled();
  });

  it('resolves with the EARS request id on a 200 response', async () => {
    mockRequest.mockResolvedValueOnce({
      status: 200,
      data: {},
      headers: { 'x-cloud-request-id': 'req-123' },
    } as unknown as AxiosResponse);

    await expect(
      requestEarsRevoke('my-provider', logger, { token: 'some-token' }, configurationUtilities)
    ).resolves.toEqual({ earsRequestId: 'req-123' });
  });

  it('resolves without a request id when the response has no x-cloud-request-id header', async () => {
    await expect(
      requestEarsRevoke('my-provider', logger, { token: 'some-token' }, configurationUtilities)
    ).resolves.toEqual({ earsRequestId: undefined });
  });

  it('throws when the EARS revoke endpoint returns a non-200 status', async () => {
    mockRequest.mockResolvedValueOnce({
      status: 400,
      data: { error: 'invalid_token' },
    } as unknown as AxiosResponse);

    await expect(
      requestEarsRevoke('my-provider', logger, { token: 'bad-token' }, configurationUtilities)
    ).rejects.toThrow('Failed to revoke token via auth redirect service');
  });

  it('throws an EarsRequestError carrying the status and request id on a non-200 response', async () => {
    mockRequest.mockResolvedValueOnce({
      status: 502,
      data: {},
      headers: { 'x-cloud-request-id': 'req-502' },
    } as unknown as AxiosResponse);

    await expect(
      requestEarsRevoke('my-provider', logger, { token: 'bad-token' }, configurationUtilities)
    ).rejects.toMatchObject({
      name: 'EarsRequestError',
      status: 502,
      earsRequestId: 'req-502',
    });
  });

  it('throws an EarsRequestError that names the EARS URL setting on a redirect', async () => {
    mockRequest.mockResolvedValueOnce({
      status: 307,
      data: '',
      headers: { 'x-cloud-request-id': 'req-307', location: 'https://other.example.com' },
    } as unknown as AxiosResponse);

    await expect(
      requestEarsRevoke('my-provider', logger, { token: 'some-token' }, configurationUtilities)
    ).rejects.toMatchObject({
      name: 'EarsRequestError',
      message:
        'Auth redirect service returned a redirect (HTTP 307). Set xpack.actions.auth.ears.url to an EARS base URL that serves its endpoints without redirecting.',
      status: 307,
      earsRequestId: 'req-307',
    });
  });
});

describe('requestEarsRevokeBatch', () => {
  const logger = loggerMock.create();
  const configurationUtilities = actionsConfigMock.create();

  const okResponse = (
    results: Array<{ index: number; status: string }>,
    headers: Record<string, string> = {}
  ) => ({ status: 200, data: { results }, headers }) as unknown as AxiosResponse;

  beforeEach(() => {
    jest.clearAllMocks();
    (axios.create as jest.Mock).mockReturnValue({});
    mockGetEarsEndpointsForProvider.mockReturnValue({
      authorizeEndpoint: 'v1/my-provider/oauth/authorize',
      tokenEndpoint: 'v1/my-provider/oauth/token',
      refreshEndpoint: 'v1/my-provider/oauth/refresh',
      revokeEndpoint: 'v1/my-provider/oauth/revoke',
      revokeBatchEndpoint: 'v1/my-provider/oauth/revoke-batch',
    });
    mockResolveEarsUrl.mockReturnValue(REVOKE_BATCH_URL);
    mockRequest.mockResolvedValue(okResponse([{ index: 0, status: 'revoked' }]));
  });

  it('sends the tokens to the resolved revoke-batch URL', async () => {
    await requestEarsRevokeBatch(
      'my-provider',
      logger,
      { tokens: ['t-1'] },
      configurationUtilities
    );

    expect(mockResolveEarsUrl).toHaveBeenCalledWith(
      'v1/my-provider/oauth/revoke-batch',
      configurationUtilities.getEarsUrl()
    );
    expect(mockRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        url: REVOKE_BATCH_URL,
        method: 'post',
        data: { tokens: ['t-1'] },
        sslOverrides: configurationUtilities.getEARSSSLSettings(),
      })
    );
  });

  it('does not follow redirects, so the tokens are never resent to another host', async () => {
    await requestEarsRevokeBatch(
      'my-provider',
      logger,
      { tokens: ['t-1'] },
      configurationUtilities
    );

    expect(mockRequest).toHaveBeenCalledWith(expect.objectContaining({ maxRedirects: 0 }));
  });

  it('resolves with the statuses in request order and the EARS request id', async () => {
    mockRequest.mockResolvedValueOnce(
      okResponse(
        [
          { index: 2, status: 'error' },
          { index: 0, status: 'revoked' },
          { index: 1, status: 'not_found' },
        ],
        { 'x-cloud-request-id': 'req-123' }
      )
    );

    await expect(
      requestEarsRevokeBatch(
        'my-provider',
        logger,
        { tokens: ['t-1', 't-2', 't-3'] },
        configurationUtilities
      )
    ).resolves.toEqual({ earsRequestId: 'req-123', statuses: ['revoked', 'not_found', 'error'] });
  });

  it('accepts a full batch of MAX_EARS_REVOKE_BATCH_SIZE tokens', async () => {
    const tokens = Array.from({ length: MAX_EARS_REVOKE_BATCH_SIZE }, (_, i) => `t-${i}`);
    mockRequest.mockResolvedValueOnce(
      okResponse(tokens.map((_, index) => ({ index, status: 'revoked' })))
    );

    const { statuses } = await requestEarsRevokeBatch(
      'my-provider',
      logger,
      { tokens },
      configurationUtilities
    );

    expect(statuses).toHaveLength(MAX_EARS_REVOKE_BATCH_SIZE);
  });

  it.each([
    ['no tokens', 0],
    ['more tokens than EARS accepts', MAX_EARS_REVOKE_BATCH_SIZE + 1],
  ])('rejects without sending a request for %s', async (_, count) => {
    const tokens = Array.from({ length: count }, (__, i) => `t-${i}`);

    await expect(
      requestEarsRevokeBatch('my-provider', logger, { tokens }, configurationUtilities)
    ).rejects.toThrow('A revoke batch must hold between 1 and 100 tokens');

    expect(mockRequest).not.toHaveBeenCalled();
  });

  it('treats a status it does not know as an error', async () => {
    mockRequest.mockResolvedValueOnce(okResponse([{ index: 0, status: 'something_new' }]));

    await expect(
      requestEarsRevokeBatch('my-provider', logger, { tokens: ['t-1'] }, configurationUtilities)
    ).resolves.toEqual({ earsRequestId: undefined, statuses: ['error'] });
  });

  it.each([
    ['fewer results than tokens', [{ index: 0, status: 'revoked' }]],
    [
      'a duplicate index',
      [
        { index: 0, status: 'revoked' },
        { index: 0, status: 'revoked' },
      ],
    ],
    [
      'an out-of-range index',
      [
        { index: 0, status: 'revoked' },
        { index: 2, status: 'revoked' },
      ],
    ],
    [
      'a negative index',
      [
        { index: 0, status: 'revoked' },
        { index: -1, status: 'revoked' },
      ],
    ],
  ])('throws an EarsRequestError for a response with %s', async (_, results) => {
    mockRequest.mockResolvedValueOnce(okResponse(results, { 'x-cloud-request-id': 'req-bad' }));

    await expect(
      requestEarsRevokeBatch(
        'my-provider',
        logger,
        { tokens: ['t-1', 't-2'] },
        configurationUtilities
      )
    ).rejects.toMatchObject({
      name: 'EarsRequestError',
      message: 'Auth redirect service returned an unexpected batch revoke response',
      earsRequestId: 'req-bad',
    });
  });

  it('throws an EarsRequestError for a response with more results than a batch can hold', async () => {
    const results = Array.from({ length: MAX_EARS_REVOKE_BATCH_SIZE + 1 }, (_, index) => ({
      index,
      status: 'revoked',
    }));
    mockRequest.mockResolvedValueOnce(okResponse(results));

    await expect(
      requestEarsRevokeBatch('my-provider', logger, { tokens: ['t-1'] }, configurationUtilities)
    ).rejects.toMatchObject({ name: 'EarsRequestError' });
  });

  it('throws an EarsRequestError for a response with an oversized status', async () => {
    mockRequest.mockResolvedValueOnce(okResponse([{ index: 0, status: 'x'.repeat(1000) }]));

    await expect(
      requestEarsRevokeBatch('my-provider', logger, { tokens: ['t-1'] }, configurationUtilities)
    ).rejects.toMatchObject({ name: 'EarsRequestError' });
  });

  it('allows more time than a single revoke, since EARS revokes the batch token by token', async () => {
    await requestEarsRevokeBatch(
      'my-provider',
      logger,
      { tokens: ['t-1'] },
      configurationUtilities
    );

    expect(mockRequest).toHaveBeenCalledWith(expect.objectContaining({ timeout: 60000 }));
  });

  it('throws an EarsRequestError for a response without a results array', async () => {
    mockRequest.mockResolvedValueOnce({ status: 200, data: {} } as unknown as AxiosResponse);

    await expect(
      requestEarsRevokeBatch('my-provider', logger, { tokens: ['t-1'] }, configurationUtilities)
    ).rejects.toMatchObject({ name: 'EarsRequestError' });
  });

  it.each([400, 404, 500, 502])(
    'throws an EarsRequestError carrying the status and request id on a %s response',
    async (status) => {
      mockRequest.mockResolvedValueOnce({
        status,
        data: {},
        headers: { 'x-cloud-request-id': 'req-fail' },
      } as unknown as AxiosResponse);

      await expect(
        requestEarsRevokeBatch('my-provider', logger, { tokens: ['t-1'] }, configurationUtilities)
      ).rejects.toMatchObject({
        name: 'EarsRequestError',
        message: 'Failed to batch revoke tokens via auth redirect service',
        status,
        earsRequestId: 'req-fail',
      });
    }
  );

  it('throws an EarsRequestError that names the EARS URL setting on a redirect', async () => {
    mockRequest.mockResolvedValueOnce({
      status: 307,
      data: '',
      headers: { 'x-cloud-request-id': 'req-307', location: 'https://other.example.com' },
    } as unknown as AxiosResponse);

    await expect(
      requestEarsRevokeBatch('my-provider', logger, { tokens: ['t-1'] }, configurationUtilities)
    ).rejects.toMatchObject({
      name: 'EarsRequestError',
      status: 307,
      earsRequestId: 'req-307',
    });
  });

  it('never logs the tokens', async () => {
    mockRequest.mockResolvedValueOnce({
      status: 500,
      data: { error: 'boom' },
    } as unknown as AxiosResponse);

    await expect(
      requestEarsRevokeBatch(
        'my-provider',
        logger,
        { tokens: ['secret-token-1'] },
        configurationUtilities
      )
    ).rejects.toThrow();

    expect(JSON.stringify((logger.debug as jest.Mock).mock.calls)).not.toContain('secret-token-1');
    expect(JSON.stringify((logger.warn as jest.Mock).mock.calls)).not.toContain('secret-token-1');
  });
});
