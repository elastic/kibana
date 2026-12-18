/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServer } from 'http';
import type { AddressInfo } from 'net';
import axios from 'axios';
import { ConnectorAuthorizationError } from '@kbn/connector-specs';
import type { ActionContext } from '@kbn/connector-specs';
import { withMcpClient } from '@kbn/connector-specs/src/lib/mcp';
import { McpFetchTimeoutError } from '@kbn/connector-specs/src/lib/mcp/client/fetch_resource';
import { McpError, McpErrorCode, StreamableHTTPError } from '@kbn/mcp-client';
import { createTaskRunError, TaskErrorSource } from '@kbn/task-manager-plugin/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { actionsConfigMock } from '../../actions_config.mock';
import { getBeforeRedirectFn } from '../before_redirect';
import {
  classifyConnectorFailure,
  getHttpStatus,
  getVendorStatus,
} from './classify_connector_failure';
import { AllowlistDeniedError } from './connector_network_errors';
import { RelayRequestError } from '../relay/relay_error';

/** An axios error for a request the vendor answered. */
const responseError = (status: number) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    config: {},
    request: {},
    response: { status, headers: {}, data: {} },
  });

/** An axios error for a request that never produced a response. */
const transportError = (code: string) =>
  Object.assign(new Error(code), { config: {}, request: {}, code });

/** What an MCP-backed action throws when its server is at `serverUrl`. */
const getMcpActionError = async (serverUrl: string): Promise<unknown> => {
  const ctx = {
    client: axios.create({ adapter: 'http', proxy: false }),
    config: { serverUrl },
    log: loggingSystemMock.createLogger(),
    secrets: {},
  } as unknown as ActionContext;

  return withMcpClient(ctx, (mcp) => mcp.listTools()).catch((err: unknown) => err);
};

