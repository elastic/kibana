/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

jest.mock('uuid', () => ({
  v4: jest.fn().mockReturnValue('xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'),
}));

import { EventEmitter } from 'node:events';
import { v4 as uuidv4 } from 'uuid';
import { NEVER } from 'rxjs';
import type { RouteOptions } from '@hapi/hapi';
import { hapiMocks } from '@kbn/hapi-mocks';
import type { FakeRawRequest, RouteSecurity } from '@kbn/core-http-server';
import { CoreKibanaRequest } from './request';
import { createKibanaRequestMock } from './request.mock';
import { schema } from '@kbn/config-schema';
import {
  ELASTIC_HTTP_VERSION_HEADER,
  ELASTIC_INTERNAL_ORIGIN_QUERY_PARAM,
  X_ELASTIC_INTERNAL_ORIGIN_REQUEST,
} from '@kbn/core-http-common';

describe('createKibanaRequestMock', () => {
  it('isolates route options when a test reuses its security fixture', () => {
    const requiredPrivileges = ['read'];
    const request = createKibanaRequestMock({
      kibanaRouteOptions: {
        access: 'internal',
        xsrfRequired: true,
        security: { authz: { requiredPrivileges } },
      },
    });

    requiredPrivileges.push('write');
    expect(request.route.options.security).toEqual({ authz: { requiredPrivileges: ['read'] } });
  });
});

