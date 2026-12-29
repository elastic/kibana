/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFile } from 'fs/promises';

import type { DeepPartial } from 'utility-types';

import type { FleetConfigType } from '../../config';

import {
  getAvailableVersions,
  getLatestAgentAvailableDockerImageVersion,
  getLatestAvailableAgentVersion,
} from './versions';

let mockKibanaVersion = '300.0.0';
let mockConfig: DeepPartial<FleetConfigType> = {};

const { loggerMock } = jest.requireActual('@kbn/logging-mocks');
const mockLogger = loggerMock.create();

jest.mock('../app_context', () => {
  return {
    appContextService: {
      getLogger: () => mockLogger,
      getKibanaVersion: () => mockKibanaVersion,
      getConfig: () => mockConfig,
    },
  };
});

jest.mock('fs/promises');

const mockedReadFile = readFile as jest.MockedFunction<typeof readFile>;
const mockedFetch = jest.spyOn(global, 'fetch');

const emptyResponse = {
  status: 200,
  text: jest.fn().mockResolvedValue(JSON.stringify({})),
} as any;

beforeEach(() => {
  mockedReadFile.mockReset();
  mockedFetch.mockReset();
  loggerMock.clear(mockLogger);
});

describe('getLatestAvailableAgentVersion', () => {
  it('should return latest available version when aligned with kibana version', async () => {
    mockKibanaVersion = '8.13.0';
    mockedReadFile.mockResolvedValue(`["8.13.0", "8.12.2", "8.12.1", "8.12.0"]`);
    mockedFetch.mockResolvedValueOnce({
      status: 200,
      text: jest.fn().mockResolvedValue(
        JSON.stringify([
          [
            {
              title: 'Elastic Agent 8.13.0',
              version_number: '8.13.0',
            },
            {
              title: 'Elastic Agent 8.12.2',
              version_number: '8.12.2',
            },
            {
              title: 'Elastic Agent 8.12.1',
              version_number: '8.12.1',
            },
            {
              title: 'Elastic Agent 8.12.0',
              version_number: '8.12.0',
            },
          ],
        ])
      ),
    } as any);

    const res = await getLatestAvailableAgentVersion({ ignoreCache: true });

    expect(res).toEqual('8.13.0');
  });

  it('should return kibana version when kibana version is newer than latest available and API results are empty', async () => {
    mockKibanaVersion = '8.14.0';
    mockedReadFile.mockResolvedValue(`["8.13.0", "8.12.2", "8.12.1", "8.12.0"]`);
    mockedFetch.mockResolvedValueOnce(emptyResponse);

    const res = await getLatestAvailableAgentVersion({ ignoreCache: true });

    expect(res).toEqual('8.14.0');
  });

  it('should return latest compatible version when kibana version is older than latest available', async () => {
    mockKibanaVersion = '8.12.2';
    mockedReadFile.mockResolvedValue(`["8.13.0", "8.12.2", "8.12.1", "8.12.0"]`);
    mockedFetch.mockResolvedValueOnce({
      status: 200,
      text: jest.fn().mockResolvedValue(
        JSON.stringify([
          [
            {
              title: 'Elastic Agent 8.13.0',
              version_number: '8.13.0',
            },
            {
              title: 'Elastic Agent 8.12.2',
              version_number: '8.12.2',
            },
            {
              title: 'Elastic Agent 8.12.1',
              version_number: '8.12.1',
            },
            {
              title: 'Elastic Agent 8.12.0',
              version_number: '8.12.0',
            },
          ],
        ])
      ),
    } as any);

    const res = await getLatestAvailableAgentVersion({ ignoreCache: true });

    expect(res).toEqual('8.12.2');
  });

  it('should return latest build compatible version when kibana version is older than latest available', async () => {
    mockKibanaVersion = '8.12.2';
    mockedReadFile.mockResolvedValue(
      `["8.13.0", "8.12.2+build20240501", "8.12.2+build20240501", "8.12.2",  "8.12.1", "8.12.0"]`
    );
    mockedFetch.mockResolvedValueOnce({
      status: 200,
      text: jest.fn().mockResolvedValue(
        JSON.stringify([
          [
            {
              title: 'Elastic Agent 8.13.0',
              version_number: '8.13.0',
            },
            {
              title: 'Elastic Agent 8.12.2',
              version_number: '8.12.2',
            },
            {
              title: 'Elastic Agent 8.12.1',
              version_number: '8.12.1',
            },
            {
              title: 'Elastic Agent 8.12.0',
              version_number: '8.12.0',
            },
          ],
        ])
      ),
    } as any);

    const res = await getLatestAvailableAgentVersion({ ignoreCache: true });

    expect(res).toEqual('8.12.2+build20240501');
  });

  it('should return the release of the same patch when kibana is a snapshot', async () => {
    mockKibanaVersion = '9.4.2-SNAPSHOT';
    mockedReadFile.mockResolvedValue(`["9.4.2", "9.4.1"]`);
    mockedFetch.mockResolvedValueOnce({
      status: 200,
      text: jest.fn().mockResolvedValue(
        JSON.stringify([
          [
            { title: 'Elastic Agent 9.4.2', version_number: '9.4.2' },
            { title: 'Elastic Agent 9.4.1', version_number: '9.4.1' },
          ],
        ])
      ),
    } as any);

    const res = await getLatestAvailableAgentVersion({ ignoreCache: true });

    expect(res).toEqual('9.4.2');
  });
});

