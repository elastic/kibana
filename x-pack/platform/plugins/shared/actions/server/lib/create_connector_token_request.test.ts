/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import axios from 'axios';
import type { AxiosAdapter } from 'axios';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { actionsConfigMock } from '../actions_config.mock';
import { createConnectorTokenRequest } from './create_connector_token_request';

const logger = loggingSystemMock.createLogger();
const adapter = jest.fn<ReturnType<AxiosAdapter>, Parameters<AxiosAdapter>>();
const tokenUrl = 'https://token.example.com/oauth/token';

beforeEach(() => {
  adapter.mockReset();
  const client = axios.create({ adapter });
  jest.spyOn(axios, 'create').mockReturnValue(client);
});

afterEach(() => {
  jest.restoreAllMocks();
});

it('applies the Actions HTTP policy to a form-encoded token request', async () => {
  const config = actionsConfigMock.create();
  config.getResponseSettings.mockReturnValue({ timeout: 1234, maxContentLength: 5678 });
  const { signal } = new AbortController();
  const response = { status: 200, data: { access_token: 'test-token' } };
  adapter.mockImplementation(async (requestConfig) => ({
    ...response,
    config: requestConfig,
    headers: {},
    statusText: 'OK',
  }));

  const requestToken = createConnectorTokenRequest(config, logger, signal);
  await expect(
    requestToken(tokenUrl, new URLSearchParams({ assertion: 'test+assertion' }))
  ).resolves.toEqual(response);

  expect(config.ensureUriAllowed).toHaveBeenCalledWith(tokenUrl);
  expect(config.getProxySettings).toHaveBeenCalledTimes(1);
  expect(config.getSSLSettings).toHaveBeenCalledTimes(1);
  expect(config.getCustomHostSettings).toHaveBeenCalledWith(tokenUrl);
  expect(adapter).toHaveBeenCalledWith(
    expect.objectContaining({
      url: tokenUrl,
      method: 'post',
      data: 'assertion=test%2Bassertion',
      headers: expect.objectContaining({
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      }),
      maxRedirects: 0,
      maxContentLength: 5678,
      timeout: 1234,
      proxy: false,
      signal,
    })
  );
});

it('rejects disallowed endpoints before sending a request', async () => {
  const config = actionsConfigMock.create();
  config.ensureUriAllowed.mockImplementation(() => {
    throw new Error('Host is not allowed');
  });

  const requestToken = createConnectorTokenRequest(config, logger);
  await expect(requestToken(tokenUrl, new URLSearchParams())).rejects.toThrow(
    'Host is not allowed'
  );
  expect(adapter).not.toHaveBeenCalled();
});