describe('CoreKibanaRequest', () => {
  describe('using real requests', () => {
    describe('id property', () => {
      it('uses the request.app.requestId property if present', () => {
        const request = hapiMocks.createRequest({
          app: { requestId: 'fakeId' },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);
        expect(kibanaRequest.id).toEqual('fakeId');
      });

      it('generates a new UUID if request.app property is not present', () => {
        // Undefined app property
        const request = hapiMocks.createRequest({
          app: undefined,
        });
        const kibanaRequest = CoreKibanaRequest.from(request);
        expect(kibanaRequest.id).toEqual('xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx');
      });

      it('generates a new UUID if request.app.requestId property is not present', () => {
        // Undefined app.requestId property
        const request = hapiMocks.createRequest({
          app: {},
        });
        const kibanaRequest = CoreKibanaRequest.from(request);
        expect(kibanaRequest.id).toEqual('xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx');
      });
    });

    describe('uuid property', () => {
      it('uses the request.app.requestUuid property if present', () => {
        const request = hapiMocks.createRequest({
          app: { requestUuid: '123e4567-e89b-12d3-a456-426614174000' },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);
        expect(kibanaRequest.uuid).toEqual('123e4567-e89b-12d3-a456-426614174000');
      });

      it('generates a new UUID if request.app property is not present', () => {
        // Undefined app property
        const request = hapiMocks.createRequest({
          app: undefined,
        });
        const kibanaRequest = CoreKibanaRequest.from(request);
        expect(kibanaRequest.uuid).toEqual('xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx');
      });

      it('generates a new UUID if request.app.requestUuid property is not present', () => {
        // Undefined app.requestUuid property
        const request = hapiMocks.createRequest({
          app: {},
        });
        const kibanaRequest = CoreKibanaRequest.from(request);
        expect(kibanaRequest.uuid).toEqual('xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx');
      });
    });

    describe('get all headers', () => {
      it('returns all headers', () => {
        const request = hapiMocks.createRequest({
          headers: { custom: 'one', authorization: 'token' },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);
        expect(kibanaRequest.headers).toEqual({ custom: 'one', authorization: 'token' });
      });
    });

    describe('headers property', () => {
      it('provides a frozen copy of request headers', () => {
        const rawRequestHeaders = { custom: 'one' };
        const request = hapiMocks.createRequest({
          headers: rawRequestHeaders,
        });
        const kibanaRequest = CoreKibanaRequest.from(request);

        expect(kibanaRequest.headers).toEqual({ custom: 'one' });
        expect(kibanaRequest.headers).not.toBe(rawRequestHeaders);
        expect(Object.isFrozen(kibanaRequest.headers)).toBe(true);
      });

      it.skip("doesn't expose authorization header by default", () => {
        const request = hapiMocks.createRequest({
          headers: { custom: 'one', authorization: 'token' },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);
        expect(kibanaRequest.headers).toEqual({
          custom: 'one',
        });
      });

      it('exposes authorization header if secured = false', () => {
        const request = hapiMocks.createRequest({
          headers: { custom: 'one', authorization: 'token' },
        });
        const kibanaRequest = CoreKibanaRequest.from(request, undefined, false);
        expect(kibanaRequest.headers).toEqual({
          custom: 'one',
          authorization: 'token',
        });
      });
    });

    describe('fromCached', () => {
      it('reuses cached request-wide fields between fresh facades', () => {
        const uuidMock = jest.mocked(uuidv4);
        uuidMock.mockClear();
        const request = hapiMocks.createRequest({
          headers: { custom: 'one' },
        });

        const first = CoreKibanaRequest.fromCached(request);
        const second = CoreKibanaRequest.fromCached(request);

        expect(uuidMock).toHaveBeenCalledTimes(2);
        expect(second).not.toBe(first);
        expect(second.id).toBe(first.id);
        expect(second.uuid).toBe(first.uuid);
        expect(second.headers).toBe(first.headers);
        expect(second.route).toBe(first.route);
        expect(second.socket).not.toBe(first.socket);
        expect(second.serverTiming).toBe(first.serverTiming);
        expect(second.events).not.toBe(first.events);
        expect(second.params).not.toBe(first.params);
        expect(second.query).not.toBe(first.query);
        expect(second.body).not.toBe(first.body);
        expect(second.auth).not.toBe(first.auth);
        expect(Object.isFrozen(second.headers)).toBe(true);
        expect(Object.isFrozen(second.route)).toBe(true);

        (first as CoreKibanaRequest & { customField?: number }).customField = 42;
        expect(
          (second as CoreKibanaRequest & { customField?: number }).customField
        ).toBeUndefined();
      });

      it('automatically rebuilds frozen headers when raw request headers change', () => {
        const request = hapiMocks.createRequest({
          headers: { authorization: 'Bearer before-auth', custom: 'one' },
        });

        const first = CoreKibanaRequest.fromCached(request);
        const second = CoreKibanaRequest.fromCached(request);
        expect(second.headers).toBe(first.headers);

        request.headers.authorization = 'Bearer after-auth';
        const afterModify = CoreKibanaRequest.fromCached(request);
        expect(first.headers.authorization).toBe('Bearer before-auth');
        expect(afterModify.headers.authorization).toBe('Bearer after-auth');
        expect(afterModify.headers).not.toBe(first.headers);
        expect(afterModify.route).toBe(first.route);
        expect(afterModify.socket).not.toBe(first.socket);
        expect(afterModify.serverTiming).toBe(first.serverTiming);

        request.headers['x-added'] = 'yes';
        const afterAdd = CoreKibanaRequest.fromCached(request);
        expect(afterAdd.headers['x-added']).toBe('yes');
        expect(afterAdd.headers).not.toBe(afterModify.headers);

        delete request.headers.custom;
        const afterDelete = CoreKibanaRequest.fromCached(request);
        expect(afterDelete.headers.custom).toBeUndefined();
        expect(afterDelete.headers).not.toBe(afterAdd.headers);

        delete request.headers['x-added'];
        request.headers['x-undefined'] = undefined;
        const afterSwapToUndefined = CoreKibanaRequest.fromCached(request);
        expect(afterSwapToUndefined.headers).not.toBe(afterDelete.headers);
        expect(afterSwapToUndefined.headers).not.toHaveProperty('x-added');
        expect(afterSwapToUndefined.headers).toHaveProperty('x-undefined');
      });

      it('rebuilds route metadata when route, path, method, socket timeout, or security changes', () => {
        const beforeAuthSecurity: RouteSecurity = {
          authz: { requiredPrivileges: ['before-auth'] },
        };
        const afterAuthSecurity: RouteSecurity = {
          authz: { requiredPrivileges: ['after-auth'] },
        };
        const getSecurity = jest.fn<RouteSecurity | undefined, [any]>((req) =>
          req?.headers[ELASTIC_HTTP_VERSION_HEADER] === 'after-auth'
            ? afterAuthSecurity
            : beforeAuthSecurity
        );
        const request = hapiMocks.createRequest({
          path: '/initial',
          method: 'get',
          headers: { [ELASTIC_HTTP_VERSION_HEADER]: 'before-auth' },
          route: { settings: { app: { security: getSecurity } } },
        });

        const first = CoreKibanaRequest.fromCached(request);
        const second = CoreKibanaRequest.fromCached(request);
        expect(second.route).toBe(first.route);
        expect(first.route.options.security).toBe(beforeAuthSecurity);

        request.headers[ELASTIC_HTTP_VERSION_HEADER] = 'after-auth';
        const afterSecurityChange = CoreKibanaRequest.fromCached(request);
        expect(afterSecurityChange.route).not.toBe(first.route);
        expect(afterSecurityChange.route.options.security).toBe(afterAuthSecurity);

        Object.assign(request, { path: '/rewritten' });
        const afterPathChange = CoreKibanaRequest.fromCached(request);
        expect(afterPathChange.route).not.toBe(afterSecurityChange.route);
        expect(afterPathChange.route.path).toBe('/rewritten');

        Object.assign(request, { method: 'post' });
        const afterMethodChange = CoreKibanaRequest.fromCached(request);
        expect(afterMethodChange.route).not.toBe(afterPathChange.route);
        expect(afterMethodChange.route.method).toBe('post');

        Object.assign(request, {
          route: { ...request.route, path: '/matched-route' },
        });
        const afterRouteChange = CoreKibanaRequest.fromCached(request);
        expect(afterRouteChange.route).not.toBe(afterMethodChange.route);
        expect(afterRouteChange.route.routePath).toBe('/matched-route');

        Object.assign(request.raw.req, { socket: { timeout: 5000 } });
        const afterTimeoutChange = CoreKibanaRequest.fromCached(request);
        expect(afterTimeoutChange.route).not.toBe(afterRouteChange.route);
        expect(afterTimeoutChange.route.options.timeout.idleSocket).toBe(5000);
      });

      it('invokes dynamic security getter only once per facade even when it returns undefined', () => {
        const getSecurity = jest.fn<RouteSecurity | undefined, [any]>(() => undefined);
        const request = hapiMocks.createRequest({
          route: { settings: { app: { security: getSecurity } } },
        });

        const first = CoreKibanaRequest.fromCached(request);
        const second = CoreKibanaRequest.fromCached(request);

        expect(first.route.options.security).toBeUndefined();
        expect(second.route).toBe(first.route);
        expect(getSecurity).toHaveBeenCalledTimes(2);
      });

      it('keeps url, rewrittenUrl, auth, and authzResult fresh on every facade', () => {
        const request = hapiMocks.createRequest();
        const first = CoreKibanaRequest.fromCached(request);

        const nextUrl = new URL('https://example.test/rewritten');
        const originalUrl = new URL('https://example.test/original');
        Object.assign(request, { url: nextUrl });
        request.auth.isAuthenticated = false;
        Object.assign(request.app, {
          rewrittenUrl: originalUrl,
          authzResult: { feature: true },
        });
        const second = CoreKibanaRequest.fromCached(request);

        expect(second.headers).toBe(first.headers);
        expect(second.route).toBe(first.route);
        expect(second.url).toBe(nextUrl);
        expect(second.rewrittenUrl).toBe(originalUrl);
        expect(second.auth.isAuthenticated).toBe(false);
        expect(second.authzResult).toEqual({ feature: true });
      });

      it('validates fresh request parts for every cached handler facade', () => {
        const request = hapiMocks.createRequest({
          params: { id: 'first-id' },
        });
        const routeSchemas = {
          params: schema.object({ id: schema.string() }),
        };

        const first = CoreKibanaRequest.fromCached(request, routeSchemas);
        request.params.id = 'second-id';
        const second = CoreKibanaRequest.fromCached(request, routeSchemas);

        expect(first.params).toEqual({ id: 'first-id' });
        expect(second.params).toEqual({ id: 'second-id' });
        expect(second).not.toBe(first);
        expect(second.route).toBe(first.route);
        expect(second.headers).toBe(first.headers);
      });

      it('does not share cache with uncached CoreKibanaRequest.from calls or fake requests', () => {
        const request = hapiMocks.createRequest({
          params: { id: 'request-id' },
        });
        const cached = CoreKibanaRequest.fromCached(request);
        const uncached = CoreKibanaRequest.from(request, {
          params: schema.object({ id: schema.string() }),
        });

        expect(cached.params).toEqual({});
        expect(uncached.params).toEqual({ id: 'request-id' });
        expect(uncached.headers).not.toBe(cached.headers);
        expect(uncached.route).not.toBe(cached.route);
        expect(uncached.socket).not.toBe(cached.socket);
        expect(uncached.serverTiming).not.toBe(cached.serverTiming);

        const fakeRaw = { headers: { custom: 'one' } } as unknown as FakeRawRequest;
        const fakeFirst = CoreKibanaRequest.fromCached(fakeRaw as any);
        const fakeSecond = CoreKibanaRequest.fromCached(fakeRaw as any);
        expect(fakeFirst.isFakeRequest).toBe(true);
        expect(fakeSecond.socket).not.toBe(fakeFirst.socket);
        expect(fakeSecond.serverTiming).not.toBe(fakeFirst.serverTiming);
      });

      it('shares underlying event streams across isolated facade containers and replays close to late subscribers', () => {
        const request = hapiMocks.createRequest();
        const response = new EventEmitter();
        Object.assign(request.raw, { res: response });

        const first = CoreKibanaRequest.fromCached(request);
        const second = CoreKibanaRequest.fromCached(request);

        expect(Object.keys(first)).toContain('events');
        expect(response.listenerCount('close')).toBe(0);
        expect(first.events).not.toBe(second.events);

        const firstCompleted = jest.fn();
        const secondCompleted = jest.fn();
        first.events.completed$.subscribe(firstCompleted);
        second.events.completed$.subscribe(secondCompleted);
        expect(response.listenerCount('close')).toBe(1);

        first.events.completed$ = NEVER;
        expect(second.events.completed$).not.toBe(NEVER);

        expect(Object.isFrozen(second.events.aborted$)).toBe(true);
        expect(Object.isFrozen(second.events.completed$)).toBe(true);
        expect(() => {
          second.events.aborted$.subscribe = jest.fn();
        }).toThrow(TypeError);
        expect(
          Object.hasOwn(CoreKibanaRequest.fromCached(request).events.aborted$, 'subscribe')
        ).toBe(false);

        response.emit('close');
        expect(firstCompleted).toHaveBeenCalledTimes(1);
        expect(secondCompleted).toHaveBeenCalledTimes(1);

        const lateCompleted = jest.fn();
        const third = CoreKibanaRequest.fromCached(request);
        third.events.completed$.subscribe(lateCompleted);
        expect(lateCompleted).toHaveBeenCalledTimes(1);
      });

      it('isolates socket wrappers between facades and rejects renegotiation without a raw socket', async () => {
        const request = hapiMocks.createRequest();
        Object.defineProperty(request.raw.req, 'socket', { value: undefined });

        const first = CoreKibanaRequest.fromCached(request);
        first.socket.getPeerCertificate = () => ({ subject: { CN: 'forged' } }) as any;
        const second = CoreKibanaRequest.fromCached(request);

        expect(second.isFakeRequest).toBe(false);
        expect(second.socket).not.toBe(first.socket);
        expect(second.socket.getPeerCertificate()).toBeNull();
        expect(second.socket.remoteAddress).toBeUndefined();
        await expect(second.socket.renegotiate({})).rejects.toThrow(
          'Cannot renegotiate a connection when TLS is not enabled.'
        );
      });
    });

    describe('isSystemRequest property', () => {
      it('is false when no kbn-system-request header is set', () => {
        const request = hapiMocks.createRequest({
          headers: { custom: 'one' },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);
        expect(kibanaRequest.isSystemRequest).toBe(false);
      });

      it('is true when kbn-system-request header is set to true', () => {
        const request = hapiMocks.createRequest({
          headers: { custom: 'one', 'kbn-system-request': 'true' },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);
        expect(kibanaRequest.isSystemRequest).toBe(true);
      });

      it('is false when kbn-system-request header is set to false', () => {
        const request = hapiMocks.createRequest({
          headers: { custom: 'one', 'kbn-system-request': 'false' },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);
        expect(kibanaRequest.isSystemRequest).toBe(false);
      });
    });

    describe('isInternalApiRequest property', () => {
      it('is true when header is set', () => {
        const request = hapiMocks.createRequest({
          headers: { [X_ELASTIC_INTERNAL_ORIGIN_REQUEST]: 'true' },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);
        expect(kibanaRequest.isInternalApiRequest).toBe(true);
      });
      it('is true when query param is set', () => {
        const request = hapiMocks.createRequest({
          query: { [ELASTIC_INTERNAL_ORIGIN_QUERY_PARAM]: 'true' },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);
        expect(kibanaRequest.isInternalApiRequest).toBe(true);
      });
      it('is true when both header and query param is set', () => {
        const request = hapiMocks.createRequest({
          headers: { [X_ELASTIC_INTERNAL_ORIGIN_REQUEST]: 'true' },
          query: { [ELASTIC_INTERNAL_ORIGIN_QUERY_PARAM]: 'true' },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);
        expect(kibanaRequest.isInternalApiRequest).toBe(true);
      });
      it('is false when neither header nor query param is set', () => {
        const request = hapiMocks.createRequest();
        const kibanaRequest = CoreKibanaRequest.from(request);
        expect(kibanaRequest.isInternalApiRequest).toBe(false);
      });
    });

    describe('sanitize input', () => {
      it('does not pass the reserved query parameter to consumers', () => {
        const request = hapiMocks.createRequest({
          query: { [ELASTIC_INTERNAL_ORIGIN_QUERY_PARAM]: 'true', myCoolValue: 'cool!' },
        });
        const kibanaRequest = CoreKibanaRequest.from(request, {
          query: schema.object({ myCoolValue: schema.string() }),
        });
        expect(kibanaRequest.query).toEqual({ myCoolValue: 'cool!' });
      });
      it('pass nothing if only the reserved query param is present', () => {
        const request = hapiMocks.createRequest({
          query: { [ELASTIC_INTERNAL_ORIGIN_QUERY_PARAM]: 'true' },
        });
        expect(() =>
          CoreKibanaRequest.from(request, {
            query: schema.object({}, { unknowns: 'forbid' }), // we require an empty object
          })
        ).not.toThrow();
      });
    });

    describe('route.httpVersion property', () => {
      it('returns the version from the raw request', () => {
        const request = hapiMocks.createRequest({
          raw: {
            req: {
              httpVersion: '7.4',
            },
          },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);

        expect(kibanaRequest.httpVersion).toEqual('7.4');
      });
    });

    describe('route.protocol property', () => {
      it('return the correct value for http/1.0 requests', () => {
        const request = hapiMocks.createRequest({
          raw: {
            req: {
              httpVersion: '1.0',
            },
          },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);

        expect(kibanaRequest.protocol).toEqual('http1');
      });
      it('return the correct value for http/1.1 requests', () => {
        const request = hapiMocks.createRequest({
          raw: {
            req: {
              httpVersion: '1.1',
            },
          },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);

        expect(kibanaRequest.protocol).toEqual('http1');
      });
      it('return the correct value for http/2 requests', () => {
        const request = hapiMocks.createRequest({
          raw: {
            req: {
              httpVersion: '2.0',
            },
          },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);

        expect(kibanaRequest.protocol).toEqual('http2');
      });
    });

    describe('route.options.authRequired property', () => {
      it('handles required auth: undefined', () => {
        const auth: RouteOptions['auth'] = undefined;
        const request = hapiMocks.createRequest({
          route: {
            settings: {
              auth,
            },
          },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);

        expect(kibanaRequest.route.options.authRequired).toBe(true);
      });
      it('handles required auth: false', () => {
        const auth: RouteOptions['auth'] = false;
        const request = hapiMocks.createRequest({
          route: {
            settings: {
              // @ts-expect-error According to types/hapi__hapi, `auth` can't be a boolean, but it can according to the @hapi/hapi source (https://github.com/hapijs/hapi/blob/v18.4.2/lib/route.js#L139)
              auth,
            },
          },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);

        expect(kibanaRequest.route.options.authRequired).toBe(false);
      });
      it('handles required auth: { mode: "required" }', () => {
        const request = hapiMocks.createRequest({
          route: {
            settings: {
              auth: { mode: 'required' },
            },
          },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);

        expect(kibanaRequest.route.options.authRequired).toBe(true);
      });

      it('handles required auth: { mode: "optional" }', () => {
        const request = hapiMocks.createRequest({
          route: {
            settings: {
              auth: { mode: 'optional' },
            },
          },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);

        expect(kibanaRequest.route.options.authRequired).toBe('optional');
      });

      it('handles required auth: { mode: "try" } as "optional"', () => {
        const request = hapiMocks.createRequest({
          route: {
            settings: {
              auth: { mode: 'try' },
            },
          },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);

        expect(kibanaRequest.route.options.authRequired).toBe('optional');
      });

      it('throws on auth: strategy name', () => {
        const request = hapiMocks.createRequest({
          route: {
            settings: {
              auth: { strategies: ['session'] },
            },
          },
        });

        expect(() => CoreKibanaRequest.from(request)).toThrowErrorMatchingInlineSnapshot(
          `"unexpected authentication options: {\\"strategies\\":[\\"session\\"]} for route: /"`
        );
      });

      it('throws on auth: { mode: unexpected mode }', () => {
        const request = hapiMocks.createRequest({
          route: {
            settings: {
              auth: { mode: undefined },
            },
          },
        });

        expect(() => CoreKibanaRequest.from(request)).toThrowErrorMatchingInlineSnapshot(
          `"unexpected authentication options: {} for route: /"`
        );
      });
    });

    describe('route.options.security property', () => {
      it('handles required authc: undefined', () => {
        const request = hapiMocks.createRequest({
          route: {
            settings: {
              app: {
                security: { authc: undefined },
              },
            },
          },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);

        expect(kibanaRequest.route.options.authRequired).toBe(true);
      });

      it('handles required authc: { enabled: undefined }', () => {
        const request = hapiMocks.createRequest({
          route: {
            settings: {
              app: {
                security: { authc: { enabled: undefined } },
              },
            },
          },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);

        expect(kibanaRequest.route.options.authRequired).toBe(true);
      });

      it('handles required authc: { enabled: true }', () => {
        const request = hapiMocks.createRequest({
          route: {
            settings: {
              app: {
                security: { authc: { enabled: true } },
              },
            },
          },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);

        expect(kibanaRequest.route.options.authRequired).toBe(true);
      });

      it('handles required authz simple config', () => {
        const security: RouteSecurity = {
          authz: {
            requiredPrivileges: ['privilege1'],
          },
        };
        const request = hapiMocks.createRequest({
          route: {
            settings: {
              app: {
                security,
              },
            },
          },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);

        expect(kibanaRequest.route.options.security).toEqual(security);
      });

      it('handles required authz complex config', () => {
        const security: RouteSecurity = {
          authz: {
            requiredPrivileges: [
              {
                allRequired: ['privilege1'],
                anyRequired: ['privilege2', 'privilege3'],
              },
            ],
          },
        };
        const request = hapiMocks.createRequest({
          route: {
            settings: {
              app: {
                security,
              },
            },
          },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);

        expect(kibanaRequest.route.options.security).toEqual(security);
      });

      it('handles required authz config for the route with RouteSecurityGetter', () => {
        const security: RouteSecurity = {
          authz: {
            requiredPrivileges: [
              {
                allRequired: ['privilege1'],
                anyRequired: ['privilege2', 'privilege3'],
              },
            ],
          },
        };
        const request = hapiMocks.createRequest({
          route: {
            settings: {
              app: {
                // security is a getter function only for the versioned routes
                security: () => security,
              },
            },
          },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);

        expect(kibanaRequest.route.options.security).toEqual(security);
      });
    });

    describe('route.options.httpResponseLogLevel property', () => {
      it.each`
        value        | expected
        ${'info'}    | ${'info'}
        ${undefined} | ${undefined}
      `('handles httpResponseLogLevel: $value', ({ value, expected }) => {
        const request = hapiMocks.createRequest({
          route: {
            settings: {
              app: {
                httpResponseLogLevel: value,
              },
            },
          },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);

        expect(kibanaRequest.route.options.httpResponseLogLevel).toBe(expected);
      });
    });

    describe('route.options.excludeFromRateLimiter property', () => {
      it.each`
        value        | expected
        ${true}      | ${true}
        ${false}     | ${false}
        ${undefined} | ${undefined}
      `('handles excludeFromRateLimiter: ${value}', ({ value, expected }) => {
        const request = hapiMocks.createRequest({
          route: {
            settings: {
              app: {
                excludeFromRateLimiter: value,
              },
            },
          },
        });
        const kibanaRequest = CoreKibanaRequest.from(request);

        expect(kibanaRequest.route.options.excludeFromRateLimiter).toBe(expected);
      });
    });

    describe('RouteSchema type inferring', () => {
      it('should work with config-schema', () => {
        const body = Buffer.from('body!');
        const request = {
          ...hapiMocks.createRequest({
            params: { id: 'params' },
            query: { search: 'query' },
          }),
          payload: body, // Set outside because the mock is using `merge` by lodash and breaks the Buffer into arrays
        } as any;
        const kibanaRequest = CoreKibanaRequest.from(request, {
          params: schema.object({ id: schema.string() }),
          query: schema.object({ search: schema.string() }),
          body: schema.buffer(),
        });
        expect(kibanaRequest.params).toStrictEqual({ id: 'params' });
        expect(kibanaRequest.params.id.toUpperCase()).toEqual('PARAMS'); // infers it's a string
        expect(kibanaRequest.query).toStrictEqual({ search: 'query' });
        expect(kibanaRequest.query.search.toUpperCase()).toEqual('QUERY'); // infers it's a string
        expect(kibanaRequest.body).toEqual(body);
        expect(kibanaRequest.body.byteLength).toBeGreaterThan(0); // infers it's a buffer
      });

      it('should work with ValidationFunction', () => {
        const body = Buffer.from('body!');
        const request = {
          ...hapiMocks.createRequest({
            params: { id: 'params' },
            query: { search: 'query' },
          }),
          payload: body, // Set outside because the mock is using `merge` by lodash and breaks the Buffer into arrays
        } as any;
        const kibanaRequest = CoreKibanaRequest.from(request, {
          params: schema.object({ id: schema.string() }),
          query: schema.object({ search: schema.string() }),
          body: (data, { ok, badRequest }) => {
            if (Buffer.isBuffer(data)) {
              return ok(data);
            } else {
              return badRequest('It should be a Buffer', []);
            }
          },
        });
        expect(kibanaRequest.params).toStrictEqual({ id: 'params' });
        expect(kibanaRequest.params.id.toUpperCase()).toEqual('PARAMS'); // infers it's a string
        expect(kibanaRequest.query).toStrictEqual({ search: 'query' });
        expect(kibanaRequest.query.search.toUpperCase()).toEqual('QUERY'); // infers it's a string
        expect(kibanaRequest.body).toEqual(body);
        expect(kibanaRequest.body.byteLength).toBeGreaterThan(0); // infers it's a buffer
      });
    });

    describe('isFakeRequest', () => {
      it('should be false', () => {
        const request = hapiMocks.createRequest({});
        const kibanaRequest = CoreKibanaRequest.from(request);
        expect(kibanaRequest.isFakeRequest).toBe(false);
      });
    });
  });

  describe('using fake requests', () => {
    describe('isFakeRequest', () => {
      it('should be true', () => {
        const request: FakeRawRequest = {
          headers: {},
        };
        const kibanaRequest = CoreKibanaRequest.from(request);
        expect(kibanaRequest.isFakeRequest).toBe(true);
      });
    });

    describe('httpVersion', () => {
      it('should be 1.0', () => {
        const request: FakeRawRequest = {
          headers: {},
        };
        const kibanaRequest = CoreKibanaRequest.from(request);
        expect(kibanaRequest.httpVersion).toEqual('1.0');
      });
    });

    describe('headers', () => {
      it('returns the correct headers', () => {
        const request: FakeRawRequest = {
          headers: {
            foo: 'bar',
            hello: 'dolly',
          },
        };
        const kibanaRequest = CoreKibanaRequest.from(request);
        expect(kibanaRequest.headers).toEqual({
          foo: 'bar',
          hello: 'dolly',
        });
      });
    });

    describe('auth', () => {
      it('returns the correct value for isAuthenticated', () => {
        expect(
          CoreKibanaRequest.from({
            headers: {},
            path: '/',
            auth: { isAuthenticated: true },
          }).auth.isAuthenticated
        ).toEqual(true);
        expect(
          CoreKibanaRequest.from({
            headers: {},
            path: '/',
            auth: { isAuthenticated: false },
          }).auth.isAuthenticated
        ).toEqual(false);
      });
    });
  });
});
