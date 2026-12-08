/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AxiosError } from 'axios';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { actionsConfigMock } from '../../actions_config.mock';
import { createAxiosResponse, request } from '../axios_utils';
import { createCatalogHttpClient, createCatalogRegistryReader } from './catalog_http_client';

jest.mock('../axios_utils', () => ({
  ...jest.requireActual('../axios_utils'),
  request: jest.fn(),
}));

const url = new URL('https://epr.test/epr/example.zip');

describe('createCatalogHttpClient', () => {
  const configurationUtilities = actionsConfigMock.create();
  const logger = loggingSystemMock.createLogger();
  const getClient = () =>
    createCatalogHttpClient({
      timeoutMs: 1000,
      maxResponseBytes: 12345,
      configurationUtilities,
      logger,
    });
  const requestMock = jest.mocked(request);

  beforeEach(() => requestMock.mockReset());

  it('requests the URL with the catalog limits and returns the bytes', async () => {
    const bytes = Buffer.from([0, 0xff]);
    requestMock.mockResolvedValue(createAxiosResponse({ data: bytes }));

    await expect(getClient().get(url)).resolves.toEqual(bytes);
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        url: url.href,
        responseType: 'arraybuffer',
        maxContentLength: 12345,
        maxRedirects: 0,
        timeout: 1000,
        configurationUtilities,
        logger,
      })
    );
  });

  it('passes a request signal that aborts with the caller signal', async () => {
    const { promise, reject } = Promise.withResolvers<ReturnType<typeof createAxiosResponse>>();
    requestMock.mockImplementation(({ signal }) => {
      signal?.addEventListener?.('abort', () => reject(new Error('aborted')), { once: true });
      return promise;
    });
    const controller = new AbortController();

    const result = getClient().get(url, { signal: controller.signal });
    const [{ signal }] = requestMock.mock.calls[0];
    expect(signal?.aborted).toBe(false);
    controller.abort();
    expect(signal?.aborted).toBe(true);
    await expect(result).rejects.toThrow('aborted');
  });

  it('names the file and HTTP status when the server rejects the request', async () => {
    requestMock.mockRejectedValue(
      new AxiosError(
        'Not found',
        undefined,
        undefined,
        undefined,
        createAxiosResponse({ status: 404 })
      )
    );

    await expect(getClient().get(url)).rejects.toThrow(
      /request to "\/epr\/example\.zip" failed: HTTP 404/
    );
  });
});

describe('createCatalogRegistryReader', () => {
  const configurationUtilities = actionsConfigMock.create();
  const logger = loggingSystemMock.createLogger();
  const requestMock = jest.mocked(request);

  beforeEach(() => requestMock.mockReset());

  it('reads a registry URL through the catalog client, with its limits and the caller signal', async () => {
    const bytes = Buffer.from('[]');
    requestMock.mockResolvedValue(createAxiosResponse({ data: bytes }));
    const read = createCatalogRegistryReader({
      timeoutMs: 1000,
      maxResponseBytes: 12345,
      configurationUtilities,
      logger,
    });

    await expect(
      read('https://epr.test/search?package=kibana_connector_specs', {
        signal: new AbortController().signal,
      })
    ).resolves.toEqual(bytes);
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://epr.test/search?package=kibana_connector_specs',
        maxContentLength: 12345,
        maxRedirects: 0,
        timeout: 1000,
        configurationUtilities,
      })
    );
  });

  it('rejects what is not a URL before any request', async () => {
    const read = createCatalogRegistryReader({
      timeoutMs: 1000,
      maxResponseBytes: 12345,
      configurationUtilities,
      logger,
    });

    await expect(read('not a url')).rejects.toThrow();
    expect(requestMock).not.toHaveBeenCalled();
  });
});
