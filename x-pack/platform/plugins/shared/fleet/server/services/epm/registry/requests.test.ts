/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { securityMock } from '@kbn/security-plugin/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';

import type { Logger } from '@kbn/core/server';

import { RegistryError, RegistryConnectionError, RegistryResponseError } from '../../../errors';
import { appContextService } from '../../app_context';

import {
  categorizeRegistryConnectionError,
  FetchSystemError,
  fetchUrl,
  getResponse,
} from './requests';
jest.mock('../../app_context');

let mockRegistryProxyUrl: string | undefined;
jest.mock('./proxy', () => ({
  getProxyDispatcher: jest.fn().mockReturnValue('proxy dispatcher'),
  getRegistryProxyUrl: () => mockRegistryProxyUrl,
}));

const mockedAppContextService = appContextService as jest.Mocked<typeof appContextService>;
mockedAppContextService.getSecuritySetup.mockImplementation(() => ({
  ...securityMock.createSetup(),
}));

const fetchMock = jest.spyOn(global, 'fetch') as unknown as jest.Mock;

// fetch rejects network failures with a `TypeError` that holds the system error as its `cause`
const createSystemError = (message: string, code?: string) =>
  new TypeError('fetch failed', {
    cause: Object.assign(new Error(message), code ? { code } : {}),
  });

jest.setTimeout(120 * 1000);

