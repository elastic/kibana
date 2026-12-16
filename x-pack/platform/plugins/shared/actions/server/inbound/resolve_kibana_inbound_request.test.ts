/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { DiagnosticResult, TransportResult } from '@elastic/elasticsearch';
import { errors } from '@elastic/elasticsearch';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import type { KibanaRequest } from '@kbn/core/server';
import { CLOUD_SERVICE_ACCOUNT_REALM_TYPE } from '@kbn/core-security-common';
import {
  ES_CLIENT_AUTHENTICATION_HEADER,
  isExternalUiamCredential,
} from '@kbn/core-security-server';
import type { UiamTokenExchange } from '@kbn/security-plugin-types-server';

import { resolveKibanaInboundRequest } from './resolve_kibana_inbound_request';

const unauthorized = (statusCode: number) =>
  new errors.ResponseError({
    body: {},
    statusCode,
    headers: {},
    warnings: [],
    meta: {} as DiagnosticResult['meta'],
  } as TransportResult);

const createClient = () => {
  const client = elasticsearchClientMock.createClusterClient();
  authenticate(client).mockResolvedValue({ username: 'elastic' } as never);
  return client;
};

const authenticate = (client: ReturnType<typeof createClient>) =>
  client.asScoped().asCurrentUser.security.authenticate;

const resolve = (
  authorization: string | undefined,
  client: ReturnType<typeof createClient>,
  getKibanaRequestAccess: () => Promise<boolean> = async () => true
) =>
  resolveKibanaInboundRequest({
    inboundRequest: httpServerMock.createKibanaRequest({
      headers: authorization === undefined ? {} : { authorization },
    }),
    spaceId: 'default',
    elasticsearchClient: client,
    getKibanaRequestAccess,
    getUiamTokenExchange: async () => undefined,
  });