describe('getLatestAgentAvailableDockerImageVersion', () => {
  it('should return latest available docker image version with + replaced by .', async () => {
    mockKibanaVersion = '8.12.2';
    mockedReadFile.mockResolvedValue(
      `["8.13.0", "8.12.2+build20240501", "8.12.2+build20240501", "8.12.2",  "8.12.1", "8.12.0"]`
    );
    mockedFetch.mockResolvedValueOnce({
      status: 200,
      text: jest.fn().mockResolvedValue(
        JSON.stringify([
          [
            {
              title: 'Elastic Agent 8.13.0',
              version_number: '8.13.0',
            },
            {
              title: 'Elastic Agent 8.12.2',
              version_number: '8.12.2',
            },
            {
              title: 'Elastic Agent 8.12.1',
              version_number: '8.12.1',
            },
            {
              title: 'Elastic Agent 8.12.0',
              version_number: '8.12.0',
            },
          ],
        ])
      ),
    } as any);

    const res = await getLatestAgentAvailableDockerImageVersion({ ignoreCache: true });

    expect(res).toEqual('8.12.2.build20240501');
  });
});

describe('getAvailableVersions', () => {
  beforeEach(() => {
    mockedReadFile.mockReset();
    mockedFetch.mockReset();
  });

  it('should return available version and filter version < 7.17', async () => {
    mockKibanaVersion = '300.0.0';
    mockedReadFile.mockResolvedValue(`["8.1.0", "8.0.0", "7.17.0", "7.16.0"]`);
    mockedFetch.mockResolvedValueOnce(emptyResponse);

    const res = await getAvailableVersions({ includeCurrentVersion: true, ignoreCache: true });

    expect(res).toEqual(['300.0.0', '8.1.0', '8.0.0', '7.17.0']);
  });

  it('should not strip -SNAPSHOT from kibana version', async () => {
    mockKibanaVersion = '300.0.0-SNAPSHOT';
    mockedReadFile.mockResolvedValue(`["8.1.0", "8.0.0", "7.17.0", "7.16.0"]`);
    mockedFetch.mockResolvedValueOnce(emptyResponse);

    const res = await getAvailableVersions({ includeCurrentVersion: true, ignoreCache: true });
    expect(res).toEqual(['300.0.0-SNAPSHOT', '8.1.0', '8.0.0', '7.17.0']);
  });

  it('should not include the current version if includeCurrentVersion is not set', async () => {
    mockKibanaVersion = '300.0.0-SNAPSHOT';
    mockConfig = {
      internal: {
        onlyAllowAgentUpgradeToKnownVersions: true,
      },
    };
    mockedReadFile.mockResolvedValue(`["8.1.0", "8.0.0", "7.17.0", "7.16.0"]`);
    mockedFetch.mockResolvedValueOnce(emptyResponse);

    const res = await getAvailableVersions({ ignoreCache: true });

    expect(res).toEqual(['8.1.0', '8.0.0', '7.17.0']);
  });

  it('should not include the current version if includeCurrentVersion = false', async () => {
    mockKibanaVersion = '300.0.0-SNAPSHOT';
    mockedReadFile.mockResolvedValue(`["8.1.0", "8.0.0", "7.17.0", "7.16.0"]`);
    mockedFetch.mockResolvedValueOnce(emptyResponse);

    const res = await getAvailableVersions({ includeCurrentVersion: false, ignoreCache: true });

    expect(res).toEqual(['8.1.0', '8.0.0', '7.17.0']);
  });

  it('should return kibana version only if cannot read versions', async () => {
    mockKibanaVersion = '300.0.0';
    mockConfig = {
      internal: {
        onlyAllowAgentUpgradeToKnownVersions: false,
      },
    };
    mockedReadFile.mockRejectedValue({ code: 'ENOENT' });
    mockedFetch.mockResolvedValueOnce(emptyResponse);

    const res = await getAvailableVersions({ ignoreCache: true });

    expect(res).toEqual(['300.0.0']);
  });

  it('should include versions returned from product_versions API', async () => {
    mockKibanaVersion = '300.0.0';
    mockedReadFile.mockResolvedValue(`["8.1.0", "8.0.0", "7.17.0", "7.16.0"]`);
    mockedFetch.mockResolvedValueOnce({
      status: 200,
      text: jest.fn().mockResolvedValue(
        JSON.stringify([
          [
            {
              title: 'Elastic Agent 8.1.0',
              version_number: '8.1.0',
            },
            {
              title: 'Elastic Agent 8.10.0',
              version_number: '8.10.0',
            },
            {
              title: 'Elastic Agent 8.9.2',
              version_number: '8.9.2',
            },
            ,
          ],
        ])
      ),
    } as any);

    const res = await getAvailableVersions({ ignoreCache: true });

    // Should sort, uniquify and filter out versions < 7.17
    expect(res).toEqual(['8.10.0', '8.9.2', '8.1.0', '8.0.0', '7.17.0']);
  });

  it('should filter out rc and beta versions', async () => {
    mockKibanaVersion = '300.0.0';
    mockedReadFile.mockResolvedValue(`["8.1.0", "8.0.0", "7.17.0", "7.16.0"]`);
    mockedFetch.mockResolvedValueOnce({
      status: 200,
      text: jest.fn().mockResolvedValue(
        JSON.stringify([
          [
            {
              title: 'Elastic Agent 9.0.0',
              version_number: '9.0.0-rc1',
            },
            {
              title: 'Elastic Agent 8.0.0',
              version_number: '8.0.0-rc2',
            },
            {
              title: 'Elastic Agent 8.0.0',
              version_number: '8.0.0-beta1',
            },
            {
              title: 'Elastic Agent 8.0.0',
              version_number: '8.0.0-alpha1',
            },
            {
              title: 'Elastic Agent 8.0.0',
              version_number: '8.0.0-unkown',
            },
          ],
        ])
      ),
    } as any);

    const res = await getAvailableVersions({ ignoreCache: true });

    // Should sort, uniquify and filter out versions < 7.17
    expect(res).toEqual(['8.1.0', '8.0.0', '7.17.0']);
  });

  it('should include build version', async () => {
    mockKibanaVersion = '300.0.0';
    mockedReadFile.mockResolvedValue(`["8.1.0", "8.0.0", "7.17.0", "7.16.0"]`);
    mockedFetch.mockResolvedValueOnce({
      status: 200,
      text: jest.fn().mockResolvedValue(
        JSON.stringify([
          [
            {
              title: 'Elastic Agent 8.1.0',
              version_number: '8.1.0',
            },
            {
              title: 'Elastic Agent 8.10.0',
              version_number: '8.10.0',
            },
            {
              title: 'Elastic Agent 8.10.0',
              version_number: '8.10.0+build202407291657',
            },
            {
              title: 'Elastic Agent 8.9.2',
              version_number: '8.9.2',
            },
            {
              title: 'Elastic Agent 8.9.2',
              version_number: '8.9.2',
            },
            ,
          ],
        ])
      ),
    } as any);

    const res = await getAvailableVersions({ ignoreCache: true });

    // Should sort, uniquify and filter out versions < 7.17
    expect(res).toEqual([
      '8.10.0',
      '8.10.0+build202407291657',
      '8.9.2',
      '8.1.0',
      '8.0.0',
      '7.17.0',
    ]);
  });

  it('should cache results', async () => {
    mockKibanaVersion = '9.0.0';
    mockedReadFile.mockResolvedValue(`["8.1.0", "8.0.0", "7.17.0", "7.16.0"]`);
    mockedFetch.mockResolvedValueOnce({
      status: 200,
      text: jest.fn().mockResolvedValue(
        JSON.stringify([
          [
            {
              title: 'Elastic Agent 8.1.0',
              version_number: '8.1.0',
            },
            {
              title: 'Elastic Agent 8.10.0',
              version_number: '8.10.0',
            },
            {
              title: 'Elastic Agent 8.9.2',
              version_number: '8.9.2',
            },
            ,
          ],
        ])
      ),
    } as any);

    await getAvailableVersions();

    mockedFetch.mockResolvedValueOnce({
      status: 200,
      text: jest.fn().mockResolvedValue(
        JSON.stringify([
          [
            {
              title: 'Elastic Agent 300.0.0',
              version_number: '300.0.0',
            },
          ],
        ])
      ),
    } as any);

    const res2 = await getAvailableVersions();

    expect(mockedFetch).toHaveBeenCalledTimes(1);
    expect(res2).not.toContain('300.0.0');
  });

  it('should gracefully handle 400 errors when fetching from product versions API', async () => {
    mockKibanaVersion = '300.0.0';
    mockedReadFile.mockResolvedValue(`["8.1.0", "8.0.0", "7.17.0", "7.16.0"]`);
    mockedFetch.mockResolvedValue({
      status: 400,
      text: 'Bad request',
    } as any);

    const res = await getAvailableVersions({ ignoreCache: true });

    // Should sort, uniquify and filter out versions < 7.17
    expect(res).toEqual(['300.0.0', '8.1.0', '8.0.0', '7.17.0']);
  });

  it('should gracefully handle network errors when fetching from product versions API', async () => {
    mockKibanaVersion = '300.0.0';
    mockedReadFile.mockResolvedValue(`["8.1.0", "8.0.0", "7.17.0", "7.16.0"]`);
    mockedFetch.mockRejectedValue('ECONNREFUSED');

    const res = await getAvailableVersions({ ignoreCache: true });

    // Should sort, uniquify and filter out versions < 7.17
    expect(res).toEqual(['300.0.0', '8.1.0', '8.0.0', '7.17.0']);
  });

  it('should retry once when fetch rejects with a network failure', async () => {
    mockKibanaVersion = '300.0.0';
    mockedReadFile.mockResolvedValue(`["8.1.0", "8.0.0", "7.17.0", "7.16.0"]`);
    mockedFetch
      .mockRejectedValueOnce(new TypeError('fetch failed', { cause: new Error('ECONNRESET') }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify([[{ title: 'Elastic Agent 8.2.0', version_number: '8.2.0' }]]))
      );

    const res = await getAvailableVersions({ ignoreCache: true });

    expect(mockedFetch).toHaveBeenCalledTimes(2);
    expect(res).toContain('8.2.0');
  });

  it('should not fetch from product versions API when air-gapped config is set', async () => {
    mockKibanaVersion = '300.0.0';
    mockedReadFile.mockResolvedValue(`["8.1.0", "8.0.0", "7.17.0", "7.16.0"]`);

    mockConfig = { isAirGapped: true };
    const res = await getAvailableVersions({ ignoreCache: true });

    expect(res).toEqual(['300.0.0', '8.1.0', '8.0.0', '7.17.0']);
    expect(mockedFetch).not.toHaveBeenCalled();
  });

  it('should filter out versions higher than kibana version but allow patch versions', async () => {
    mockKibanaVersion = '8.10.2';
    mockConfig = {};

    // Include patch versions both higher and lower than kibana version
    mockedReadFile.mockResolvedValue(`["8.10.4", "8.10.2", "8.10.1", "8.9.0", "7.17.0"]`);
    mockedFetch.mockResolvedValueOnce({
      status: 200,
      text: jest.fn().mockResolvedValue(
        JSON.stringify([
          [
            {
              title: 'Elastic Agent 8.11.0', // Should be filtered (minor version higher)
              version_number: '8.11.0',
            },
            {
              title: 'Elastic Agent 8.10.3', // Should be included (patch version higher)
              version_number: '8.10.3',
            },
            {
              title: 'Elastic Agent 9.0.0', // Should be filtered (major version higher)
              version_number: '9.0.0',
            },
          ],
        ])
      ),
    } as any);

    const res = await getAvailableVersions({ ignoreCache: true });

    // Should include patch versions but filter out minor/major versions higher than kibana
    expect(res).toEqual(['8.10.4', '8.10.3', '8.10.2', '8.10.1', '8.9.0', '7.17.0']);
  });

  it('should include double-digit patch versions higher than kibana version', async () => {
    mockKibanaVersion = '9.4.2';
    mockConfig = {};

    mockedReadFile.mockResolvedValue(`["9.4.2", "9.4.1", "9.3.0"]`);
    mockedFetch.mockResolvedValueOnce({
      status: 200,
      text: jest.fn().mockResolvedValue(
        JSON.stringify([
          [
            { title: 'Elastic Agent 9.4.10', version_number: '9.4.10' },
            { title: 'Elastic Agent 9.4.9', version_number: '9.4.9' },
          ],
        ])
      ),
    } as any);

    const res = await getAvailableVersions({ ignoreCache: true });

    expect(res).toEqual(['9.4.10', '9.4.9', '9.4.2', '9.4.1', '9.3.0']);
  });

  it('should include the release of the same patch when kibana is a snapshot', async () => {
    mockKibanaVersion = '9.4.2-SNAPSHOT';
    mockConfig = {};

    mockedReadFile.mockResolvedValue(`["9.4.1"]`);
    mockedFetch.mockResolvedValueOnce({
      status: 200,
      text: jest.fn().mockResolvedValue(
        JSON.stringify([
          [
            { title: 'Elastic Agent 9.5.0', version_number: '9.5.0' },
            { title: 'Elastic Agent 9.4.3', version_number: '9.4.3' },
            { title: 'Elastic Agent 9.4.2', version_number: '9.4.2' },
          ],
        ])
      ),
    } as any);

    const res = await getAvailableVersions({ ignoreCache: true });

    expect(res).toEqual(['9.4.3', '9.4.2', '9.4.1']);
  });

  it('should filter out versions higher than kibana version in air-gapped environments', async () => {
    mockKibanaVersion = '8.10.2';
    mockConfig = { isAirGapped: true };

    // In air-gapped mode, only file data is used (no API calls)
    mockedReadFile.mockResolvedValue(`["8.11.0", "8.10.4", "8.10.2", "8.10.1", "8.9.0", "7.17.0"]`);

    // add in the api call just to make sure it doesnt contain anything on return
    mockedFetch.mockResolvedValueOnce({
      status: 200,
      text: jest.fn().mockResolvedValue(
        JSON.stringify([
          [
            {
              title: 'Elastic Agent 8.11.0', // Should be filtered (minor version higher)
              version_number: '8.11.0',
            },
            {
              title: 'Elastic Agent 8.10.3', // Should be included (patch version higher), but since airgapped, it actually shouldnt
              version_number: '8.10.3',
            },
            {
              title: 'Elastic Agent 9.0.0', // Should be filtered (major version higher)
              version_number: '9.0.0',
            },
          ],
        ])
      ),
    } as any);

    const res = await getAvailableVersions({ ignoreCache: true });

    // Should include patch versions (8.10.4) but filter out minor versions (8.11.0)
    // No API data should be included since air-gapped
    expect(res).toEqual(['8.10.2', '8.10.4', '8.10.1', '8.9.0', '7.17.0']);
    expect(mockedFetch).not.toHaveBeenCalled(); // Verify no API call was made
  });

  it('should fall back to disk versions and log a warning when the fetch times out (AbortError)', async () => {
    mockKibanaVersion = '300.0.0';
    mockConfig = { productVersionsApiTimeoutMs: 1000 };
    mockedReadFile.mockResolvedValue(`["8.1.0", "8.0.0", "7.17.0"]`);

    const abortError = Object.assign(new Error('The operation was aborted'), {
      name: 'AbortError',
    });
    mockedFetch.mockRejectedValue(abortError);

    const res = await getAvailableVersions({ ignoreCache: true });

    expect(res).toEqual(['300.0.0', '8.1.0', '8.0.0', '7.17.0']);
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Timed out fetching available agent versions')
    );
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('xpack.fleet.isAirGapped: true')
    );
  });

  it('should fall back to disk versions and log a warning when the fetch times out (TimeoutError)', async () => {
    mockKibanaVersion = '300.0.0';
    mockConfig = { productVersionsApiTimeoutMs: 1000 };
    mockedReadFile.mockResolvedValue(`["8.1.0", "8.0.0", "7.17.0"]`);

    const timeoutError = Object.assign(new Error('The operation timed out'), {
      name: 'TimeoutError',
    });
    mockedFetch.mockRejectedValue(timeoutError);

    const res = await getAvailableVersions({ ignoreCache: true });

    expect(res).toEqual(['300.0.0', '8.1.0', '8.0.0', '7.17.0']);
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Timed out fetching available agent versions')
    );
  });

  it('should fall back to disk versions when the response body stalls after the headers arrive', async () => {
    mockKibanaVersion = '300.0.0';
    mockConfig = { productVersionsApiTimeoutMs: 10 };
    mockedReadFile.mockResolvedValue(`["8.1.0", "8.0.0"]`);

    mockedFetch.mockImplementation((_url, init) => {
      const { signal } = init as { signal: AbortSignal };

      return Promise.resolve({
        status: 200,
        // A body that never arrives: it only settles once the abort signal fires.
        text: () =>
          new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () =>
              reject(
                Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' })
              )
            );
          }),
      } as any);
    });

    const res = await getAvailableVersions({ ignoreCache: true });

    expect(res).toEqual(['300.0.0', '8.1.0', '8.0.0']);
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Timed out fetching available agent versions')
    );
  });

  it('should honour productVersionsApiTimeoutMs config when set', async () => {
    mockKibanaVersion = '300.0.0';
    mockConfig = { productVersionsApiTimeoutMs: 5000 };
    mockedReadFile.mockResolvedValue(`["8.1.0"]`);

    const abortError = Object.assign(new Error('The operation was aborted'), {
      name: 'AbortError',
    });
    mockedFetch.mockRejectedValue(abortError);

    const res = await getAvailableVersions({ ignoreCache: true });

    expect(res).toEqual(['300.0.0', '8.1.0']);
    expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('5000ms'));
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('xpack.fleet.productVersionsApiTimeoutMs')
    );
  });

  it('should fall back to disk versions when the response body read stalls', async () => {
    mockKibanaVersion = '300.0.0';
    mockConfig = { productVersionsApiTimeoutMs: 50 };
    mockedReadFile.mockResolvedValue(`["8.1.0"]`);

    // Headers arrive, then the body never streams. Only the fetch timeout can end this read.
    mockedFetch.mockImplementation((_url, requestOptions) => {
      const { signal } = requestOptions as { signal: AbortSignal };
      return Promise.resolve({
        status: 200,
        text: () =>
          new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () =>
              reject(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }))
            );
          }),
      } as any);
    });

    const res = await getAvailableVersions({ ignoreCache: true });

    expect(res).toEqual(['300.0.0', '8.1.0']);
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Timed out fetching available agent versions')
    );
  });
});