describe('Registry requests', () => {
  beforeEach(async () => {});

  afterEach(async () => {
    jest.clearAllMocks();
  });
  let mockedLogger: jest.Mocked<Logger>;

  describe('fetch options', () => {
    beforeEach(() => {
      fetchMock.mockImplementationOnce(() => Promise.resolve(new Response('')));
      mockedAppContextService.getKibanaVersion.mockReturnValue('8.0.0');
      mockedLogger = loggerMock.create();
      mockedAppContextService.getLogger.mockReturnValue(mockedLogger);
    });

    it('should set User-Agent header including kibana version', async () => {
      await getResponse('');

      expect(fetchMock).toHaveBeenCalledWith('', {
        headers: {
          'User-Agent': 'Kibana/8.0.0 node-fetch',
        },
      });
    });

    it('should set User-Agent header including kibana version with dispatcher', async () => {
      mockRegistryProxyUrl = 'url';

      await getResponse('');

      expect(fetchMock).toHaveBeenCalledWith('', {
        dispatcher: 'proxy dispatcher',
        headers: {
          'User-Agent': 'Kibana/8.0.0 node-fetch',
        },
      });
    });
  });

  describe('credentials in the registry URL', () => {
    beforeEach(() => {
      mockRegistryProxyUrl = undefined;
      fetchMock.mockImplementationOnce(() => Promise.resolve(new Response('')));
      mockedAppContextService.getKibanaVersion.mockReturnValue('8.0.0');
      mockedAppContextService.getLogger.mockReturnValue(loggerMock.create());
    });

    it('sends them as Basic authorization, because fetch rejects them in the URL', async () => {
      await getResponse('https://user:p%40ss@registry.example.com/search');

      expect(fetchMock).toHaveBeenCalledWith('https://registry.example.com/search', {
        headers: {
          'User-Agent': 'Kibana/8.0.0 node-fetch',
          Authorization: `Basic ${Buffer.from('user:p@ss').toString('base64')}`,
        },
      });
    });
  });

  describe('categorizeRegistryConnectionError', () => {
    it.each([
      ['ETIMEDOUT', 'timeout'],
      ['ESOCKETTIMEDOUT', 'timeout'],
      ['ECONNABORTED', 'timeout'],
      ['UND_ERR_CONNECT_TIMEOUT', 'timeout'],
      ['UND_ERR_HEADERS_TIMEOUT', 'timeout'],
      ['UND_ERR_BODY_TIMEOUT', 'timeout'],
      ['ENOTFOUND', 'dns'],
      ['EAI_AGAIN', 'dns'],
      ['ECONNREFUSED', 'connection'],
      ['ECONNRESET', 'connection'],
      ['EHOSTUNREACH', 'connection'],
      ['ENETUNREACH', 'connection'],
      ['EPIPE', 'connection'],
      ['EPROTO', 'connection'],
      ['UND_ERR_SOCKET', 'connection'],
      ['ESOMETHING', 'unknown'],
    ])('maps code %s to type "%s"', (code, type) => {
      const error = new FetchSystemError('url', Object.assign(new Error('message'), { code }));
      expect(categorizeRegistryConnectionError(error)).toEqual({ type, reason: code });
    });

    it('returns type "unknown" with no reason when there is no code', () => {
      const error = new FetchSystemError('url', new Error('message'));
      expect(categorizeRegistryConnectionError(error)).toEqual({ type: 'unknown' });
    });

    it('returns type "unknown" with no reason for a non-fetch error', () => {
      expect(categorizeRegistryConnectionError(new Error('boom'))).toEqual({ type: 'unknown' });
    });
  });

  describe('fetchUrl / getResponse errors', () => {
    it('regular Errors do not retry. Becomes RegistryError', async () => {
      fetchMock.mockImplementationOnce(() => {
        throw new Error('mocked');
      });
      const promise = fetchUrl('');
      await expect(promise).rejects.toThrow(RegistryError);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('TypeErrors do not retry. Becomes RegistryError', async () => {
      fetchMock.mockImplementationOnce(() => {
        // @ts-expect-error
        null.f();
      });
      const promise = fetchUrl('');
      await expect(promise).rejects.toThrow(RegistryError);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    describe('only system errors retry (like ECONNRESET)', () => {
      it('they eventually succeed', async () => {
        const successValue = JSON.stringify({ name: 'attempt 4 works', version: '1.2.3' });
        fetchMock
          .mockImplementationOnce(() => {
            throw createSystemError('message 1', 'ESOMETHING');
          })
          .mockImplementationOnce(() => {
            throw createSystemError('message 2', 'ESOMETHING');
          })
          .mockImplementationOnce(() => {
            throw createSystemError('message 3', 'ESOMETHING');
          })
          // this one succeeds
          .mockImplementationOnce(() => Promise.resolve(new Response(successValue)));

        const promise = fetchUrl('');
        await expect(promise).resolves.toEqual(successValue);
        // doesn't retry after success
        expect(fetchMock).toHaveBeenCalledTimes(4);
        const actualResultsOrder = fetchMock.mock.results.map(({ type }: { type: string }) => type);
        expect(actualResultsOrder).toEqual(['throw', 'throw', 'throw', 'return']);
      });

      it('or error after 1 failure & 5 retries with RegistryConnectionError', async () => {
        fetchMock
          .mockImplementationOnce(() => {
            throw createSystemError('message 1', 'ESOMETHING');
          })
          .mockImplementationOnce(() => {
            throw createSystemError('message 2', 'ESOMETHING');
          })
          .mockImplementationOnce(() => {
            throw createSystemError('message 3', 'ESOMETHING');
          })
          .mockImplementationOnce(() => {
            throw createSystemError('message 4', 'ESOMETHING');
          })
          .mockImplementationOnce(() => {
            throw createSystemError('message 5', 'ESOMETHING');
          })
          .mockImplementationOnce(() => {
            throw createSystemError('message 6', 'ESOMETHING');
          });

        const promise = fetchUrl('');
        await expect(promise).rejects.toThrow(RegistryConnectionError);
        // doesn't retry after 1 failure & 5 failed retries
        expect(fetchMock).toHaveBeenCalledTimes(6);
        const actualResultsOrder = fetchMock.mock.results.map(({ type }: { type: string }) => type);
        expect(actualResultsOrder).toEqual(['throw', 'throw', 'throw', 'throw', 'throw', 'throw']);
      });
    });

    describe('RegistryConnectionError categorization', () => {
      // Use retries=0 to avoid exponential backoff; a single system error is enough to
      // exercise the categorization path.
      it.each([
        ['ENOTFOUND', 'dns'],
        ['EAI_AGAIN', 'dns'],
        ['ETIMEDOUT', 'timeout'],
        ['ECONNREFUSED', 'connection'],
        ['ECONNRESET', 'connection'],
        ['EPROTO', 'connection'],
        ['ESOMETHING', 'unknown'],
      ])('categorizes %s as type "%s" and surfaces it in error attributes', async (code, type) => {
        fetchMock.mockImplementationOnce(() => {
          throw createSystemError(`message for ${code}`, code);
        });

        const promise = getResponse('', 0);
        await expect(promise).rejects.toThrow(RegistryConnectionError);
        await expect(promise).rejects.toMatchObject({
          attributes: { type, reason: code },
        });
      });
    });

    it('fetch failures without a system code do not retry. Becomes RegistryError', async () => {
      fetchMock.mockImplementationOnce(() => {
        throw createSystemError('redirect count exceeded');
      });

      const promise = getResponse('');
      await expect(promise).rejects.toThrow(RegistryError);
      await expect(promise).rejects.not.toThrow(RegistryConnectionError);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('invalid URLs do not retry. Becomes RegistryError', async () => {
      fetchMock.mockImplementationOnce(() => {
        throw new TypeError('Failed to parse URL from not a url', {
          cause: Object.assign(new TypeError('Invalid URL'), { code: 'ERR_INVALID_URL' }),
        });
      });

      const promise = getResponse('not a url');
      await expect(promise).rejects.toThrow(RegistryError);
      await expect(promise).rejects.not.toThrow(RegistryConnectionError);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    describe('4xx or 5xx from Registry become RegistryResponseError', () => {
      it('404', async () => {
        fetchMock.mockImplementationOnce(() => ({
          ok: false,
          status: 404,
          statusText: 'Not Found',
          url: 'https://example.com',
        }));
        const promise = fetchUrl('');
        await expect(promise).rejects.toThrow(RegistryResponseError);
        await expect(promise).rejects.toThrow(
          `'404 Not Found' error response from package registry at https://example.com`
        );
        await expect(promise).rejects.toMatchObject({ status: 404 });
        await expect(promise).rejects.toMatchObject({
          attributes: { type: 'http', reason: '404' },
        });
        expect(fetchMock).toHaveBeenCalledTimes(1);
      });

      it('429', async () => {
        fetchMock.mockImplementationOnce(() => ({
          ok: false,
          status: 429,
          statusText: 'Too Many Requests',
          url: 'https://example.com',
        }));
        const promise = fetchUrl('');
        await expect(promise).rejects.toThrow(RegistryResponseError);
        await expect(promise).rejects.toThrow(
          `'429 Too Many Requests' error response from package registry at https://example.com`
        );
        await expect(promise).rejects.toMatchObject({ status: 429 });
        expect(fetchMock).toHaveBeenCalledTimes(1);
      });

      it('500', async () => {
        fetchMock.mockImplementation(() => ({
          ok: false,
          status: 500,
          statusText: 'Internal Server Error',
          url: 'https://example.com',
        }));
        const promise = fetchUrl('');
        await expect(promise).rejects.toThrow(RegistryResponseError);
        await expect(promise).rejects.toThrow(
          `'500 Internal Server Error' error response from package registry at https://example.com`
        );
        await expect(promise).rejects.toMatchObject({ status: 500 });
        expect(fetchMock).toHaveBeenCalledTimes(6);
      });

      it.each([404, 500])('cancels the body of a %s response', async (status) => {
        const body = new ReadableStream();
        const cancelSpy = jest.spyOn(body, 'cancel');
        fetchMock.mockResolvedValueOnce(new Response(body, { status }));

        await expect(getResponse('', 0)).rejects.toThrow(RegistryResponseError);
        expect(cancelSpy).toHaveBeenCalledTimes(1);
      });
    });

    describe('url in RegistryResponseError message is response.url || requested_url', () => {
      it('given response.url, use that', async () => {
        fetchMock.mockImplementationOnce(() => ({
          ok: false,
          status: 404,
          statusText: 'Not Found',
          url: 'https://example.com/?from_response=true',
        }));
        const promise = fetchUrl('https://example.com/?requested=true');
        await expect(promise).rejects.toThrow(RegistryResponseError);
        await expect(promise).rejects.toThrow(
          `'404 Not Found' error response from package registry at https://example.com/?from_response=true`
        );
        expect(fetchMock).toHaveBeenCalledTimes(1);
      });

      it('no response.url, use requested url', async () => {
        fetchMock.mockImplementationOnce(() => ({
          ok: false,
          status: 404,
          statusText: 'Not Found',
        }));
        const promise = fetchUrl('https://example.com/?requested=true');
        await expect(promise).rejects.toThrow(RegistryResponseError);
        await expect(promise).rejects.toThrow(
          `'404 Not Found' error response from package registry at https://example.com/?requested=true`
        );
        expect(fetchMock).toHaveBeenCalledTimes(1);
      });
    });

    describe('with config.isAirGapped == true', () => {
      beforeEach(() => {
        mockedLogger = loggerMock.create();
        mockedAppContextService.getLogger.mockReturnValue(mockedLogger);
        mockedAppContextService.getConfig.mockReturnValue({
          isAirGapped: true,
          enabled: true,
          agents: { enabled: true, elasticsearch: {} },
        });
      });

      it('should not call fetch', async () => {
        await getResponse('');

        expect(fetchMock).toHaveBeenCalledTimes(0);
      });

      it('fetchUrl throws error', async () => {
        fetchMock.mockImplementationOnce(() => {
          throw new Error('mocked');
        });
        const promise = fetchUrl('');
        await expect(promise).rejects.toThrow(RegistryResponseError);
        expect(fetchMock).toHaveBeenCalledTimes(0);
      });
    });
  });
});
