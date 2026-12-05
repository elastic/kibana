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
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import zlib from 'zlib';

import { CLOUD_SESSION_CACHE_TTL_ENV_VAR } from './cloud_session_cache';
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
    afterEach(() => {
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

      const sessionToken = await createCloudSession(
        {
          hostname: 'cloud',
          email: 'viewer@elastic.co',
          password: 'changeme',
          log,
        },
        {
          attemptsCount: 3,
          attemptDelay: 100,
        }
      );

      expect(sessionToken).toBe('mocked_token');
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    test('retries and throws error when response code is not 200', async () => {
      // Each retry consumes the body, so we need a fresh Response per call.
      fetchMock.mockImplementation(async () => jsonResponse({ message: 'no token' }, 503));

      await expect(
        createCloudSession(
          {
            hostname: 'cloud',
            email: 'viewer@elastic.co',
            password: 'changeme',
            log,
          },
          {
            attemptsCount: 2,
            attemptDelay: 100,
          }
        )
      ).rejects.toThrow(
        `Failed to create the new cloud session: 'POST https://cloud/api/v1/saas/auth/_login' returned 503`
      );
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    test('retries and throws error when response has no token value', async () => {
      // Each retry consumes the body, so we need a fresh Response per call.
      fetchMock.mockImplementation(async () =>
        jsonResponse({ user_id: 1234, okta_session_id: 5678, authenticated: false }, 200)
      );

      await expect(
        createCloudSession(
          {
            hostname: 'cloud',
            email: 'viewer@elastic.co',
            password: 'changeme',
            log,
          },
          {
            attemptsCount: 3,
            attemptDelay: 100,
          }
        )
      ).rejects.toThrow(
        `Failed to create the new cloud session: token is missing in response data\n{"user_id":"REDACTED","okta_session_id":"REDACTED","authenticated":false}`
      );
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    test(`throws error when retry 'attemptsCount' is below 1`, async () => {
      fetchMock.mockResolvedValue(jsonResponse({ message: 'no token' }, 503));

      await expect(
        createCloudSession(
          {
            hostname: 'cloud',
            email: 'viewer@elastic.co',
            password: 'changeme',
            log,
          },
          {
            attemptsCount: 0,
            attemptDelay: 100,
          }
        )
      ).rejects.toThrow(
        'Failed to create the new cloud session, check retry arguments: {"attemptsCount":0,"attemptDelay":100}'
      );
    });

    test(`should fail without retry when response has 'mfa_required: true'`, async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({ user_id: 12345, authenticated: false, mfa_required: true }, 200)
      );

      await expect(
        createCloudSession(
          {
            hostname: 'cloud',
            email: 'viewer@elastic.co',
            password: 'changeme',
            log,
          },
          {
            attemptsCount: 3,
            attemptDelay: 100,
          }
        )
      ).rejects.toThrow(
        'Failed to create the new cloud session: MFA must be disabled for the test account'
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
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

    let sessionCacheDir: string;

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

    const getLoginCallsCount = () =>
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/api/v1/saas/auth/_login'))
        .length;

    beforeEach(() => {
      jest.clearAllMocks();
      delete process.env[CLOUD_SESSION_CACHE_TTL_ENV_VAR];
      sessionCacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-session-cache-'));
    });

    afterEach(() => {
      delete process.env[CLOUD_SESSION_CACHE_TTL_ENV_VAR];
      fs.rmSync(sessionCacheDir, { recursive: true, force: true });
    });

    test('logs in once and reuses the cached session for the next call', async () => {
      mockLoginResponse('mocked_token');
      mockHandshakeResponses();
      mockHandshakeResponses();

      const firstSession = await createCloudSAMLSession({ ...params, sessionCacheDir });
      const secondSession = await createCloudSAMLSession({ ...params, sessionCacheDir });

      expect(firstSession.getCookieValue()).toBe('session_sid');
      expect(secondSession.getCookieValue()).toBe('session_sid');
      expect(getLoginCallsCount()).toBe(1);
      // the cached token is sent to Cloud on both SAML response requests
      expect(fetchMock.mock.calls[2][1]!.headers).toMatchObject({
        Cookie: 'ec_session=mocked_token',
      });
      expect(fetchMock.mock.calls[5][1]!.headers).toMatchObject({
        Cookie: 'ec_session=mocked_token',
      });
    });

    test('logs in for every call when the cache is disabled', async () => {
      process.env[CLOUD_SESSION_CACHE_TTL_ENV_VAR] = '0';
      mockLoginResponse('mocked_token');
      mockHandshakeResponses();
      mockLoginResponse('other_token');
      mockHandshakeResponses();

      await createCloudSAMLSession({ ...params, sessionCacheDir });
      await createCloudSAMLSession({ ...params, sessionCacheDir });

      expect(getLoginCallsCount()).toBe(2);
      expect(fs.readdirSync(sessionCacheDir)).toEqual([]);
    });

    test('logs in again when the cached session is rejected by Cloud', async () => {
      mockLoginResponse('expired_token');
      mockHandshakeResponses();
      await createCloudSAMLSession({ ...params, sessionCacheDir });
      jest.clearAllMocks();

      // the cached token no longer returns a SAML response, the new session must be created
      mockSAMLRequestResponse();
      fetchMock.mockResolvedValueOnce(
        new Response(`<!DOCTYPE html><html lang="en"><body></body></html>`, { status: 200 })
      );
      mockLoginResponse('new_token');
      mockHandshakeResponses();

      const session = await createCloudSAMLSession({ ...params, sessionCacheDir });

      expect(session.getCookieValue()).toBe('session_sid');
      expect(getLoginCallsCount()).toBe(1);
      expect(fetchMock.mock.calls[4][1]!.headers).toMatchObject({
        Cookie: 'ec_session=new_token',
      });
    });

    test('keeps the cached session when a Kibana request fails', async () => {
      mockLoginResponse('mocked_token');
      mockHandshakeResponses();
      await createCloudSAMLSession({ ...params, sessionCacheDir });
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

      await expect(createCloudSAMLSession({ ...params, sessionCacheDir })).rejects.toThrow(
        'SAML callback failed: expected 302, got 401'
      );
      expect(getLoginCallsCount()).toBe(0);
      expect(fs.readdirSync(sessionCacheDir)).toHaveLength(1);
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
