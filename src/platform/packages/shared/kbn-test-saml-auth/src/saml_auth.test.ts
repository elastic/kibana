/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ToolingLog } from '@kbn/tooling-log';
import { createSAMLResponse as createMockedSAMLResponse } from '@kbn/mock-idp-utils';
import zlib from 'zlib';
import { setTimeout as delay } from 'timers/promises';

import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import type { CloudSessionCache, CloudSessionKey } from './cloud_session_cache';
import {
  createCloudSAMLSession,
  createCloudSession,
  createCustomRealmSAMLSession,
  createSAMLRequest,
  createSAMLResponse,
  finishSAMLHandshake,
} from './saml_auth';

jest.mock('@kbn/mock-idp-utils', () => ({
  ...jest.requireActual('@kbn/mock-idp-utils'),
  createSAMLResponse: jest.fn(),
}));

const createMockedSAMLResponseMock = createMockedSAMLResponse as jest.MockedFunction<
  typeof createMockedSAMLResponse
>;

const fetchMock = jest.spyOn(global, 'fetch');

jest.mock('timers/promises', () => ({
  setTimeout: jest.fn(() => Promise.resolve()),
}));

const jsonResponse = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status });

const responseWithSetCookie = (data: unknown, setCookies: string[], status: number) =>
  // jsdom's Headers polyfill doesn't preserve multiple set-cookie entries when set
  // via the array-of-tuples form, so the helper joins them into a single header value.
  // Tests in this file only ever set one cookie, so the join is equivalent.
  new Response(JSON.stringify(data), {
    status,
    headers: { 'set-cookie': setCookies.join(', ') },
  });

