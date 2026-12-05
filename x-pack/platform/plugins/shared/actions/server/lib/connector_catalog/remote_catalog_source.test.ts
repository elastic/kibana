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
import { createRemoteCatalogSource } from './remote_catalog_source';

jest.mock('../axios_utils', () => ({
  ...jest.requireActual('../axios_utils'),
  request: jest.fn(),
}));

const root = 'https://catalog.test/connectors';
const sha256 = 'a'.repeat(64);
const definition = {
  id: '.example',
  version: '1.0',
  path: 'example.yaml',
  contentHash: `sha256:${sha256}`,
};
const asset = { sha256, path: 'icons/example.svg' };

describe('createRemoteCatalogSource', () => {
  const configurationUtilities = actionsConfigMock.create();
  const logger = loggingSystemMock.createLogger();
  const getSource = (url = root) =>
    createRemoteCatalogSource({
      url,
      timeoutMs: 1000,
      maxResponseBytes: 12345,
      configurationUtilities,
      logger,
    });
  const requestMock = jest.mocked(request);

  beforeEach(() => requestMock.mockReset());

  it.each([root, `${root}/`, `${root}///`])('fetches the manifest under %s', async (url) => {
    requestMock.mockResolvedValue(createAxiosResponse({ data: Buffer.from('{"name":"café"}') }));

    await expect(getSource(url).getManifest()).resolves.toBe('{"name":"café"}');
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        url: `${root}/manifest.json`,
        responseType: 'arraybuffer',
        maxContentLength: 12345,
        maxRedirects: 0,
        timeout: 1000,
        configurationUtilities,
        logger,
      })
    );
  });

  it('resolves definition and asset paths under the catalog root and reads their bytes', async () => {
    const bytes = Buffer.from([0, 0xff]);
    requestMock
      .mockResolvedValueOnce(createAxiosResponse({ data: Buffer.from('id: .example') }))
      .mockResolvedValueOnce(createAxiosResponse({ data: bytes }));
    const source = getSource();

    await expect(source.getDefinition(definition)).resolves.toBe('id: .example');
    await expect(source.getAsset(asset)).resolves.toEqual(bytes);
    expect(requestMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ url: `${root}/${definition.path}` })
    );
    expect(requestMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ url: `${root}/${asset.path}` })
    );
    expect(requestMock.mock.calls[0][0].axios).toBe(requestMock.mock.calls[1][0].axios);
  });

  it.each([
    '../example.yaml',
    '/connectors-other/example.yaml',
    'https://other.test/connectors/example.yaml',
  ])('rejects a path outside the catalog root: %s', async (path) => {
    await expect(getSource().getDefinition({ ...definition, path })).rejects.toThrow(
      'outside the catalog root'
    );
    expect(requestMock).not.toHaveBeenCalled();
  });

  it('passes a request signal that aborts with the caller signal', async () => {
    const { promise, reject } = Promise.withResolvers<ReturnType<typeof createAxiosResponse>>();
    requestMock.mockImplementation(({ signal }) => {
      signal?.addEventListener?.('abort', () => reject(new Error('aborted')), { once: true });
      return promise;
    });
    const controller = new AbortController();

    const result = getSource().getManifest({ signal: controller.signal });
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

    await expect(getSource().getDefinition(definition)).rejects.toThrow(/example\.yaml.*HTTP 404/);
  });
});
