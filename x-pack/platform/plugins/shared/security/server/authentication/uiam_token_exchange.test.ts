/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';

import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { kibanaRequestFactory } from '@kbn/core-http-server-utils';
import { HTTPAuthorizationHeader } from '@kbn/core-security-server';

import { UiamInboundTokenExchange } from './uiam_token_exchange';
import { ES_CLIENT_AUTHENTICATION_HEADER } from '../../common/constants';
import { uiamServiceMock } from '../uiam/uiam_service.mock';

const RELAY_TOKEN = 'essu_relay-token';
const RELAY_CLIENT_AUTHENTICATION = 'relay-client-authentication';

const createInboundRequest = (headers: Record<string, string> = {}) =>
  httpServerMock.createKibanaRequest({
    headers: {
      authorization: `Bearer ${RELAY_TOKEN}`,
      [ES_CLIENT_AUTHENTICATION_HEADER]: RELAY_CLIENT_AUTHENTICATION,
      ...headers,
    },
  });

describe('UiamInboundTokenExchange', () => {
  let uiam: ReturnType<typeof uiamServiceMock.create>;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  let tokenExchange: UiamInboundTokenExchange;

  beforeEach(() => {
    uiam = uiamServiceMock.create();
    logger = loggingSystemMock.createLogger();
    tokenExchange = new UiamInboundTokenExchange({ logger, uiam });
  });

  it("exchanges the presented token with the presenting service's own client authentication", async () => {
    uiam.exchangeToken.mockResolvedValue({ type: 'organization', token: 'essu_exchanged' });

    await expect(tokenExchange.exchangeInboundToken(createInboundRequest())).resolves.toBe(
      'essu_exchanged'
    );

    expect(uiam.exchangeToken).toHaveBeenCalledTimes(1);
    const [authorization, clientAuthentication] = uiam.exchangeToken.mock.calls[0];
    expect(authorization).toEqual(new HTTPAuthorizationHeader('Bearer', RELAY_TOKEN));
    expect(clientAuthentication).toEqual({ sharedSecret: RELAY_CLIENT_AUTHENTICATION });
  });

  it('forwards the caller abort signal to UIAM', async () => {
    const controller = new AbortController();

    await tokenExchange.exchangeInboundToken(createInboundRequest(), controller.signal);

    expect(uiam.exchangeToken).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      controller.signal
    );
  });

  it('refuses a fake request', async () => {
    const fakeRequest = kibanaRequestFactory({
      headers: {
        authorization: `Bearer ${RELAY_TOKEN}`,
        [ES_CLIENT_AUTHENTICATION_HEADER]: RELAY_CLIENT_AUTHENTICATION,
      },
    });

    await expect(tokenExchange.exchangeInboundToken(fakeRequest)).rejects.toThrow(
      'only be exchanged from a real inbound request'
    );
    expect(uiam.exchangeToken).not.toHaveBeenCalled();
  });

  it.each([
    ['an ApiKey credential', { authorization: 'ApiKey essu_relay-key' }],
    ['a non-UIAM bearer token', { authorization: 'Bearer es-native-token' }],
  ])('refuses %s', async (_, headers) => {
    await expect(tokenExchange.exchangeInboundToken(createInboundRequest(headers))).rejects.toThrow(
      'requires a UIAM bearer token'
    );
    expect(uiam.exchangeToken).not.toHaveBeenCalled();
  });

  it('refuses a request without client authentication, so Kibana never vouches for the token', async () => {
    const request = httpServerMock.createKibanaRequest({
      headers: { authorization: `Bearer ${RELAY_TOKEN}` },
    });

    await expect(tokenExchange.exchangeInboundToken(request)).rejects.toThrow(
      `requires the presenting service's ${ES_CLIENT_AUTHENTICATION_HEADER} header`
    );
    expect(uiam.exchangeToken).not.toHaveBeenCalled();
  });

  it('propagates UIAM failures unchanged', async () => {
    const failure = Boom.unauthorized('invalid client authentication');
    uiam.exchangeToken.mockRejectedValue(failure);

    await expect(tokenExchange.exchangeInboundToken(createInboundRequest())).rejects.toBe(failure);
  });

  it.each([
    ['carries no token', { type: 'organization' }],
    ['carries a token that is not a UIAM credential', { token: 'not-a-uiam-token' }],
  ])('rejects a response that %s, without logging the response', async (_, response) => {
    uiam.exchangeToken.mockResolvedValue(response);

    await expect(tokenExchange.exchangeInboundToken(createInboundRequest())).rejects.toThrow(
      'UIAM did not return a properly formatted token for the exchange'
    );
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('failed validation'));
    for (const call of logger.error.mock.calls) {
      expect(String(call[0])).not.toContain('not-a-uiam-token');
    }
  });
});
