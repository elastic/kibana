/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Server } from '@hapi/hapi';
import { duration } from 'moment';
import { URL } from 'url';
import type { MockedLogger } from '@kbn/logging-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import type { KibanaConfig } from '../kibana_config';
import { StatusHandler } from './status';

describe('StatusHandler', () => {
  let kibanaConfig: KibanaConfig;
  let logger: MockedLogger;
  let server: Server;
  let fetchMock: jest.SpiedFunction<typeof fetch>;

  beforeAll(() => {
    fetchMock = jest.spyOn(global, 'fetch');
  });

  beforeEach(async () => {
    kibanaConfig = {
      hosts: ['http://localhost:5601'],
      requestTimeout: duration(60, 's'),
    } as unknown as typeof kibanaConfig;
    logger = loggerMock.create();

    server = new Server();
    server.route({
      method: 'GET',
      path: '/',
      handler: new StatusHandler(kibanaConfig, logger).handler,
    });
    await server.initialize();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('handler', () => {
    const ok = { status: 200 };
    const noContent = { status: 204 };
    const found = { status: 302 };
    const badRequest = { status: 400 };
    const unauthorized = { status: 401, headers: { 'www-authenticate': '' } };
    const forbidden = { status: 403 };
    const notFound = { status: 404 };
    const serverError = { status: 500 };
    const badGateway = { status: 502 };
    const unavailable = { status: 503 };
    const timeout = { status: 504 };

    it.each`
      config          | status         | code
      ${ok}           | ${'healthy'}   | ${200}
      ${noContent}    | ${'healthy'}   | ${200}
      ${found}        | ${'healthy'}   | ${200}
      ${unauthorized} | ${'healthy'}   | ${200}
      ${forbidden}    | ${'unhealthy'} | ${503}
      ${notFound}     | ${'unhealthy'} | ${503}
      ${badRequest}   | ${'unhealthy'} | ${503}
      ${serverError}  | ${'unhealthy'} | ${503}
      ${badGateway}   | ${'unhealthy'} | ${503}
      ${unavailable}  | ${'unhealthy'} | ${503}
      ${timeout}      | ${'unhealthy'} | ${503}
    `(
      "should return '$status' with $code when Kibana host returns $config.status",
      async ({ config, status, code }) => {
        fetchMock.mockResolvedValueOnce(new Response(null, config));

        const response = server.inject({
          method: 'get',
          url: '/',
        });

        await expect(response).resolves.toEqual(
          expect.objectContaining({
            statusCode: code,
            result: expect.objectContaining({
              status,
              hosts: [
                expect.objectContaining({
                  status,
                  code: config.status,
                  host: 'http://localhost:5601',
                }),
              ],
            }),
          })
        );
      }
    );

    it('should cancel the response body of the Kibana host', async () => {
      const body = new ReadableStream();
      const cancelSpy = jest.spyOn(body, 'cancel');
      fetchMock.mockResolvedValueOnce(new Response(body, ok));

      await server.inject({ method: 'get', url: '/' });

      expect(cancelSpy).toHaveBeenCalledTimes(1);
    });

    it("should return 'failure' with 502 when `fetch` throws an error", async () => {
      fetchMock.mockRejectedValueOnce(new Error('Fetch Error'));
      const response = server.inject({
        method: 'get',
        url: '/',
      });

      await expect(response).resolves.toEqual(
        expect.objectContaining({
          statusCode: 502,
          result: expect.objectContaining({
            status: 'failure',
            hosts: [
              expect.objectContaining({
                status: 'failure',
                host: 'http://localhost:5601',
              }),
            ],
          }),
        })
      );
    });

    it("should return 'timeout' with 504 when `fetch` timeouts", async () => {
      fetchMock.mockImplementationOnce((url, { signal } = {}) => {
        return new Promise((resolve, reject) => {
          signal?.addEventListener('abort', () => {
            reject(new DOMException('Fetch Aborted', 'AbortError'));
          });

          jest.advanceTimersByTime(60000);
        });
      });

      jest.useFakeTimers({ doNotFake: ['nextTick'] });

      const response = server.inject({
        method: 'get',
        url: '/',
      });

      try {
        await expect(response).resolves.toEqual(
          expect.objectContaining({
            statusCode: 504,
            result: expect.objectContaining({
              status: 'timeout',
              hosts: [
                expect.objectContaining({
                  status: 'timeout',
                  host: 'http://localhost:5601',
                }),
              ],
            }),
          })
        );
      } finally {
        jest.useRealTimers();
      }
    });

    it("should always return 'healthy' when there are no hosts", async () => {
      kibanaConfig.hosts.splice(0);

      const response = server.inject({
        method: 'get',
        url: '/',
      });

      await expect(response).resolves.toEqual(
        expect.objectContaining({
          statusCode: 200,
          result: expect.objectContaining({
            status: 'healthy',
            hosts: [],
          }),
        })
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("should return 'healthy' only when all the hosts healthy", async () => {
      kibanaConfig.hosts.push('http://localhost:5602');

      fetchMock
        .mockResolvedValueOnce(new Response(null, ok))
        .mockResolvedValueOnce(new Response(null, unauthorized));

      const response = server.inject({
        method: 'get',
        url: '/',
      });

      await expect(response).resolves.toEqual(
        expect.objectContaining({
          statusCode: 200,
          result: expect.objectContaining({
            status: 'healthy',
            hosts: expect.arrayContaining([
              expect.objectContaining({
                status: 'healthy',
                code: ok.status,
                host: 'http://localhost:5601',
              }),
              expect.objectContaining({
                status: 'healthy',
                code: unauthorized.status,
                host: 'http://localhost:5602',
              }),
            ]),
          }),
        })
      );
    });

    it("should return 'unhealthy' when at least one host is not healthy", async () => {
      kibanaConfig.hosts.push('http://localhost:5602');

      fetchMock
        .mockResolvedValueOnce(new Response(null, ok))
        .mockResolvedValueOnce(new Response(null, serverError));

      const response = server.inject({
        method: 'get',
        url: '/',
      });

      await expect(response).resolves.toEqual(
        expect.objectContaining({
          statusCode: 503,
          result: expect.objectContaining({
            status: 'unhealthy',
            hosts: expect.arrayContaining([
              expect.objectContaining({
                status: 'healthy',
                code: ok.status,
                host: 'http://localhost:5601',
              }),
              expect.objectContaining({
                status: 'unhealthy',
                code: serverError.status,
                host: 'http://localhost:5602',
              }),
            ]),
          }),
        })
      );
    });

    it('should call the host with the correct path', async () => {
      kibanaConfig.hosts.splice(0, kibanaConfig.hosts.length);
      kibanaConfig.hosts.push('http://localhost:5601', 'http://localhost:5602');

      fetchMock.mockResolvedValue(new Response(null, ok));

      await server.inject({
        method: 'get',
        url: '/',
      });

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock).toHaveBeenCalledWith(
        new URL('http://localhost:5601/api/status'),
        expect.any(Object)
      );
      expect(fetchMock).toHaveBeenCalledWith(
        new URL('http://localhost:5602/api/status'),
        expect.any(Object)
      );
    });

    it('should append the status path when path already present on the host', async () => {
      kibanaConfig.hosts.splice(0, kibanaConfig.hosts.length);
      kibanaConfig.hosts.push('http://localhost:5601/prefix', 'http://localhost:5602/other/path');

      fetchMock.mockResolvedValue(new Response(null, ok));

      await server.inject({
        method: 'get',
        url: '/',
      });

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock).toHaveBeenCalledWith(
        new URL('http://localhost:5601/prefix/api/status'),
        expect.any(Object)
      );
      expect(fetchMock).toHaveBeenCalledWith(
        new URL('http://localhost:5602/other/path/api/status'),
        expect.any(Object)
      );
    });

    it('should send the credentials in the host as Basic authorization', async () => {
      kibanaConfig.hosts.splice(0, kibanaConfig.hosts.length);
      kibanaConfig.hosts.push('http://user:p%40ss@localhost:5601');

      fetchMock.mockResolvedValue(new Response(null, ok));

      await server.inject({
        method: 'get',
        url: '/',
      });

      expect(fetchMock).toHaveBeenCalledWith(
        new URL('http://localhost:5601/api/status'),
        expect.objectContaining({
          headers: { Authorization: `Basic ${Buffer.from('user:p@ss').toString('base64')}` },
        })
      );
    });
  });
});