describe('classifyConnectorFailure', () => {
  describe('MCP-backed actions', () => {
    it.each([
      [404, 'vendor_4xx'],
      [429, 'vendor_4xx'],
      [503, 'vendor_5xx'],
    ])('classifies a server answering %i as %s', async (status, failureClass) => {
      const server = createServer((_req, res) => {
        res.writeHead(status);
        res.end();
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

      try {
        const { port } = server.address() as AddressInfo;
        const error = await getMcpActionError(`http://127.0.0.1:${port}/mcp`);

        expect(classifyConnectorFailure(error)).toBe(failureClass);
        expect(getVendorStatus(error)).toBe(status);
        // Feeds `errorMeta` and the retry date, which must not change.
        expect(getHttpStatus(error)).toBeUndefined();
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    });

    it('classifies a refused connection as network', async () => {
      const server = createServer();
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      await new Promise((resolve) => server.close(resolve));

      const error = await getMcpActionError(`http://127.0.0.1:${port}/mcp`);

      expect(classifyConnectorFailure(error)).toBe('network');
    });

    it.each([
      [
        'a connection dropped',
        Object.assign(new TypeError('fetch failed'), {
          cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }),
        }),
      ],
      ['a timeout', new McpFetchTimeoutError(1_000)],
    ])(
      'classifies %s on a pooled client, which fetches with undici, as network',
      (_name, error) => {
        expect(classifyConnectorFailure(error)).toBe('network');
      }
    );

    it('classifies a status from an established session, which is not wrapped', () => {
      const error = new StreamableHTTPError(502, 'bad gateway');

      expect(classifyConnectorFailure(error)).toBe('vendor_5xx');
      expect(getVendorStatus(error)).toBe(502);
    });

    it.each([McpErrorCode.RequestTimeout, McpErrorCode.ConnectionClosed])(
      'classifies MCP error %i as network',
      (code) => {
        expect(classifyConnectorFailure(new McpError(code, 'no answer'))).toBe('network');
      }
    );

    it.each([
      ['an SDK failure', new StreamableHTTPError(-1, 'Unexpected content type')],
      ['a protocol error', new McpError(McpErrorCode.InvalidParams, 'bad params')],
      ['a protocol error numbered like a status', new McpError(404, 'no such thing')],
    ])('does not read %s as a status', (_name, error) => {
      expect(getVendorStatus(error)).toBeUndefined();
      expect(classifyConnectorFailure(error)).toBe('handler');
    });
  });

  describe('user', () => {
    const authorizationError = new ConnectorAuthorizationError({
      authMethod: 'oauth_authorization_code',
      reason: 'token_expired',
      message: 'User must re-authorize.',
    });

    it.each([
      [
        'an error marked as a user error',
        createTaskRunError(new Error('A profile UID is required'), TaskErrorSource.USER),
      ],
      ['a missing authorization', authorizationError],
      ['a wrapped one', new Error('Error connecting', { cause: authorizationError })],
    ])('classifies %s', (_name, error) => {
      expect(classifyConnectorFailure(error)).toBe('user');
    });

    it('prefers what the vendor answered', () => {
      const error = createTaskRunError(responseError(401), TaskErrorSource.USER);

      expect(classifyConnectorFailure(error)).toBe('vendor_4xx');
    });

    it('does not claim an error marked as a framework error', () => {
      const error = createTaskRunError(new Error('boom'), TaskErrorSource.FRAMEWORK);

      expect(classifyConnectorFailure(error)).toBe('handler');
    });
  });

  describe('vendor_4xx', () => {
    it.each([400, 401, 403, 404, 409, 422, 429, 499])('classifies %i', (status) => {
      expect(classifyConnectorFailure(responseError(status))).toBe('vendor_4xx');
    });

    it('classifies a vendor rate limit, which is not the framework rate limiter', () => {
      expect(classifyConnectorFailure(responseError(429))).toBe('vendor_4xx');
    });
  });

  describe('vendor_5xx', () => {
    it.each([500, 502, 503, 504, 599])('classifies %i', (status) => {
      expect(classifyConnectorFailure(responseError(status))).toBe('vendor_5xx');
    });
  });

  describe('network', () => {
    it.each([
      'EAI_AGAIN',
      'ECONNABORTED',
      'ECONNREFUSED',
      'ECONNRESET',
      'EHOSTUNREACH',
      'ENETUNREACH',
      'ENOTFOUND',
      'EPIPE',
      'EPROTO',
      'ETIMEDOUT',
      'ERR_CANCELED',
      'ERR_NETWORK',
      'UND_ERR_BODY_TIMEOUT',
      'UND_ERR_CONNECT_TIMEOUT',
      'UND_ERR_HEADERS_TIMEOUT',
      'UND_ERR_SOCKET',
    ])('classifies %s', (code) => {
      expect(classifyConnectorFailure(transportError(code))).toBe('network');
    });

    it('classifies a request that got no response and carries no code', () => {
      const error = Object.assign(new Error('socket hang up'), { config: {}, request: {} });
      expect(classifyConnectorFailure(error)).toBe('network');
    });

    it('does not classify a reply that arrived but could not be used', () => {
      // axios raises this after the response arrived, e.g. a body over maxContentLength.
      const error = Object.assign(new Error('maxContentLength exceeded'), {
        request: { res: { headers: { 'content-length': '2048' } } },
      });

      expect(classifyConnectorFailure(error)).toBe('handler');
    });
  });

  describe('denied', () => {
    it('classifies an allowlist denial, which never leaves Kibana', () => {
      expect(classifyConnectorFailure(new AllowlistDeniedError('target url is not allowed'))).toBe(
        'denied'
      );
    });

    it('prefers denied over any status or code the error happens to carry', () => {
      const error = Object.assign(new AllowlistDeniedError('denied'), {
        code: 'ECONNREFUSED',
        request: {},
        response: { status: 503 },
      });

      expect(classifyConnectorFailure(error)).toBe('denied');
    });

    it('classifies a refused redirect, which axios wraps as a failed request', async () => {
      const configurationUtilities = actionsConfigMock.create();
      configurationUtilities.ensureHostnameAllowed.mockImplementation(() => {
        throw new Error('target hostname is not allowed');
      });
      const server = createServer((_req, res) => {
        res.writeHead(302, { location: 'http://denied.example/' });
        res.end();
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

      try {
        const { port } = server.address() as AddressInfo;
        const error = await axios
          .get(`http://127.0.0.1:${port}`, {
            adapter: 'http',
            proxy: false,
            beforeRedirect: getBeforeRedirectFn(
              configurationUtilities,
              loggingSystemMock.createLogger()
            ),
          })
          .catch((err: unknown) => err);

        expect(error).toMatchObject({ code: 'ERR_FR_REDIRECTION_FAILURE' });
        expect(classifyConnectorFailure(error)).toBe('denied');
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    });

    it('stops looking when the causes loop', () => {
      const error = new Error('loops');
      error.cause = error;

      expect(classifyConnectorFailure(error)).toBe('handler');
    });
  });

  describe('handler', () => {
    it('classifies a TypeError thrown while reading a response', () => {
      let error: unknown;
      try {
        const response = { data: undefined } as { data?: { items: string[] } };
        // eslint-disable-next-line @typescript-eslint/no-unused-expressions
        response.data!.items.length;
      } catch (err) {
        error = err;
      }

      expect(error).toBeInstanceOf(TypeError);
      expect(classifyConnectorFailure(error)).toBe('handler');
    });

    it('classifies a plain error thrown by connector code', () => {
      expect(classifyConnectorFailure(new Error('no document id in the response'))).toBe('handler');
    });

    it('classifies a thrown value that is not an error', () => {
      expect(classifyConnectorFailure('something went wrong')).toBe('handler');
      expect(classifyConnectorFailure(undefined)).toBe('handler');
      expect(classifyConnectorFailure(null)).toBe('handler');
    });

    it('classifies a response outside the error ranges', () => {
      expect(classifyConnectorFailure(responseError(302))).toBe('handler');
    });

    it('classifies a non-numeric status as a handler failure, not a vendor one', () => {
      const error = Object.assign(new Error('odd'), { response: { status: '500' } });
      expect(classifyConnectorFailure(error)).toBe('handler');
    });
  });

  describe('transports that are not axios', () => {
    it('classifies a Relay 5xx as a vendor outage, not a connector bug', () => {
      const error = new RelayRequestError('/chat.postMessage', 503, 'upstream unavailable');

      expect(classifyConnectorFailure(error)).toBe('vendor_5xx');
    });

    it('classifies a Relay 4xx as a vendor rejection', () => {
      const error = new RelayRequestError('/chat.postMessage', 400, 'invalid_payload');

      expect(classifyConnectorFailure(error)).toBe('vendor_4xx');
    });

    it('ignores a non-numeric top-level status', () => {
      const error = Object.assign(new Error('odd'), { statusCode: '503' });

      expect(classifyConnectorFailure(error)).toBe('handler');
    });
  });

  it('prefers the vendor status over a transport code when both are present', () => {
    const error = Object.assign(new Error('failed'), {
      code: 'ECONNRESET',
      request: {},
      response: { status: 503 },
    });

    expect(classifyConnectorFailure(error)).toBe('vendor_5xx');
  });
});

describe('getHttpStatus', () => {
  it('reads a numeric response status', () => {
    expect(getHttpStatus(responseError(404))).toBe(404);
  });

  it('returns undefined when there is no response', () => {
    expect(getHttpStatus(transportError('ETIMEDOUT'))).toBeUndefined();
    expect(getHttpStatus(new Error('boom'))).toBeUndefined();
    expect(getHttpStatus(undefined)).toBeUndefined();
  });

  it('returns undefined for a non-numeric status', () => {
    expect(getHttpStatus({ response: { status: '404' } })).toBeUndefined();
  });
});