describe('saml_auth', () => {
  const log = new ToolingLog();

  describe('createCloudSession', () => {
    let nowMs: number;
    let nowSpy: jest.SpyInstance;
    let randomSpy: jest.SpyInstance;

    beforeEach(() => {
      nowMs = 0;
      nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => nowMs);
      randomSpy = jest.spyOn(Math, 'random').mockReturnValue(0);
      (delay as jest.Mock).mockImplementation(async (ms: number) => {
        nowMs += ms;
      });
    });

    afterEach(() => {
      nowSpy.mockRestore();
      randomSpy.mockRestore();
      (delay as jest.Mock).mockImplementation(() => Promise.resolve());
      jest.clearAllMocks();
    });

    test('returns token value', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse({ token: 'mocked_token' }, 200));

      const sessionToken = await createCloudSession({
        hostname: 'cloud',
        email: 'viewer@elastic.co',
        password: 'changeme',
        log,
      });
      expect(sessionToken).toBe('mocked_token');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    test('retries until response has the token value', async () => {
      fetchMock
        .mockResolvedValueOnce(jsonResponse({ message: 'no token' }, 503))
        .mockResolvedValueOnce(jsonResponse({ message: 'no token' }, 503))
        .mockResolvedValueOnce(jsonResponse({ token: 'mocked_token' }, 200));

      const sessionToken = await createCloudSession({
        hostname: 'cloud',
        email: 'viewer@elastic.co',
        password: 'changeme',
        log,
        retryBudgetMs: 10_000,
      });

      expect(sessionToken).toBe('mocked_token');
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    test('retries and throws error when response code is not 200', async () => {
      // Each retry consumes the body, so we need a fresh Response per call.
      fetchMock.mockImplementation(async () => jsonResponse({ message: 'no token' }, 503));

      await expect(
        createCloudSession({
          hostname: 'cloud',
          email: 'viewer@elastic.co',
          password: 'changeme',
          log,
          retryBudgetMs: 10_000,
        })
      ).rejects.toThrow(
        `Failed to create the new cloud session: 'POST https://cloud/api/v1/saas/auth/_login' returned 503`
      );
      // the last attempt is made with the time left, a retry needs at least 5 s for the attempt
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    test('fails without retry when response has no token value', async () => {
      // Each retry consumes the body, so we need a fresh Response per call.
      fetchMock.mockImplementation(async () =>
        jsonResponse({ user_id: 1234, okta_session_id: 5678, authenticated: false }, 200)
      );

      await expect(
        createCloudSession({
          hostname: 'cloud',
          email: 'viewer@elastic.co',
          password: 'changeme',
          log,
        })
      ).rejects.toThrow(
        `Failed to create the new cloud session: token is missing in response data\n{"user_id":"REDACTED","okta_session_id":"REDACTED","authenticated":false}`
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    test('throws on an invalid retry budget', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ message: 'no token' }, 503));

      await expect(
        createCloudSession({
          hostname: 'cloud',
          email: 'viewer@elastic.co',
          password: 'changeme',
          log,
          retryBudgetMs: 0,
        })
      ).rejects.toThrow('Invalid Cloud login retry budget: 0');
    });

    test(`should fail without retry when response has 'mfa_required: true'`, async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({ user_id: 12345, authenticated: false, mfa_required: true }, 200)
      );

      await expect(
        createCloudSession({
          hostname: 'cloud',
          email: 'viewer@elastic.co',
          password: 'changeme',
          log,
        })
      ).rejects.toThrow(
        'Failed to create the new cloud session: MFA must be disabled for the test account'
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    test('honors Retry-After on 429 and spreads the next attempt', async () => {
      fetchMock
        .mockResolvedValueOnce(
          new Response(null, { status: 429, headers: { 'retry-after': '45' } })
        )
        .mockResolvedValueOnce(jsonResponse({ token: 'recovered' }));

      await expect(
        createCloudSession({
          hostname: 'cloud',
          email: 'viewer@elastic.co',
          password: 'changeme',
          log,
          retryBudgetMs: 120_000,
        })
      ).resolves.toBe('recovered');
      expect((delay as jest.Mock).mock.calls[0][0]).toBeGreaterThanOrEqual(45_000);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    describe('when Cloud is slow to answer', () => {
      /** Answers 429 after 'responseMs' of the fake clock, the way a rate limiting console does. */
      const mockSlowRateLimit = (responseMs: number) =>
        fetchMock.mockImplementation(async () => {
          nowMs += responseMs;
          return new Response(null, { status: 429 });
        });

      test('stops once the time left is too short for another answer', async () => {
        mockSlowRateLimit(21_000);

        await expect(
          createCloudSession({
            hostname: 'cloud',
            email: 'viewer@elastic.co',
            password: 'changeme',
            log,
            retryBudgetMs: 120_000,
          })
          // the real rate limiting is reported, not an abort of an attempt that never had time
        ).rejects.toThrow('returned 429');

        // a fifth attempt would have had ~5 s of the budget left, far less than the 21 s Cloud
        // takes to answer, so it is not made
        expect(fetchMock).toHaveBeenCalledTimes(4);
        expect(nowMs).toBeLessThanOrEqual(120_000);
      });

      test('keeps the short floor for an endpoint that fails fast', async () => {
        mockSlowRateLimit(100);

        await expect(
          createCloudSession({
            hostname: 'cloud',
            email: 'viewer@elastic.co',
            password: 'changeme',
            log,
            retryBudgetMs: 120_000,
          })
        ).rejects.toThrow('returned 429');

        // cheap attempts are not held to the slow endpoint's headroom, so the budget buys many
        expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(8);
      });

      test('reports the rate limiting rather than the abort when the budget runs out', async () => {
        const errorSpy = jest.spyOn(log, 'error').mockImplementation(() => true);
        mockSlowRateLimit(21_000);

        await expect(
          createCloudSession({
            hostname: 'cloud',
            email: 'viewer@elastic.co',
            password: 'changeme',
            log,
            retryBudgetMs: 120_000,
          })
        ).rejects.toThrow('returned 429');

        expect(errorSpy).toHaveBeenCalledWith(
          expect.stringContaining('Cloud request retry budget exhausted after 4 attempt(s)')
        );
        expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('returned 429'));
        expect(errorSpy).not.toHaveBeenCalledWith(expect.stringContaining('AbortError'));
        errorSpy.mockRestore();
      });
    });

    describe('when Cloud asks to wait', () => {
      const login = (hostname: string, retryBudgetMs: number) =>
        createCloudSession({
          hostname,
          email: 'viewer@elastic.co',
          password: 'changeme',
          log,
          retryBudgetMs,
        });

      test('fails at once when the wait is longer than the budget', async () => {
        fetchMock.mockImplementation(
          async () => new Response(null, { status: 429, headers: { 'retry-after': '300' } })
        );

        await expect(login('cloud', 60_000)).rejects.toThrow('Retry-After: 300');
        expect(fetchMock).toHaveBeenCalledTimes(1);
      });

      test('waits for the whole wait Cloud asks for when the budget allows it', async () => {
        fetchMock
          .mockResolvedValueOnce(
            new Response(null, { status: 429, headers: { 'retry-after': '100' } })
          )
          .mockResolvedValueOnce(jsonResponse({ token: 'recovered' }));

        await expect(login('cloud', 200_000)).resolves.toBe('recovered');
        expect((delay as jest.Mock).mock.calls.at(-1)?.[0]).toBeGreaterThanOrEqual(100_000);
        expect(fetchMock).toHaveBeenCalledTimes(2);
      });

      test('keeps trying while time is left when Cloud asks for a short wait', async () => {
        fetchMock.mockImplementation(
          async () => new Response(null, { status: 429, headers: { 'retry-after': '1' } })
        );

        await expect(login('cloud', 40_000)).rejects.toThrow('returned 429');
        // the backoff is shortened to what is left, instead of ending the budget with 7 s to spare
        expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(6);
      });

      test('falls back to the backoff for a response without Retry-After', async () => {
        fetchMock
          .mockResolvedValueOnce(new Response(null, { status: 503 }))
          .mockResolvedValueOnce(jsonResponse({ token: 'recovered' }));

        await expect(login('cloud', 60_000)).resolves.toBe('recovered');
        // only the backoff between the two attempts waited, and it is the backoff, not a long wait
        expect((delay as jest.Mock).mock.calls).toHaveLength(1);
        expect((delay as jest.Mock).mock.calls[0][0]).toBeLessThanOrEqual(5_000);
      });
    });

    test('logs the status code, Retry-After and the time left for every retry', async () => {
      const warningSpy = jest.spyOn(log, 'warning').mockImplementation(() => true);
      fetchMock
        .mockResolvedValueOnce(
          new Response(null, { status: 429, headers: { 'retry-after': '45' } })
        )
        .mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockResolvedValueOnce(jsonResponse({ token: 'recovered' }));

      await createCloudSession({
        hostname: 'cloud',
        email: 'viewer@elastic.co',
        password: 'changeme',
        log,
        retryBudgetMs: 120_000,
      });

      const messages = warningSpy.mock.calls.map(([message]) => String(message));
      expect(messages[0]).toContain('returned 429; Retry-After: 45');
      expect(messages[0]).toContain('Attempt 1 failed');
      expect(messages[0]).toContain('(Retry-After)');
      expect(messages[1]).toContain('returned 503; Retry-After: not sent');
      expect(messages[1]).toContain('(backoff)');
      expect(messages[1]).toMatch(/\d+ ms of the retry budget left/);
      warningSpy.mockRestore();
    });

    test('honors HTTP-date Retry-After on 503', async () => {
      nowMs = Date.UTC(2026, 11, 8, 6, 47, 0);
      fetchMock
        .mockResolvedValueOnce(
          new Response(null, {
            status: 503,
            headers: { 'retry-after': new Date(nowMs + 40_000).toUTCString() },
          })
        )
        .mockResolvedValueOnce(jsonResponse({ token: 'recovered' }));

      await expect(
        createCloudSession({
          hostname: 'cloud',
          email: 'viewer@elastic.co',
          password: 'changeme',
          log,
          retryBudgetMs: 120_000,
        })
      ).resolves.toBe('recovered');
      expect((delay as jest.Mock).mock.calls[0][0]).toBeGreaterThanOrEqual(40_000);
    });

    test('does not wait beyond its retry deadline', async () => {
      fetchMock.mockResolvedValueOnce(
        new Response(null, {
          status: 429,
          headers: { 'retry-after': '180' },
        })
      );

      await expect(
        createCloudSession({
          hostname: 'cloud',
          email: 'viewer@elastic.co',
          password: 'changeme',
          log,
          retryBudgetMs: 120_000,
        })
      ).rejects.toThrow('returned 429');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(delay).not.toHaveBeenCalled();
    });

    test('fails fast on credential errors', async () => {
      fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }));
      await expect(
        createCloudSession({
          hostname: 'cloud',
          email: 'viewer@elastic.co',
          password: 'changeme',
          log,
        })
      ).rejects.toThrow('returned 401');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    test('retries a transient network error', async () => {
      fetchMock
        .mockRejectedValueOnce(new TypeError('fetch failed'))
        .mockResolvedValueOnce(jsonResponse({ token: 'recovered' }));

      await expect(
        createCloudSession({
          hostname: 'cloud',
          email: 'viewer@elastic.co',
          password: 'changeme',
          log,
          retryBudgetMs: 10_000,
        })
      ).resolves.toBe('recovered');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    test('does not retry an error that is not a network failure', async () => {
      fetchMock.mockRejectedValueOnce(new TypeError('Cannot read properties of undefined'));

      await expect(
        createCloudSession({
          hostname: 'cloud',
          email: 'viewer@elastic.co',
          password: 'changeme',
          log,
          retryBudgetMs: 10_000,
        })
      ).rejects.toThrow('Cannot read properties of undefined');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    test('waits for the first retry longer than a few seconds', async () => {
      fetchMock
        .mockResolvedValueOnce(new Response(null, { status: 429 }))
        .mockResolvedValueOnce(jsonResponse({ token: 'recovered' }));

      await createCloudSession({
        hostname: 'cloud',
        email: 'viewer@elastic.co',
        password: 'changeme',
        log,
        retryBudgetMs: 60_000,
      });
      expect((delay as jest.Mock).mock.calls[0][0]).toBeGreaterThanOrEqual(2_500);
    });
  });

  describe('createSAMLRequest', () => {
    afterEach(() => {
      jest.clearAllMocks();
    });

    test('returns { location, sid }', async () => {
      fetchMock.mockResolvedValue(
        responseWithSetCookie(
          { location: 'https://cloud.test/saml?SAMLRequest=fVLLbtswEPwVgXe9K6%2F' },
          [`sid=Fe26.2**1234567890; Secure; HttpOnly; Path=/`],
          200
        )
      );

      const response = await createSAMLRequest('https://kbn.test.co', '8.12.0', log);
      expect(response).toStrictEqual({
        location: 'https://cloud.test/saml?SAMLRequest=fVLLbtswEPwVgXe9K6%2F',
        sid: 'Fe26.2**1234567890',
      });
    });

    test(`throws error when response has no 'set-cookie' header`, async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({ location: 'https://cloud.test/saml?SAMLRequest=fVLLbtswEPwVgXe9K6%2F' }, 200)
      );

      await expect(createSAMLRequest('https://kbn.test.co', '8.12.0', log)).rejects.toThrow(
        /Failed to parse cookie from SAML response headers: no 'set-cookie' header, response.data:/
      );
    });

    test('throws error when location is not a valid url', async () => {
      fetchMock.mockResolvedValue(
        responseWithSetCookie(
          { location: 'http/.test' },
          [`sid=Fe26.2**1234567890; Secure; HttpOnly; Path=/`],
          200
        )
      );

      await expect(createSAMLRequest('https://kbn.test.co', '8.12.0', log)).rejects.toThrow(
        `Location from Kibana SAML request is not a valid url: http/.test`
      );
    });

    test('throws error when response has no location', async () => {
      const data = { error: 'mocked error' };
      fetchMock.mockResolvedValue(
        responseWithSetCookie(data, [`sid=Fe26.2**1234567890; Secure; HttpOnly; Path=/`], 200)
      );

      await expect(createSAMLRequest('https://kbn.test.co', '8.12.0', log)).rejects.toThrow(
        `Failed to get location from SAML response data: ${JSON.stringify(data)}`
      );
    });

    test(`uses 'cloud-saml-kibana' provider by default`, async () => {
      fetchMock.mockResolvedValue(
        responseWithSetCookie(
          { location: 'https://cloud.test/saml?SAMLRequest=fVLLbtswEPwVgXe9K6%2F' },
          [`sid=Fe26.2**1234567890; Secure; HttpOnly; Path=/`],
          200
        )
      );

      await createSAMLRequest('https://kbn.test.co', '8.12.0', log);
      expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toMatchObject({
        providerType: 'saml',
        providerName: 'cloud-saml-kibana',
      });
    });

    test('uses the provided provider name', async () => {
      fetchMock.mockResolvedValue(
        responseWithSetCookie(
          { location: 'https://cloud.test/saml?SAMLRequest=fVLLbtswEPwVgXe9K6%2F' },
          [`sid=Fe26.2**1234567890; Secure; HttpOnly; Path=/`],
          200
        )
      );

      await createSAMLRequest('https://kbn.test.co', '8.12.0', log, 'qaf');
      expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toMatchObject({
        providerType: 'saml',
        providerName: 'qaf',
      });
    });
  });

  describe('createCustomRealmSAMLSession', () => {
    const kbnHost = 'https://kbn.test.co';
    const acsUrl = `${kbnHost}/api/security/saml/callback`;
    const requestId = '_a1b2c3d4e5';
    const samlRequest = zlib
      .deflateRawSync(
        `<saml2p:AuthnRequest xmlns:saml2p="urn:oasis:names:tc:SAML:2.0:protocol" ID="${requestId}" AssertionConsumerServiceURL="${acsUrl}" Version="2.0"><saml2:Issuer xmlns:saml2="urn:oasis:names:tc:SAML:2.0:assertion">${kbnHost}/</saml2:Issuer></saml2p:AuthnRequest>`
      )
      .toString('base64');
    const location = `http://localhost:5601/mock_idp/login?SAMLRequest=${encodeURIComponent(
      samlRequest
    )}`;
    const params = {
      providerName: 'qaf',
      kbnHost,
      kbnVersion: '9.3.0',
      username: 'elastic_custom_role_worker_1',
      email: 'elastic_custom_role_worker_1@elastic.co',
      fullname: 'test custom_role_worker_1',
      role: 'custom_role_worker_1',
      log,
    };

    beforeEach(() => {
      jest.clearAllMocks();
      createMockedSAMLResponseMock.mockResolvedValue('mockedSAMLResponse');
    });

    test('completes SP-initiated login through the given provider', async () => {
      fetchMock
        .mockResolvedValueOnce(
          responseWithSetCookie(
            { location },
            [`sid=intermediate_sid; Secure; HttpOnly; Path=/`],
            200
          )
        )
        .mockResolvedValueOnce(
          responseWithSetCookie({}, [`sid=session_sid; Secure; HttpOnly; Path=/`], 302)
        );

      const session = await createCustomRealmSAMLSession(params);

      expect(session.getCookieValue()).toBe('session_sid');
      expect(session.email).toBe(params.email);
      expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toMatchObject({
        providerName: 'qaf',
      });
      expect(createMockedSAMLResponseMock).toHaveBeenCalledWith({
        authnRequestId: requestId,
        acsUrl,
        username: params.username,
        full_name: params.fullname,
        email: params.email,
        roles: [params.role],
      });
      expect(fetchMock.mock.calls[1][0]).toBe(acsUrl);
      expect(fetchMock.mock.calls[1][1]!.headers).toMatchObject({ Cookie: 'sid=intermediate_sid' });
    });

    test('throws error when the redirect has no SAML AuthnRequest', async () => {
      fetchMock.mockResolvedValueOnce(
        responseWithSetCookie(
          { location: 'http://localhost:5601/mock_idp/login' },
          [`sid=intermediate_sid; Secure; HttpOnly; Path=/`],
          200
        )
      );

      await expect(createCustomRealmSAMLSession(params)).rejects.toThrow(
        `Failed to parse SAML AuthnRequest from 'qaf' redirect: http://localhost:5601/mock_idp/login`
      );
      expect(createMockedSAMLResponseMock).not.toHaveBeenCalled();
    });

    test('adds a signing certificate hint when the realm rejects the response', async () => {
      fetchMock
        .mockResolvedValueOnce(
          responseWithSetCookie(
            { location },
            [`sid=intermediate_sid; Secure; HttpOnly; Path=/`],
            200
          )
        )
        .mockResolvedValueOnce(new Response(null, { status: 401 }));

      await expect(createCustomRealmSAMLSession(params)).rejects.toThrow(
        /SAML callback failed: expected 302, got 401\nThe 'qaf' SAML realm rejected the mock IdP response/
      );
    });
  });

  describe('createSAMLResponse', () => {
    afterEach(() => {
      jest.clearAllMocks();
    });

    const location = 'https://cloud.test/saml?SAMLRequest=fVLLbtswEPwVgXe9K6%2F';
    const createSAMLResponseParams = {
      location,
      ecSession: 'mocked_token',
      email: 'viewer@elastic.co',
      kbnHost: 'https://kbn.test.co',
      log,
    };

    test('returns valid saml response', async () => {
      fetchMock.mockResolvedValueOnce(
        new Response(
          `<!DOCTYPE html><html lang="en"><head><title>Test</title></head><body><input type="hidden" name="SAMLResponse" value="PD94bWluc2U+"></body></html>`,
          { status: 200 }
        )
      );

      const actualResponse = await createSAMLResponse(createSAMLResponseParams);
      expect(actualResponse).toBe('PD94bWluc2U+');
    });

    test('throws error when failed to parse SAML response value', async () => {
      fetchMock.mockResolvedValueOnce(
        new Response(
          `<!DOCTYPE html><html lang="en"><head><title>Test</title></head><body></body></html>`,
          { status: 200 }
        )
      );

      await expect(createSAMLResponse(createSAMLResponseParams)).rejects
        .toThrow(`Failed to parse SAML response value.\nMost likely the 'viewer@elastic.co' user has no access to the cloud deployment.
Login to ${
        new URL(location).hostname
      } with the user from '.ftr/role_users.json' file and try to load
https://kbn.test.co in the same window.`);
    });
  });

  describe('createCloudSAMLSession', () => {
    const kbnHost = 'https://kbn.test.co';
    const location = 'https://cloud.test/saml?SAMLRequest=mocked_request';
    const params = {
      hostname: 'console.qa.cld.elstc.co',
      kbnHost,
      kbnVersion: '9.3.0',
      email: 'viewer@elastic.co',
      password: 'changeme',
      log,
    };

    let cachedTokens: Map<string, string>;
    let sessionCache: CloudSessionCache;
    let cacheDir: string;

    const mockLoginResponse = (token: string) => {
      fetchMock.mockResolvedValueOnce(jsonResponse({ token }, 200));
    };

    const mockSAMLRequestResponse = () => {
      fetchMock.mockResolvedValueOnce(
        responseWithSetCookie({ location }, [`sid=intermediate_sid; Path=/`], 200)
      );
    };

    // 'createSAMLRequest' -> 'createSAMLResponse' -> 'finishSAMLHandshake'
    const mockHandshakeResponses = () => {
      mockSAMLRequestResponse();
      fetchMock
        .mockResolvedValueOnce(
          new Response(
            `<!DOCTYPE html><html lang="en"><body><input type="hidden" name="SAMLResponse" value="PD94bWluc2U+"></body></html>`,
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(responseWithSetCookie({}, [`sid=session_sid; Path=/`], 302));
    };

    // Retries wait on a clock that only moves when a wait is requested, so tests do not take minutes.
    const withFakeClock = async <T>(run: (clock: { now: () => number }) => Promise<T>) => {
      let nowMs = 0;
      const nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => nowMs);
      const randomSpy = jest.spyOn(Math, 'random').mockReturnValue(0);
      (delay as jest.Mock).mockImplementation(async (ms: number) => {
        nowMs += ms;
      });
      try {
        return await run({ now: () => nowMs });
      } finally {
        nowSpy.mockRestore();
        randomSpy.mockRestore();
        (delay as jest.Mock).mockImplementation(() => Promise.resolve());
        fetchMock.mockReset();
      }
    };

    const getLoginCallsCount = () =>
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/api/v1/saas/auth/_login'))
        .length;

    beforeEach(async () => {
      jest.clearAllMocks();
      cachedTokens = new Map<string, string>();
      // The login lock is a real file next to the cache entries, so the fake cache needs a real
      // directory of its own.
      cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kbn-cloud-session-cache-'));
      const toKey = ({ hostname, email }: CloudSessionKey) => `${hostname}|${email}`;
      sessionCache = {
        dir: cacheDir,
        get: async (key) => cachedTokens.get(toKey(key)),
        set: async (key, token) => {
          cachedTokens.set(toKey(key), token);
        },
        delete: async (key) => {
          cachedTokens.delete(toKey(key));
        },
      };
    });

    afterEach(async () => {
      await fs.rm(cacheDir, { recursive: true, force: true });
    });

    test('logs in once and reuses the cached session for the next call', async () => {
      mockLoginResponse('mocked_token');
      mockHandshakeResponses();
      mockHandshakeResponses();

      const firstSession = await createCloudSAMLSession({ ...params, sessionCache });
      const secondSession = await createCloudSAMLSession({ ...params, sessionCache });

      expect(firstSession.getCookieValue()).toBe('session_sid');
      expect(secondSession.getCookieValue()).toBe('session_sid');
      expect(getLoginCallsCount()).toBe(1);
      // the cached session is sent to Cloud on both SAML response requests
      expect(fetchMock.mock.calls[2][1]!.headers).toMatchObject({
        Cookie: 'ec_session=mocked_token',
      });
      expect(fetchMock.mock.calls[5][1]!.headers).toMatchObject({
        Cookie: 'ec_session=mocked_token',
      });
    });

    test('logs in for every call when the session cache is not set', async () => {
      mockLoginResponse('mocked_token');
      mockHandshakeResponses();
      mockLoginResponse('other_token');
      mockHandshakeResponses();

      await createCloudSAMLSession(params);
      await createCloudSAMLSession(params);

      expect(getLoginCallsCount()).toBe(2);
    });

    test('logs in again when the cached session is rejected by Cloud', async () => {
      mockLoginResponse('expired_token');
      mockHandshakeResponses();
      await createCloudSAMLSession({ ...params, sessionCache });
      jest.clearAllMocks();

      // the cached session no longer returns a SAML response, the new one must be created
      mockSAMLRequestResponse();
      fetchMock.mockResolvedValueOnce(
        new Response(`<!DOCTYPE html><html lang="en"><body></body></html>`, { status: 200 })
      );
      mockLoginResponse('new_token');
      mockHandshakeResponses();

      const session = await createCloudSAMLSession({ ...params, sessionCache });

      expect(session.getCookieValue()).toBe('session_sid');
      expect(getLoginCallsCount()).toBe(1);
      expect(fetchMock.mock.calls[4][1]!.headers).toMatchObject({
        Cookie: 'ec_session=new_token',
      });
      expect([...cachedTokens.values()]).toEqual(['new_token']);
    });

    test('keeps the cached session when a Kibana request fails', async () => {
      mockLoginResponse('mocked_token');
      mockHandshakeResponses();
      await createCloudSAMLSession({ ...params, sessionCache });
      jest.clearAllMocks();

      // only the Cloud request that sends the session can invalidate it
      mockSAMLRequestResponse();
      fetchMock
        .mockResolvedValueOnce(
          new Response(
            `<!DOCTYPE html><html lang="en"><body><input value="PD94bWluc2U+"></body></html>`,
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(new Response(null, { status: 401 }));

      await expect(createCloudSAMLSession({ ...params, sessionCache })).rejects.toThrow(
        'SAML callback failed: expected 302, got 401'
      );
      expect(getLoginCallsCount()).toBe(0);
      expect([...cachedTokens.values()]).toEqual(['mocked_token']);
    });

    test('keeps the cached token when Cloud has a temporary failure', async () => {
      cachedTokens.set(`${params.hostname}|${params.email}`, 'working_token');
      mockSAMLRequestResponse();
      fetchMock.mockImplementation(async () => new Response(null, { status: 503 }));

      await withFakeClock(async () => {
        await expect(
          createCloudSAMLSession({ ...params, sessionCache, cloudLoginRetryBudgetMs: 10_000 })
        ).rejects.toThrow('failed with status code 503');
      });
      expect(getLoginCallsCount()).toBe(0);
      expect([...cachedTokens.values()]).toEqual(['working_token']);
    });

    test('retries the SAML response when Cloud rate limits it', async () => {
      mockLoginResponse('mocked_token');
      mockSAMLRequestResponse();
      fetchMock
        .mockResolvedValueOnce(new Response(null, { status: 429 }))
        .mockResolvedValueOnce(
          new Response(
            `<!DOCTYPE html><html lang="en"><body><input value="PD94bWluc2U+"></body></html>`,
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(responseWithSetCookie({}, [`sid=session_sid; Path=/`], 302));

      const { session, loginCalls } = await withFakeClock(async () => ({
        session: await createCloudSAMLSession({
          ...params,
          sessionCache,
          cloudLoginRetryBudgetMs: 60_000,
        }),
        loginCalls: getLoginCallsCount(),
      }));

      expect(session.getCookieValue()).toBe('session_sid');
      expect(loginCalls).toBe(1);
    });

    test('shares one retry budget between the login and the SAML response', async () => {
      let loginAttempts = 0;
      fetchMock.mockImplementation(async (url) => {
        const target = String(url);
        if (target.endsWith('/api/v1/saas/auth/_login')) {
          // the first attempt is told to wait 40 s, the second one logs in
          return loginAttempts++ === 0
            ? new Response(null, { status: 429, headers: { 'retry-after': '40' } })
            : jsonResponse({ token: 'mocked_token' }, 200);
        }
        return target.startsWith('https://cloud.test/saml')
          ? new Response(null, { status: 429 })
          : responseWithSetCookie({ location }, [`sid=intermediate_sid; Path=/`], 200);
      });

      const elapsedMs = await withFakeClock(async (clock) => {
        await expect(
          createCloudSAMLSession({ ...params, sessionCache, cloudLoginRetryBudgetMs: 60_000 })
        ).rejects.toThrow('failed with status code 429');
        return clock.now();
      });

      // the 40 s of the login are not given to the SAML response again
      expect(elapsedMs).toBeGreaterThanOrEqual(40_000);
      expect(elapsedMs).toBeLessThanOrEqual(60_000);
    });

    test('refreshes the cached token after Cloud redirects to login', async () => {
      cachedTokens.set(`${params.hostname}|${params.email}`, 'expired_token');
      mockSAMLRequestResponse();
      fetchMock.mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'https://cloud.test/login' },
        })
      );
      mockLoginResponse('fresh_token');
      mockHandshakeResponses();

      const session = await createCloudSAMLSession({ ...params, sessionCache });

      expect(session.getCookieValue()).toBe('session_sid');
      expect(getLoginCallsCount()).toBe(1);
      expect([...cachedTokens.values()]).toEqual(['fresh_token']);
    });

    test('uses a token refreshed by another worker after the cached one is rejected', async () => {
      cachedTokens.set(`${params.hostname}|${params.email}`, 'expired_token');
      mockSAMLRequestResponse();
      fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }));
      mockHandshakeResponses();
      const realGet = sessionCache.get;
      let reads = 0;
      sessionCache.get = async (key) => {
        reads++;
        if (reads === 2) cachedTokens.set(`${params.hostname}|${params.email}`, 'fresh_token');
        return realGet(key);
      };

      const session = await createCloudSAMLSession({ ...params, sessionCache });

      expect(session.getCookieValue()).toBe('session_sid');
      expect(getLoginCallsCount()).toBe(0);
      expect(fetchMock.mock.calls[3][1]!.headers).toMatchObject({
        Cookie: 'ec_session=fresh_token',
      });
    });

    describe('when workers ask for the same user at once', () => {
      let handshakesInFlight: number;
      let mostHandshakesAtOnce: number;

      beforeEach(() => {
        handshakesInFlight = 0;
        mostHandshakesAtOnce = 0;
      });

      /** Answers by URL, so that calls can interleave the way concurrent workers do. */
      const mockCloudAndKibana = ({
        loginMs = 0,
        handshakeMs = 0,
      }: { loginMs?: number; handshakeMs?: number } = {}) =>
        fetchMock.mockImplementation(async (input) => {
          const url = String(input);
          if (url.endsWith('/api/v1/saas/auth/_login')) {
            if (loginMs > 0) await new Promise((resolve) => setTimeout(resolve, loginMs));
            return jsonResponse({ token: 'mocked_token' }, 200);
          }
          if (url.endsWith('/internal/security/login')) {
            handshakesInFlight++;
            mostHandshakesAtOnce = Math.max(mostHandshakesAtOnce, handshakesInFlight);
            if (handshakeMs > 0) await new Promise((resolve) => setTimeout(resolve, handshakeMs));
            handshakesInFlight--;
            return responseWithSetCookie({ location }, [`sid=intermediate_sid; Path=/`], 200);
          }
          if (url === location) {
            return new Response(
              `<!DOCTYPE html><html lang="en"><body><input type="hidden" name="SAMLResponse" value="PD94bWluc2U+"></body></html>`,
              { status: 200 }
            );
          }
          return responseWithSetCookie({}, [`sid=session_sid; Path=/`], 302);
        });

      test('logs in once and the others reuse the session it cached', async () => {
        mockCloudAndKibana({ loginMs: 50 });

        const sessions = await Promise.all(
          Array.from({ length: 4 }, () => createCloudSAMLSession({ ...params, sessionCache }))
        );

        sessions.forEach((session) => expect(session.getCookieValue()).toBe('session_sid'));
        expect(getLoginCallsCount()).toBe(1);
      });

      test('releases the lock before the handshake, so those still run in parallel', async () => {
        mockCloudAndKibana({ handshakeMs: 50 });

        await Promise.all(
          Array.from({ length: 4 }, () => createCloudSAMLSession({ ...params, sessionCache }))
        );

        expect(getLoginCallsCount()).toBe(1);
        expect(mostHandshakesAtOnce).toBeGreaterThan(1);
      });

      test('still logs in per user when the users differ', async () => {
        mockCloudAndKibana();

        await Promise.all([
          createCloudSAMLSession({ ...params, sessionCache }),
          createCloudSAMLSession({ ...params, email: 'admin@elastic.co', sessionCache }),
        ]);

        expect(getLoginCallsCount()).toBe(2);
      });

      test('logs in for every caller when the cache is disabled', async () => {
        mockCloudAndKibana();

        await Promise.all(Array.from({ length: 3 }, () => createCloudSAMLSession({ ...params })));

        // without a cache there is nothing for a waiter to pick up, so nothing is serialized
        expect(getLoginCallsCount()).toBe(3);
      });
    });
  });

  describe('finishSAMLHandshake', () => {
    const params = {
      samlResponse: 'mockSAMLResponse',
      kbnHost: 'https://kbn.test.co',
      sid: 'Fe26.2**1234567890',
      log,
    };
    const cookieStr = 'mocked_cookie';
    const retryCount = 3;

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('should return cookie on 302 response', async () => {
      fetchMock.mockResolvedValue(
        responseWithSetCookie({}, [`sid=${cookieStr}; Secure; HttpOnly; Path=/`], 302)
      );

      const response = await finishSAMLHandshake(params);
      expect(response.key).toEqual('sid');
      expect(response.value).toEqual(cookieStr);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('should throw an error on 4xx response without retrying', async () => {
      fetchMock.mockResolvedValue(new Response(null, { status: 401 }));

      await expect(finishSAMLHandshake(params)).rejects.toThrow(
        'SAML callback failed: expected 302, got 401'
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('should retry on 5xx response and succeed on 302 response', async () => {
      fetchMock
        .mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockResolvedValueOnce(
          responseWithSetCookie({}, [`sid=${cookieStr}; Secure; HttpOnly; Path=/`], 302)
        );

      const response = await finishSAMLHandshake(params);
      expect(response.key).toEqual('sid');
      expect(response.value).toEqual(cookieStr);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('should retry on 5xx response and fail after max attempts', async () => {
      const attemptsCount = retryCount + 1;
      fetchMock.mockResolvedValue(new Response(null, { status: 503 }));

      await expect(finishSAMLHandshake(params)).rejects.toThrow(
        `Retry failed after ${attemptsCount} attempts: SAML callback failed: expected 302, got 503`
      );
      expect(fetchMock).toHaveBeenCalledTimes(attemptsCount);
    });

    it('should stop retrying if a later response is 4xx', async () => {
      fetchMock
        .mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockResolvedValueOnce(new Response(null, { status: 400 }));

      await expect(finishSAMLHandshake(params)).rejects.toThrow(
        'SAML callback failed: expected 302, got 400'
      );
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });
});