describe('resolveKibanaInboundRequest', () => {
  const apiKey = Buffer.from('es-id:es-secret').toString('base64');

  it('returns a request when Elasticsearch accepts a normal ApiKey', async () => {
    const client = createClient();
    const request = await resolve(`ApiKey ${apiKey}`, client);

    expect(request?.request.headers.authorization).toBe(`ApiKey ${apiKey}`);
    expect(request && isExternalUiamCredential(request.request)).toBe(false);
    expect(authenticate(client)).toHaveBeenCalledTimes(1);
  });

  it('accepts a user-created UIAM ApiKey without the shared secret', async () => {
    const client = createClient();
    const request = await resolve('ApiKey essu_install_key', client);

    expect(request?.request.headers.authorization).toBe('ApiKey essu_install_key');
    expect(request && isExternalUiamCredential(request.request)).toBe(true);
    expect(authenticate(client)).toHaveBeenCalledTimes(1);
  });

  it('unwraps a base64(id:essu_…) grant and authenticates the raw UIAM secret', async () => {
    const client = createClient();
    const envelope = Buffer.from('es-id:essu_granted_key').toString('base64');
    const request = await resolve(`ApiKey ${envelope}`, client);

    expect(request?.request.headers.authorization).toBe('ApiKey essu_granted_key');
    expect(request && isExternalUiamCredential(request.request)).toBe(true);
    expect(authenticate(client)).toHaveBeenCalledTimes(1);
  });

  it('accepts a Kibana-granted UIAM ApiKey after the first attempt is rejected', async () => {
    const client = createClient();
    authenticate(client).mockRejectedValueOnce(unauthorized(401));
    const request = await resolve('ApiKey essu_granted_key', client);

    expect(request?.request.headers.authorization).toBe('ApiKey essu_granted_key');
    expect(request && isExternalUiamCredential(request.request)).toBe(false);
    expect(authenticate(client)).toHaveBeenCalledTimes(2);
  });

  it('returns undefined when both UIAM attempts are rejected', async () => {
    const client = createClient();
    authenticate(client).mockRejectedValue(unauthorized(401));

    await expect(resolve('ApiKey essu_install_key', client)).resolves.toBeUndefined();
    expect(authenticate(client)).toHaveBeenCalledTimes(2);
  });

  it('returns undefined when the ApiKey cannot access the space', async () => {
    const client = createClient();
    const getKibanaRequestAccess = jest.fn().mockResolvedValue(false);

    await expect(
      resolve(`ApiKey ${apiKey}`, client, getKibanaRequestAccess)
    ).resolves.toBeUndefined();
    expect(authenticate(client)).toHaveBeenCalledTimes(1);
    expect(getKibanaRequestAccess).toHaveBeenCalledTimes(1);
  });

  it('does not retry a UIAM key Elasticsearch accepts when the space check fails', async () => {
    const client = createClient();

    await expect(
      resolve('ApiKey essu_install_key', client, async () => false)
    ).resolves.toBeUndefined();
    expect(authenticate(client)).toHaveBeenCalledTimes(1);
  });

  it('returns undefined when Elasticsearch rejects a normal ApiKey', async () => {
    const client = createClient();
    authenticate(client).mockRejectedValue(unauthorized(401));

    await expect(resolve(`ApiKey ${apiKey}`, client)).resolves.toBeUndefined();
    expect(authenticate(client)).toHaveBeenCalledTimes(1);
  });

  it('rethrows when Elasticsearch fails for a reason other than 401', async () => {
    const client = createClient();
    const failure = unauthorized(503);
    authenticate(client).mockRejectedValue(failure);

    await expect(resolve('ApiKey essu_install_key', client)).rejects.toBe(failure);
    await expect(resolve(`ApiKey ${apiKey}`, client)).rejects.toBe(failure);
    expect(authenticate(client)).toHaveBeenCalledTimes(2);
  });

  it('does not call Elasticsearch for a credential that is not an ApiKey', async () => {
    const client = createClient();

    await expect(resolve('ApiKey install-key', client)).resolves.toBeUndefined();
    await expect(resolve('Bearer credential.secret', client)).resolves.toBeUndefined();
    await expect(resolve(undefined, client)).resolves.toBeUndefined();
    expect(authenticate(client)).not.toHaveBeenCalled();
  });

  describe('UIAM service-account bearer', () => {
    const clientAuthentication = 'gateway-secret';
    const authorization = 'Bearer essu_exchange';
    const exchangedToken = 'essu_held_by_kibana';
    let exchangeInboundToken: jest.Mock;

    beforeEach(() => {
      exchangeInboundToken = jest.fn().mockResolvedValue(exchangedToken);
    });

    const serviceAccount = () =>
      ({
        username: 'sa-id',
        authentication_realm: {
          name: CLOUD_SERVICE_ACCOUNT_REALM_TYPE,
          type: CLOUD_SERVICE_ACCOUNT_REALM_TYPE,
        },
      }) as never;

    const inboundRequestFor = (
      extraHeaders: Record<string, string | string[] | undefined> = {
        [ES_CLIENT_AUTHENTICATION_HEADER]: clientAuthentication,
      }
    ) =>
      httpServerMock.createKibanaRequest({
        headers: { authorization, ...extraHeaders },
      });

    const resolveBearer = (
      client: ReturnType<typeof createClient>,
      extraHeaders: Record<string, string | string[] | undefined> = {
        [ES_CLIENT_AUTHENTICATION_HEADER]: clientAuthentication,
      },
      getKibanaRequestAccess: (request: KibanaRequest) => Promise<boolean> = async () => true,
      inboundRequest: KibanaRequest = inboundRequestFor(extraHeaders),
      getUiamTokenExchange: () => Promise<UiamTokenExchange | undefined> = async () => ({
        exchangeInboundToken,
      })
    ) =>
      resolveKibanaInboundRequest({
        inboundRequest,
        spaceId: 'default',
        elasticsearchClient: client,
        getKibanaRequestAccess,
        getUiamTokenExchange,
      });

    it('authenticates the route request and returns a schedule request with only the exchanged token', async () => {
      const client = createClient();
      authenticate(client).mockResolvedValue(serviceAccount());
      const getKibanaRequestAccess = jest.fn().mockResolvedValue(true);
      const inboundRequest = inboundRequestFor();

      const request = await resolveBearer(
        client,
        undefined,
        getKibanaRequestAccess,
        inboundRequest
      );

      expect(inboundRequest.isFakeRequest).toBe(false);
      expect(client.asScoped).toHaveBeenCalledWith(inboundRequest);
      expect(getKibanaRequestAccess).toHaveBeenCalledWith(inboundRequest);
      expect(exchangeInboundToken).toHaveBeenCalledWith(inboundRequest);
      expect(request?.request).not.toBe(inboundRequest);
      expect(request?.request.headers).toEqual({ authorization: `Bearer ${exchangedToken}` });
      expect(request?.request.isFakeRequest).toBe(true);
      expect(request?.request.spaceId).toBe('default');
      expect(request && isExternalUiamCredential(request.request)).toBe(false);
      expect(request).toEqual({ request: expect.anything() });
      expect(authenticate(client)).toHaveBeenCalledTimes(1);
    });

    it("never puts the caller's token or client authentication on the schedule request", async () => {
      const client = createClient();
      authenticate(client).mockResolvedValue(serviceAccount());

      const request = await resolveBearer(client);

      const headerValues = Object.values(request?.request.headers ?? {});
      expect(headerValues).not.toContain(authorization);
      expect(headerValues).not.toContain(clientAuthentication);
      expect(request?.request.headers).not.toHaveProperty(ES_CLIENT_AUTHENTICATION_HEADER);
    });

    it('returns undefined when this Kibana cannot exchange UIAM tokens', async () => {
      const client = createClient();
      authenticate(client).mockResolvedValue(serviceAccount());

      await expect(
        resolveBearer(
          client,
          undefined,
          async () => true,
          undefined,
          async () => undefined
        )
      ).resolves.toBeUndefined();
    });

    it.each([401, 403])(
      'returns undefined when UIAM refuses the exchange with %i',
      async (status) => {
        const client = createClient();
        authenticate(client).mockResolvedValue(serviceAccount());
        exchangeInboundToken.mockRejectedValue(new Boom.Boom('refused', { statusCode: status }));

        await expect(resolveBearer(client)).resolves.toBeUndefined();
      }
    );

    it.each([
      ['a UIAM 503', new Boom.Boom('unavailable', { statusCode: 503 })],
      ['a UIAM 500', new Boom.Boom('failed', { statusCode: 500 })],
      ['a network failure', new Error('connect ECONNREFUSED')],
    ])('rethrows %s, so the route answers 500 rather than 404', async (_, failure) => {
      const client = createClient();
      authenticate(client).mockResolvedValue(serviceAccount());
      exchangeInboundToken.mockRejectedValue(failure);

      await expect(resolveBearer(client)).rejects.toBe(failure);
    });

    it('returns undefined when the caller sent no client authentication', async () => {
      const client = createClient();
      client.asScoped.mockClear();

      await expect(resolveBearer(client, {})).resolves.toBeUndefined();
      expect(client.asScoped).not.toHaveBeenCalled();
    });

    it('returns undefined for a factory request and does not call Elasticsearch', async () => {
      const client = createClient();
      client.asScoped.mockClear();
      const inboundRequest = httpServerMock.createFakeKibanaRequest({
        headers: {
          authorization,
          [ES_CLIENT_AUTHENTICATION_HEADER]: clientAuthentication,
        },
      });

      await expect(
        resolveBearer(client, undefined, async () => true, inboundRequest)
      ).resolves.toBeUndefined();
      expect(client.asScoped).not.toHaveBeenCalled();
    });

    it('returns undefined for a user bearer and does not check space access', async () => {
      const client = createClient();
      authenticate(client).mockResolvedValue({
        username: 'user',
        authentication_realm: { name: 'cloud', type: 'cloud' },
      } as never);
      const getKibanaRequestAccess = jest.fn().mockResolvedValue(true);

      await expect(
        resolveBearer(client, undefined, getKibanaRequestAccess)
      ).resolves.toBeUndefined();
      expect(getKibanaRequestAccess).not.toHaveBeenCalled();
      expect(exchangeInboundToken).not.toHaveBeenCalled();
    });

    it('returns undefined when Elasticsearch rejects the bearer', async () => {
      const client = createClient();
      authenticate(client).mockRejectedValue(unauthorized(401));

      await expect(resolveBearer(client)).resolves.toBeUndefined();
      expect(authenticate(client)).toHaveBeenCalledTimes(1);
    });

    it('rethrows when Elasticsearch fails for a reason other than 401', async () => {
      const client = createClient();
      const failure = unauthorized(503);
      authenticate(client).mockRejectedValue(failure);

      await expect(resolveBearer(client)).rejects.toBe(failure);
    });

    it('returns undefined when the service account cannot access the space', async () => {
      const client = createClient();
      authenticate(client).mockResolvedValue(serviceAccount());

      await expect(resolveBearer(client, undefined, async () => false)).resolves.toBeUndefined();
      expect(authenticate(client)).toHaveBeenCalledTimes(1);
      expect(exchangeInboundToken).not.toHaveBeenCalled();
    });

    it('does not call Elasticsearch for a bearer longer than 8192 characters', async () => {
      const client = createClient();
      client.asScoped.mockClear();
      const credential = `essu_${'a'.repeat(8192)}`;
      const inboundRequest = httpServerMock.createKibanaRequest({
        headers: {
          authorization: `Bearer ${credential}`,
          [ES_CLIENT_AUTHENTICATION_HEADER]: clientAuthentication,
        },
      });

      await expect(
        resolveKibanaInboundRequest({
          inboundRequest,
          spaceId: 'default',
          elasticsearchClient: client,
          getKibanaRequestAccess: async () => true,
          getUiamTokenExchange: async () => ({ exchangeInboundToken }),
        })
      ).resolves.toBeUndefined();
      expect(client.asScoped).not.toHaveBeenCalled();
    });
  });
});
