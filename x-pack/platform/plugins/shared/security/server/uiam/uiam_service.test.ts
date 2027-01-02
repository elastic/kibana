/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import fs from 'fs';
import moment from 'moment';
import undici from 'undici';

import type { KibanaRequest } from '@kbn/core/server';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import {
  deriveInternalCallerAttestation,
  HTTPAuthorizationHeader,
  markExternalUiamCredential,
  UIAM_ERROR_CODES,
  UIAM_INTERNAL_CALLER_ATTESTATION_HEADER,
} from '@kbn/core-security-server';
import { KBN_CERT_PATH, KBN_KEY_PATH } from '@kbn/dev-utils';

import type { UiamClientAuthentication } from './get_client_authentication';
import type { UiamServiceAccount } from './service_account_types';
import {
  type GrantUiamApiKeyRequestBody,
  type GrantUiamApiKeyResponse,
  type OAuthClientResponse,
  type OAuthConnectionResponse,
  UiamService,
} from './uiam_service';
import { ES_CLIENT_AUTHENTICATION_HEADER } from '../../common/constants';
import { ConfigSchema } from '../config';
import { getErrorStatusCode, InvalidGrantError } from '../errors';
import { securityTelemetry } from '../otel/instrumentation';

jest.mock('../otel/instrumentation', () => ({
  securityTelemetry: {
    recordOAuthTokenExchangeAttempt: jest.fn(),
  },
}));

const AGENT_MOCK = { name: "I'm the danger. I'm the one who knocks." };

const UIAM_CERTIFICATE_PATH = '/path/to/cert.pem';
const UIAM_KEY_PATH = '/path/to/key.pem';
const UIAM_CERTIFICATE = fs.readFileSync(KBN_CERT_PATH, 'utf8');
const UIAM_KEY = fs.readFileSync(KBN_KEY_PATH, 'utf8');
const UIAM_SSL = { certificate: UIAM_CERTIFICATE_PATH, key: UIAM_KEY_PATH };
const ASSERTION_EXPIRATION = {
  apiKey: moment.duration(5, 'minutes'),
  token: moment.duration(30, 'seconds'),
};

const readAssertionClaims = (headerValue: string) =>
  JSON.parse(Buffer.from(headerValue.split('.')[1], 'base64url').toString('utf8'));

const assertionFor = (credentials: string) => ({
  asymmetricMatch: (value: unknown) =>
    typeof value === 'string' &&
    value.startsWith('Assertion ') &&
    readAssertionClaims(value).ath === createHash('sha256').update(credentials).digest('base64url'),
  toAsymmetricMatcher: () => `assertionFor(${credentials})`,
});

/**
 * Builds a request carrying a UIAM credential and, optionally, an inbound client authentication
 * header that rode in with it.
 */
function createUiamRequest(
  sharedSecret?: string,
  authorization = 'Bearer essu_access-token',
  additionalHeaders: Record<string, string> = {}
) {
  return httpServerMock.createKibanaRequest({
    headers: {
      authorization,
      ...(sharedSecret === undefined ? {} : { [ES_CLIENT_AUTHENTICATION_HEADER]: sharedSecret }),
      ...additionalHeaders,
    },
  });
}

describe('UiamService', () => {
  let uiamService: UiamService;
  let readFileSyncSpy: jest.SpyInstance;
  let agentSpy: jest.SpyInstance;
  let fetchSpy: jest.SpyInstance;
  let uiamServiceLogger: ReturnType<typeof loggingSystemMock.createLogger>;
  beforeEach(() => {
    readFileSyncSpy = jest
      .spyOn(fs, 'readFileSync')
      .mockImplementation((path) =>
        path === UIAM_CERTIFICATE_PATH
          ? UIAM_CERTIFICATE
          : path === UIAM_KEY_PATH
            ? UIAM_KEY
            : `mocked file content for ${path}`
      );
    agentSpy = jest.spyOn(undici, 'Agent').mockImplementation(() => AGENT_MOCK as any);
    fetchSpy = jest.spyOn(window, 'fetch');

    uiamServiceLogger = loggingSystemMock.createLogger();
    uiamService = new UiamService(
      uiamServiceLogger,
      ConfigSchema.validate(
        {
          uiam: {
            enabled: true,
            url: 'https://uiam.service',
            sharedSecret: 'secret',
            ssl: { ...UIAM_SSL, certificateAuthorities: '/some/ca/path' },
          },
        },
        { serverless: true }
      ).uiam,
      {
        kibanaServerResourceURL:
          'https://my-project.kb.us-east-1.cloud.es.io:9243/api/agent_builder/mcp',
        elasticsearchUrl: 'https://es.example.com',
        kibanaVersion: '9.0.0',
      }
    );
  });

  afterEach(() => {
    readFileSyncSpy.mockRestore();
    agentSpy.mockRestore();
    fetchSpy.mockRestore();
  });

  describe('#constructor', () => {
    it('fails if UIAM functionality is not enabled', () => {
      expect(
        () =>
          new UiamService(
            loggingSystemMock.createLogger(),
            {
              assertionExpiration: ASSERTION_EXPIRATION,
              enabled: false,
              url: 'https://uiam.service',
              sharedSecret: 'secret',
              ssl: { verificationMode: 'none' },
            },
            { kibanaServerResourceURL: 'https://kibana.test', kibanaVersion: '9.0.0' }
          )
      ).toThrow('UIAM is not enabled.');
    });

    it('fails if UIAM service URL is not configured', () => {
      expect(
        () =>
          new UiamService(
            loggingSystemMock.createLogger(),
            {
              assertionExpiration: ASSERTION_EXPIRATION,
              enabled: true,
              sharedSecret: 'secret',
              ssl: { verificationMode: 'none' },
            },
            { kibanaServerResourceURL: 'https://kibana.test', kibanaVersion: '9.0.0' }
          )
      ).toThrow('UIAM URL is not configured.');
    });

    it('fails if UIAM service shared secret is not configured', () => {
      expect(
        () =>
          new UiamService(
            loggingSystemMock.createLogger(),
            {
              assertionExpiration: ASSERTION_EXPIRATION,
              enabled: true,
              url: 'https://uiam.service',
              ssl: { verificationMode: 'none' },
            },
            { kibanaServerResourceURL: 'https://kibana.test', kibanaVersion: '9.0.0' }
          )
      ).toThrow('UIAM shared secret is not configured.');
    });

    it.each([
      ['certificate', { key: UIAM_KEY_PATH }],
      ['key', { certificate: UIAM_CERTIFICATE_PATH }],
      ['certificate and key', {}],
    ])('fails if the UIAM client %s is not configured', (_, ssl) => {
      expect(
        () =>
          new UiamService(
            loggingSystemMock.createLogger(),
            {
              assertionExpiration: ASSERTION_EXPIRATION,
              enabled: true,
              url: 'https://uiam.service',
              sharedSecret: 'secret',
              ssl: { verificationMode: 'full', ...ssl },
            },
            { kibanaServerResourceURL: 'https://kibana.test', kibanaVersion: '9.0.0' }
          )
      ).toThrow('UIAM client certificate and key are not configured.');
    });

    it('fails if the UIAM client certificate cannot sign assertions', () => {
      expect(
        () =>
          new UiamService(
            loggingSystemMock.createLogger(),
            {
              assertionExpiration: ASSERTION_EXPIRATION,
              enabled: true,
              url: 'https://uiam.service',
              sharedSecret: 'secret',
              ssl: {
                verificationMode: 'full',
                certificate: '/path/to/other-cert.pem',
                key: '/path/to/other-key.pem',
              },
            },
            { kibanaServerResourceURL: 'https://kibana.test', kibanaVersion: '9.0.0' }
          )
      ).toThrow('UIAM assertion signer: the certificate file contains no certificates.');
    });

    it('creates a custom dispatcher for `full` verification when custom CAs are needed', () => {
      agentSpy.mockClear();
      new UiamService(
        loggingSystemMock.createLogger(),
        {
          assertionExpiration: ASSERTION_EXPIRATION,
          enabled: true,
          url: 'https://uiam.service',
          sharedSecret: 'secret',
          ssl: { ...UIAM_SSL, verificationMode: 'full', certificateAuthorities: '/some/ca/path' },
        },
        { kibanaServerResourceURL: 'https://kibana.test', kibanaVersion: '9.0.0' }
      );
      expect(agentSpy).toHaveBeenCalledTimes(1);
      expect(agentSpy).toHaveBeenCalledWith({
        connect: {
          ca: ['mocked file content for /some/ca/path'],
          cert: UIAM_CERTIFICATE,
          key: UIAM_KEY,
          allowPartialTrustChain: true,
          rejectUnauthorized: true,
        },
      });

      agentSpy.mockClear();
      new UiamService(
        loggingSystemMock.createLogger(),
        {
          assertionExpiration: ASSERTION_EXPIRATION,
          enabled: true,
          url: 'https://uiam.service',
          sharedSecret: 'secret',
          ssl: {
            ...UIAM_SSL,
            verificationMode: 'full',
            certificateAuthorities: ['/some/ca/path-1', '/some/ca/path-2'],
          },
        },
        { kibanaServerResourceURL: 'https://kibana.test', kibanaVersion: '9.0.0' }
      );
      expect(agentSpy).toHaveBeenCalledTimes(1);
      expect(agentSpy).toHaveBeenCalledWith({
        connect: {
          ca: [
            'mocked file content for /some/ca/path-1',
            'mocked file content for /some/ca/path-2',
          ],
          cert: UIAM_CERTIFICATE,
          key: UIAM_KEY,
          allowPartialTrustChain: true,
          rejectUnauthorized: true,
        },
      });
    });

    it('creates a custom dispatcher for `certificate` verification', () => {
      agentSpy.mockClear();
      new UiamService(
        loggingSystemMock.createLogger(),
        {
          assertionExpiration: ASSERTION_EXPIRATION,
          enabled: true,
          url: 'https://uiam.service',
          sharedSecret: 'secret',
          ssl: {
            ...UIAM_SSL,
            verificationMode: 'certificate',
            certificateAuthorities: '/some/ca/path',
          },
        },
        { kibanaServerResourceURL: 'https://kibana.test', kibanaVersion: '9.0.0' }
      );
      expect(agentSpy).toHaveBeenCalledTimes(1);
      expect(agentSpy).toHaveBeenCalledWith({
        connect: {
          ca: ['mocked file content for /some/ca/path'],
          cert: UIAM_CERTIFICATE,
          key: UIAM_KEY,
          allowPartialTrustChain: true,
          rejectUnauthorized: true,
          checkServerIdentity: expect.any(Function),
        },
      });

      agentSpy.mockClear();
      new UiamService(
        loggingSystemMock.createLogger(),
        {
          assertionExpiration: ASSERTION_EXPIRATION,
          enabled: true,
          url: 'https://uiam.service',
          sharedSecret: 'secret',
          ssl: { ...UIAM_SSL, verificationMode: 'certificate' },
        },
        { kibanaServerResourceURL: 'https://kibana.test', kibanaVersion: '9.0.0' }
      );
      expect(agentSpy).toHaveBeenCalledTimes(1);
      expect(agentSpy).toHaveBeenCalledWith({
        connect: {
          cert: UIAM_CERTIFICATE,
          key: UIAM_KEY,
          allowPartialTrustChain: true,
          rejectUnauthorized: true,
          checkServerIdentity: expect.any(Function),
        },
      });
    });

    it('creates a custom dispatcher for `none` verification', () => {
      agentSpy.mockClear();
      new UiamService(
        loggingSystemMock.createLogger(),
        {
          assertionExpiration: ASSERTION_EXPIRATION,
          enabled: true,
          url: 'https://uiam.service',
          sharedSecret: 'secret',
          ssl: { ...UIAM_SSL, verificationMode: 'none' },
        },
        { kibanaServerResourceURL: 'https://kibana.test', kibanaVersion: '9.0.0' }
      );
      expect(agentSpy).toHaveBeenCalledTimes(1);
      expect(agentSpy).toHaveBeenCalledWith({
        connect: {
          cert: UIAM_CERTIFICATE,
          key: UIAM_KEY,
          allowPartialTrustChain: true,
          rejectUnauthorized: false,
        },
      });
    });

    it('creates a custom dispatcher with client certificate and key for mTLS', () => {
      agentSpy.mockClear();
      new UiamService(
        loggingSystemMock.createLogger(),
        {
          assertionExpiration: ASSERTION_EXPIRATION,
          enabled: true,
          url: 'https://uiam.service',
          sharedSecret: 'secret',
          ssl: {
            verificationMode: 'full',
            certificate: '/path/to/cert.pem',
            key: '/path/to/key.pem',
          },
        },
        { kibanaServerResourceURL: 'https://kibana.test', kibanaVersion: '9.0.0' }
      );
      expect(agentSpy).toHaveBeenCalledTimes(1);
      expect(agentSpy).toHaveBeenCalledWith({
        connect: {
          cert: UIAM_CERTIFICATE,
          key: UIAM_KEY,
          allowPartialTrustChain: true,
          rejectUnauthorized: true,
        },
      });
    });

    it('creates a custom dispatcher with mTLS client cert and CAs', () => {
      agentSpy.mockClear();
      new UiamService(
        loggingSystemMock.createLogger(),
        {
          assertionExpiration: ASSERTION_EXPIRATION,
          enabled: true,
          url: 'https://uiam.service',
          sharedSecret: 'secret',
          ssl: {
            verificationMode: 'full',
            certificate: '/path/to/cert.pem',
            key: '/path/to/key.pem',
            certificateAuthorities: '/some/ca/path',
          },
        },
        { kibanaServerResourceURL: 'https://kibana.test', kibanaVersion: '9.0.0' }
      );
      expect(agentSpy).toHaveBeenCalledTimes(1);
      expect(agentSpy).toHaveBeenCalledWith({
        connect: {
          ca: ['mocked file content for /some/ca/path'],
          cert: UIAM_CERTIFICATE,
          key: UIAM_KEY,
          allowPartialTrustChain: true,
          rejectUnauthorized: true,
        },
      });
    });
  });

  describe('#getAuthenticationHeaders', () => {
    it('includes shared secret as a separate header', () => {
      expect(uiamService.getAuthenticationHeaders('some-token')).toEqual({
        authorization: `Bearer some-token`,
        [ES_CLIENT_AUTHENTICATION_HEADER]: 'secret',
      });
    });
  });

  describe('#getClientAuthentication', () => {
    it('resolves client authentication from stored headers without a full request', () => {
      expect(
        uiamService.getClientAuthentication({
          headers: {
            authorization: 'Bearer essu_renewed-token',
            [ES_CLIENT_AUTHENTICATION_HEADER]: 'renewed-token-secret',
          },
        })
      ).toEqual({ scheme: 'SharedSecret', value: 'renewed-token-secret' });
    });

    it('includes shared secret in client authentication', () => {
      expect(uiamService.getClientAuthentication()).toEqual({
        scheme: 'SharedSecret',
        value: 'secret',
      });
    });

    it.each(['upstream-shared-secret', ''])(
      'preserves the incoming secret %j when it rode in with a UIAM bearer token',
      (sharedSecret) => {
        expect(uiamService.getClientAuthentication(createUiamRequest(sharedSecret))).toEqual({
          scheme: 'SharedSecret',
          value: sharedSecret,
        });
      }
    );

    it("falls back to Kibana's own shared secret when the request carries none", () => {
      expect(uiamService.getClientAuthentication(createUiamRequest())).toEqual({
        scheme: 'SharedSecret',
        value: 'secret',
      });
    });

    it("falls back to Kibana's own shared secret for non-bearer credentials", () => {
      expect(
        uiamService.getClientAuthentication(
          httpServerMock.createKibanaRequest({
            headers: {
              authorization: 'ApiKey essu_key',
              [ES_CLIENT_AUTHENTICATION_HEADER]: 'upstream-shared-secret',
            },
          })
        )
      ).toEqual({ scheme: 'SharedSecret', value: 'secret' });
    });
  });

  describe('#getInternalCallerAttestationHeaders', () => {
    it('carries the attestation derived from the shared secret, and never the secret itself', () => {
      const credential = new HTTPAuthorizationHeader('Bearer', 'essu_one');
      expect(uiamService.getInternalCallerAttestationHeaders(credential)).toEqual({
        [UIAM_INTERNAL_CALLER_ATTESTATION_HEADER]: deriveInternalCallerAttestation(
          'secret',
          credential
        ),
      });
    });

    it('binds the attestation to the credential', () => {
      expect(
        uiamService.getInternalCallerAttestationHeaders(
          new HTTPAuthorizationHeader('Bearer', 'essu_one')
        )
      ).not.toEqual(
        uiamService.getInternalCallerAttestationHeaders(
          new HTTPAuthorizationHeader('Bearer', 'essu_two')
        )
      );
    });
  });

  describe('forwarded request authentication', () => {
    // Request-based operations share the same credential-source rules as the Elasticsearch client.
    interface RequestOperation {
      name: string;
      run: (service: UiamService, request: KibanaRequest) => Promise<object | void>;
    }

    const schemePreservingRequestOperations: RequestOperation[] = [
      {
        name: 'create OAuth client',
        run: (service, request) =>
          service.createOAuthClient(request, {
            resource: 'https://kibana.example',
            project_id: 'project-id',
          }),
      },
      {
        name: 'list OAuth clients',
        run: (service, request) => service.listOAuthClients(request),
      },
      {
        name: 'update OAuth client',
        run: (service, request) =>
          service.updateOAuthClient(request, 'client-id', { client_name: 'Test' }),
      },
      {
        name: 'revoke OAuth client',
        run: (service, request) => service.revokeOAuthClient(request, 'client-id'),
      },
      {
        name: 'delete OAuth client',
        run: (service, request) => service.deleteOAuthClient(request, 'client-id'),
      },
      {
        name: 'list OAuth connections',
        run: (service, request) => service.listOAuthConnections(request),
      },
      {
        name: 'update OAuth connection',
        run: (service, request) =>
          service.updateOAuthConnection(request, 'client-id', 'connection-id', { name: 'Test' }),
      },
      {
        name: 'revoke OAuth connection',
        run: (service, request) =>
          service.revokeOAuthConnection(request, 'client-id', 'connection-id'),
      },
      {
        name: 'delete OAuth connection',
        run: (service, request) =>
          service.deleteOAuthConnection(request, 'client-id', 'connection-id'),
      },
      {
        name: 'resolve users',
        run: (service, request) => service.resolveUsers(request, ['user-id']),
      },
      {
        name: 'get ephemeral token headers',
        run: (service, request) => {
          // The exchange has to return a token, which the other operations do not need.
          fetchSpy.mockResolvedValue({
            ok: true,
            json: async () => ({ token: 'essu_ephemeral-token' }),
          });
          return service.getEphemeralTokenHeaders(request);
        },
      },
    ];

    describe.each(schemePreservingRequestOperations)('$name', ({ run }) => {
      it.each([
        'Bearer essu_access-token',
        'bearer essu_access-token',
        'ApiKey essu_api-key',
        'apikey essu_api-key',
      ])('preserves the incoming authorization header %j', async (authorization) => {
        fetchSpy.mockResolvedValue({ ok: true, json: async () => ({ users: {} }) });

        await run(uiamService, createUiamRequest(undefined, authorization));

        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(fetchSpy.mock.calls[0][1].headers.Authorization).toBe(authorization);
      });

      describe.each(['ApiKey', 'Bearer'])('%s', (scheme) => {
        it('omits client authentication for a real request without an attestation', async () => {
          fetchSpy.mockResolvedValue({ ok: true, json: async () => ({ users: {} }) });

          await run(uiamService, createUiamRequest(undefined, `${scheme} essu_external-key`));

          expect(fetchSpy.mock.calls[0][1].headers).not.toHaveProperty(
            ES_CLIENT_AUTHENTICATION_HEADER
          );
        });

        it('omits client authentication for a real request with an invalid attestation', async () => {
          fetchSpy.mockResolvedValue({ ok: true, json: async () => ({ users: {} }) });

          await run(
            uiamService,
            createUiamRequest(undefined, `${scheme} essu_external-key`, {
              [UIAM_INTERNAL_CALLER_ATTESTATION_HEADER]: 'invalid-attestation',
            })
          );

          expect(fetchSpy.mock.calls[0][1].headers).not.toHaveProperty(
            ES_CLIENT_AUTHENTICATION_HEADER
          );
        });

        it("uses Kibana's client authentication for an attested real request", async () => {
          fetchSpy.mockResolvedValue({ ok: true, json: async () => ({ users: {} }) });
          const credential = new HTTPAuthorizationHeader(scheme, 'essu_internal-key');

          await run(
            uiamService,
            createUiamRequest(undefined, credential.toString(), {
              [UIAM_INTERNAL_CALLER_ATTESTATION_HEADER]: deriveInternalCallerAttestation(
                'secret',
                credential
              ),
            })
          );

          expect(fetchSpy.mock.calls[0][1].headers[ES_CLIENT_AUTHENTICATION_HEADER]).toBe('secret');
        });

        it("uses Kibana's client authentication for an unmarked fake request", async () => {
          fetchSpy.mockResolvedValue({ ok: true, json: async () => ({ users: {} }) });
          const request = httpServerMock.createFakeKibanaRequest({
            headers: { authorization: `${scheme} essu_internal-key` },
          });

          await run(uiamService, request);

          expect(fetchSpy.mock.calls[0][1].headers[ES_CLIENT_AUTHENTICATION_HEADER]).toBe('secret');
        });

        it('omits client authentication for a fake request marked as external', async () => {
          fetchSpy.mockResolvedValue({ ok: true, json: async () => ({ users: {} }) });
          const request = httpServerMock.createFakeKibanaRequest({
            headers: { authorization: `${scheme} essu_external-key` },
          });
          markExternalUiamCredential(request);

          await run(uiamService, request);

          expect(fetchSpy.mock.calls[0][1].headers).not.toHaveProperty(
            ES_CLIENT_AUTHENTICATION_HEADER
          );
        });

        it.each(['upstream-shared-secret', ''])(
          'relays client authentication %j even with a valid attestation',
          async (sharedSecret) => {
            fetchSpy.mockResolvedValue({ ok: true, json: async () => ({ users: {} }) });
            const credential = new HTTPAuthorizationHeader(scheme, 'essu_internal-key');

            await run(
              uiamService,
              createUiamRequest(sharedSecret, credential.toString(), {
                [UIAM_INTERNAL_CALLER_ATTESTATION_HEADER]: deriveInternalCallerAttestation(
                  'secret',
                  credential
                ),
              })
            );

            expect(fetchSpy.mock.calls[0][1].headers[ES_CLIENT_AUTHENTICATION_HEADER]).toBe(
              sharedSecret
            );
          }
        );
      });

      it.each([
        ['Bearer', 'upstream-shared-secret'],
        ['Bearer', ''],
        ['ApiKey', 'upstream-shared-secret'],
        ['ApiKey', ''],
      ])('preserves the incoming %s secret %j', async (scheme, sharedSecret) => {
        fetchSpy.mockResolvedValue({ ok: true, json: async () => ({ users: {} }) });

        await run(uiamService, createUiamRequest(sharedSecret, `${scheme} essu_access-token`));

        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(fetchSpy.mock.calls[0][1].headers[ES_CLIENT_AUTHENTICATION_HEADER]).toBe(
          sharedSecret
        );
      });

      it("uses Kibana's own shared secret for a fake request", async () => {
        fetchSpy.mockResolvedValue({ ok: true, json: async () => ({ users: {} }) });

        await run(
          uiamService,
          httpServerMock.createFakeKibanaRequest({
            headers: { authorization: 'Bearer essu_access-token' },
          })
        );

        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(fetchSpy.mock.calls[0][1].headers[ES_CLIENT_AUTHENTICATION_HEADER]).toBe('secret');
      });
    });

    describe('revoke API key', () => {
      it.each(['upstream-shared-secret', ''])(
        'preserves the incoming secret %j',
        async (sharedSecret) => {
          fetchSpy.mockResolvedValue({ ok: true, json: async () => ({}) });

          await uiamService.revokeApiKey(createUiamRequest(sharedSecret), 'key-id');

          expect(fetchSpy.mock.calls[0][1].headers[ES_CLIENT_AUTHENTICATION_HEADER]).toBe(
            sharedSecret
          );
        }
      );

      it("falls back to Kibana's own shared secret when no secret rode in", async () => {
        fetchSpy.mockResolvedValue({ ok: true, json: async () => ({}) });

        await uiamService.revokeApiKey(createUiamRequest(), 'key-id');

        expect(fetchSpy.mock.calls[0][1].headers[ES_CLIENT_AUTHENTICATION_HEADER]).toBe('secret');
      });
    });

    // Methods that act on a caller-supplied credential accept the client authentication the caller
    // composed: a secret to forward verbatim, `null` to present none at all, or `undefined` to
    // present Kibana's own shared secret.
    const credentialOperations: Array<{
      name: string;
      run: (
        service: UiamService,
        clientAuthentication?: UiamClientAuthentication | null
      ) => Promise<object | void>;
    }> = [
      {
        name: 'grant API key',
        run: (service, clientAuthentication) =>
          service.grantApiKey(
            new HTTPAuthorizationHeader('Bearer', 'essu_ephemeral_token'),
            { name: 'test-key' },
            clientAuthentication
          ),
      },
      {
        name: 'create service account',
        run: (service, clientAuthentication) =>
          service.createServiceAccount(
            new HTTPAuthorizationHeader('ApiKey', 'essu_key'),
            {
              organization_id: 'organization-id',
              name: 'test-account',
              project_type: 'security',
              project_id: 'project-id',
              role_assignments: {},
              assumable_by: [],
            },
            clientAuthentication
          ),
      },
    ];

    describe.each(credentialOperations)('$name', ({ run }) => {
      it.each(['upstream-shared-secret', ''])(
        'preserves the supplied secret %j',
        async (sharedSecret) => {
          fetchSpy.mockResolvedValue({ ok: true, json: async () => ({}) });

          await run(uiamService, { sharedSecret });

          expect(fetchSpy).toHaveBeenCalledTimes(1);
          expect(fetchSpy.mock.calls[0][1].headers[ES_CLIENT_AUTHENTICATION_HEADER]).toBe(
            sharedSecret
          );
        }
      );

      it('presents no client authentication when the caller composed none', async () => {
        fetchSpy.mockResolvedValue({ ok: true, json: async () => ({}) });

        await run(uiamService, null);

        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(fetchSpy.mock.calls[0][1].headers).not.toHaveProperty(
          ES_CLIENT_AUTHENTICATION_HEADER
        );
      });

      it("falls back to Kibana's own shared secret when the caller supplied nothing", async () => {
        fetchSpy.mockResolvedValue({ ok: true, json: async () => ({}) });

        await run(uiamService, undefined);

        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(fetchSpy.mock.calls[0][1].headers[ES_CLIENT_AUTHENTICATION_HEADER]).toBe('secret');
      });
    });
  });

  describe('#refreshSessionTokens', () => {
    it('properly calls UIAM service to refresh the tokens', async () => {
      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => ({ access_token: 'new-token', refresh_token: 'new-refresh' }),
      });

      await expect(uiamService.refreshSessionTokens('old-refresh')).resolves.toEqual({
        accessToken: 'new-token',
        refreshToken: 'new-refresh',
      });

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith('https://uiam.service/uiam/api/v1/tokens/_refresh', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Kibana/9.0.0',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'secret',
        },
        body: JSON.stringify({ refresh_token: 'old-refresh' }),
        dispatcher: AGENT_MOCK,
      });
    });

    it('throws error if refresh fails with 400 status code', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 400,
        headers: new Headers(),
        json: async () => ({ error: { message: 'Bad request' } }),
      });

      await expect(uiamService.refreshSessionTokens('old-refresh')).rejects.toThrow('Bad request');

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith('https://uiam.service/uiam/api/v1/tokens/_refresh', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Kibana/9.0.0',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'secret',
        },
        body: JSON.stringify({ refresh_token: 'old-refresh' }),
        dispatcher: AGENT_MOCK,
      });
    });

    it.each([
      ['TOKEN_EXPIRED', UIAM_ERROR_CODES.TOKEN_EXPIRED],
      ['TOKEN_INVALIDATED', UIAM_ERROR_CODES.TOKEN_INVALIDATED],
      ['TOKEN_SESSION_MAX_DURATION_EXCEEDED', UIAM_ERROR_CODES.TOKEN_SESSION_MAX_DURATION_EXCEEDED],
    ])('throws an `InvalidGrantError` if refresh fails with %s', async (_, code) => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 401,
        headers: new Headers(),
        json: async () => ({
          error: { code, type: 'AUTHENTICATION.TOKEN', message: 'Token is no longer valid' },
        }),
      });

      const refresh = uiamService.refreshSessionTokens('old-refresh');
      await expect(refresh).rejects.toBeInstanceOf(InvalidGrantError);
      await expect(refresh).rejects.toThrow(
        InvalidGrantError.expiredOrInvalidRefreshToken().message
      );

      expect(uiamServiceLogger.warn).toHaveBeenCalledTimes(1);
      expect(uiamServiceLogger.error).not.toHaveBeenCalled();
    });

    it('throws the UIAM error if refresh fails with a 401 for any other reason', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 401,
        headers: new Headers(),
        json: async () => ({
          error: {
            code: '0x0E0AA3',
            type: 'AUTHENTICATION.TOKEN',
            message: 'Client authentication failed',
          },
        }),
      });

      const refresh = uiamService.refreshSessionTokens('old-refresh');
      await expect(refresh).rejects.not.toBeInstanceOf(InvalidGrantError);
      await expect(refresh).rejects.toThrow('Client authentication failed');
      await expect(refresh.catch(getErrorStatusCode)).resolves.toBe(401);

      expect(uiamServiceLogger.warn).not.toHaveBeenCalled();
      expect(uiamServiceLogger.error).toHaveBeenCalledTimes(1);
    });

    describe('for requests that present the same refresh token', () => {
      const newTokens = { accessToken: 'new-token', refreshToken: 'new-refresh' };
      const respondWithNewTokens = () =>
        fetchSpy.mockResolvedValue({
          ok: true,
          json: async () => ({ access_token: 'new-token', refresh_token: 'new-refresh' }),
        });

      it('shares one refresh between concurrent requests', async () => {
        respondWithNewTokens();

        await expect(
          Promise.all([
            uiamService.refreshSessionTokens('old-refresh'),
            uiamService.refreshSessionTokens('old-refresh'),
            uiamService.refreshSessionTokens('old-refresh'),
          ])
        ).resolves.toEqual(Array(3).fill(newTokens));

        expect(fetchSpy).toHaveBeenCalledTimes(1);
      });

      it('gives a request that arrives after the refresh completed the same tokens', async () => {
        respondWithNewTokens();

        await expect(uiamService.refreshSessionTokens('old-refresh')).resolves.toEqual(newTokens);
        await expect(uiamService.refreshSessionTokens('old-refresh')).resolves.toEqual(newTokens);

        expect(fetchSpy).toHaveBeenCalledTimes(1);
      });

      it('refreshes again once the tokens have been kept for 10 seconds', async () => {
        // The cache reads the time from `performance`, and re-reads it at most once a millisecond.
        jest.useFakeTimers({ doNotFake: ['performance'] });
        const nowSpy = jest.spyOn(performance, 'now').mockReturnValue(1_000);
        const letTheCacheReadTheTimeAgain = () => jest.advanceTimersByTime(1);
        try {
          respondWithNewTokens();
          await uiamService.refreshSessionTokens('old-refresh');

          letTheCacheReadTheTimeAgain();
          nowSpy.mockReturnValue(1_000 + 10_000);
          await uiamService.refreshSessionTokens('old-refresh');
          expect(fetchSpy).toHaveBeenCalledTimes(1);

          letTheCacheReadTheTimeAgain();
          nowSpy.mockReturnValue(1_000 + 10_001);
          await uiamService.refreshSessionTokens('old-refresh');
          expect(fetchSpy).toHaveBeenCalledTimes(2);
        } finally {
          nowSpy.mockRestore();
          jest.useRealTimers();
        }
      });

      it('fails every waiting request when the refresh fails, and refreshes again for the next one', async () => {
        fetchSpy.mockResolvedValueOnce({
          ok: false,
          status: 503,
          headers: new Headers(),
          json: async () => ({ error: { message: 'Service unavailable' } }),
        });

        const [first, second] = await Promise.allSettled([
          uiamService.refreshSessionTokens('old-refresh'),
          uiamService.refreshSessionTokens('old-refresh'),
        ]);
        expect(first).toEqual(
          expect.objectContaining({ status: 'rejected', reason: expect.any(Error) })
        );
        expect(second).toEqual(first);
        expect(fetchSpy).toHaveBeenCalledTimes(1);

        respondWithNewTokens();
        await expect(uiamService.refreshSessionTokens('old-refresh')).resolves.toEqual(newTokens);
        expect(fetchSpy).toHaveBeenCalledTimes(2);
      });
    });

    it('refreshes each refresh token separately', async () => {
      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => ({ access_token: 'new-token', refresh_token: 'new-refresh' }),
      });

      await Promise.all([
        uiamService.refreshSessionTokens('old-refresh'),
        uiamService.refreshSessionTokens('another-old-refresh'),
      ]);

      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(fetchSpy.mock.calls.map(([, init]) => init.body)).toEqual([
        JSON.stringify({ refresh_token: 'old-refresh' }),
        JSON.stringify({ refresh_token: 'another-old-refresh' }),
      ]);
    });
  });

  describe('#invalidateSessionTokens', () => {
    it('properly calls UIAM service to invalidate the tokens', async () => {
      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => ({ invalidated_tokens: 2 }),
      });

      await uiamService.invalidateSessionTokens('old-token', 'old-refresh');

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith('https://uiam.service/uiam/api/v1/tokens/_invalidate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Kibana/9.0.0',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'secret',
          Authorization: 'Bearer old-token',
        },
        body: JSON.stringify({ tokens: ['old-token', 'old-refresh'] }),
        dispatcher: AGENT_MOCK,
      });
    });

    it('throws error if invalidation fails with 400 status code', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 400,
        headers: new Headers(),
        json: async () => ({ error: { message: 'Bad request' } }),
      });

      await expect(uiamService.invalidateSessionTokens('old-token', 'old-refresh')).rejects.toThrow(
        'Bad request'
      );

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith('https://uiam.service/uiam/api/v1/tokens/_invalidate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Kibana/9.0.0',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'secret',
          Authorization: 'Bearer old-token',
        },
        body: JSON.stringify({ tokens: ['old-token', 'old-refresh'] }),
        dispatcher: AGENT_MOCK,
      });
    });
  });

  describe('#exchangeOAuthToken', () => {
    beforeEach(() => {
      (securityTelemetry.recordOAuthTokenExchangeAttempt as jest.Mock).mockClear();
    });

    const expectedAudience =
      'https://my-project.kb.us-east-1.cloud.es.io:9243/api/agent_builder/mcp';

    it('properly calls UIAM service to exchange an OAuth token for an ephemeral token', async () => {
      const mockResponse = {
        token: 'essu_ephemeral_token_value',
        credentials: {
          oauth: {
            audience: expectedAudience,
          },
        },
      };

      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => mockResponse,
      });

      await expect(uiamService.exchangeOAuthToken('essu_oauth_access_token', '')).resolves.toBe(
        'essu_ephemeral_token_value'
      );

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        `https://uiam.service/uiam/api/v1/authentication/_authenticate?include_token=true&audience=${encodeURIComponent(
          expectedAudience
        )}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'Kibana/9.0.0',
            Authorization: 'Bearer essu_oauth_access_token',
          },
          dispatcher: AGENT_MOCK,
        }
      );
      expect(securityTelemetry.recordOAuthTokenExchangeAttempt).toHaveBeenCalledWith(
        expect.any(Number),
        { outcome: 'success' }
      );
    });

    it('throws when audience in response does not match expected audience', async () => {
      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => ({
          token: 'essu_ephemeral_token_value',
          credentials: {
            oauth: { audience: 'https://wrong-kibana.example.com' },
          },
        }),
      });

      await expect(uiamService.exchangeOAuthToken('essu_oauth_access_token', '')).rejects.toThrow(
        'OAuth token audience mismatch'
      );
      expect(securityTelemetry.recordOAuthTokenExchangeAttempt).toHaveBeenCalledWith(
        expect.any(Number),
        {
          outcome: 'failure',
          oauthErrorType: 'KIBANA.AUDIENCE_MISMATCH',
          oauthErrorCode: undefined,
        }
      );
    });

    it('rejects when audience has the same host but a different space prefix', async () => {
      const spaceBExpectedAudience =
        'https://my-project.kb.us-east-1.cloud.es.io:9243/s/space-b/api/agent_builder/mcp';

      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => ({
          token: 'essu_ephemeral_token_value',
          credentials: {
            oauth: { audience: spaceBExpectedAudience },
          },
        }),
      });

      await expect(
        uiamService.exchangeOAuthToken('essu_oauth_access_token', '/s/space-a')
      ).rejects.toThrow('OAuth token audience mismatch');
    });

    it.each(['marketing', 'default'])(
      'succeeds when audience matches the literal /s/%s prefix',
      async (spaceId) => {
        const spaceAudience = `https://my-project.kb.us-east-1.cloud.es.io:9243/s/${spaceId}/api/agent_builder/mcp`;

        fetchSpy.mockResolvedValue({
          ok: true,
          json: async () => ({
            token: 'essu_space_token',
            credentials: {
              oauth: { audience: spaceAudience },
            },
          }),
        });

        await expect(
          uiamService.exchangeOAuthToken('essu_oauth_access_token', `/s/${spaceId}`)
        ).resolves.toBe('essu_space_token');
        expect(fetchSpy).toHaveBeenCalledWith(
          `https://uiam.service/uiam/api/v1/authentication/_authenticate?include_token=true&audience=${encodeURIComponent(
            spaceAudience
          )}`,
          expect.anything()
        );
      }
    );

    it.each(['/s/marketing', '/s/default'])(
      'rejects a default-space audience for the explicit space prefix %s',
      async (spacePrefix) => {
        fetchSpy.mockResolvedValue({
          ok: true,
          json: async () => ({
            token: 'essu_ephemeral_token_value',
            credentials: { oauth: { audience: expectedAudience } },
          }),
        });

        await expect(
          uiamService.exchangeOAuthToken('essu_oauth_access_token', spacePrefix)
        ).rejects.toThrow('OAuth token audience mismatch');
      }
    );

    it('throws and logs error when UIAM service returns an error', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ error: { message: 'Invalid token' } }),
        headers: new Headers(),
      });

      await expect(uiamService.exchangeOAuthToken('essu_invalid_token', '')).rejects.toThrow();
      expect(securityTelemetry.recordOAuthTokenExchangeAttempt).toHaveBeenCalledWith(
        expect.any(Number),
        { outcome: 'failure', oauthErrorType: 'UNKNOWN', oauthErrorCode: undefined }
      );
    });

    it('records the UIAM error type when the exchange fails with a classified error', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({
          request_id: '2f26103be7be5483ef70f099ca9d5567',
          error: {
            message: 'Authentication failed',
            type: 'AUTHENTICATION.TOKEN',
            resource: 'ba6ab8be-9c98-43ec-a5f9-7b163af9e432',
            code: '0x7E0116',
          },
        }),
        headers: new Headers(),
      });

      await expect(uiamService.exchangeOAuthToken('essu_expired_token', '')).rejects.toThrow();
      expect(securityTelemetry.recordOAuthTokenExchangeAttempt).toHaveBeenCalledWith(
        expect.any(Number),
        { outcome: 'failure', oauthErrorType: 'AUTHENTICATION.TOKEN', oauthErrorCode: '0x7E0116' }
      );
    });
  });

  describe('#getEphemeralTokenHeaders', () => {
    const EXCHANGE_URL =
      'https://uiam.service/uiam/api/v1/authentication/_authenticate?include_token=true';

    const createService = (uiamConfig: Record<string, unknown> = { ssl: UIAM_SSL }) =>
      new UiamService(
        uiamServiceLogger,
        ConfigSchema.validate(
          {
            uiam: {
              enabled: true,
              url: 'https://uiam.service',
              sharedSecret: 'secret',
              ...uiamConfig,
            },
          },
          { serverless: true }
        ).uiam,
        { kibanaServerResourceURL: 'https://kibana.test', kibanaVersion: '9.0.0' }
      );

    const mockExchangeResponse = (payload: unknown) =>
      fetchSpy.mockResolvedValue({ ok: true, json: async () => payload });

    it('exchanges the bearer token on the request and signs the ephemeral token', async () => {
      mockExchangeResponse({ token: 'essu_ephemeral-token' });

      const headers = await createService().getEphemeralTokenHeaders(createUiamRequest('secret'));

      expect(headers).toEqual({
        authorization: 'Bearer essu_ephemeral-token',
        [ES_CLIENT_AUTHENTICATION_HEADER]: assertionFor('essu_ephemeral-token'),
      });
      const claims = readAssertionClaims(headers[ES_CLIENT_AUTHENTICATION_HEADER]);
      expect(claims.sub).toBe(
        'EIDENT.abcdef12345678901234567890123456.project.elasticsearch.type.org1234567890.organization'
      );
      expect(claims.exp - claims.iat).toBe(30);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(EXCHANGE_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Kibana/9.0.0',
          Authorization: 'Bearer essu_access-token',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'secret',
        },
        dispatcher: AGENT_MOCK,
      });
    });

    it('presents its own client authentication for the token of a fake request', async () => {
      mockExchangeResponse({ token: 'essu_ephemeral-token' });

      const headers = await createService().getEphemeralTokenHeaders(
        httpServerMock.createFakeKibanaRequest({
          headers: { authorization: 'Bearer essu_access-token' },
        })
      );

      expect(headers[ES_CLIENT_AUTHENTICATION_HEADER]).toEqual(
        assertionFor('essu_ephemeral-token')
      );
      expect(fetchSpy.mock.calls[0][1].headers).toEqual({
        'Content-Type': 'application/json',
        'User-Agent': 'Kibana/9.0.0',
        Authorization: 'Bearer essu_access-token',
        [ES_CLIENT_AUTHENTICATION_HEADER]: 'secret',
      });
    });

    it('signs the assertion with the configured token expiration', async () => {
      mockExchangeResponse({ token: 'essu_ephemeral-token' });

      const headers = await createService({
        ssl: UIAM_SSL,
        assertionExpiration: { token: '10s' },
      }).getEphemeralTokenHeaders(createUiamRequest('secret'));

      const claims = readAssertionClaims(headers[ES_CLIENT_AUTHENTICATION_HEADER]);
      expect(claims.exp - claims.iat).toBe(10);
    });

    it('exchanges the internal API key of a fake request and signs the ephemeral token', async () => {
      mockExchangeResponse({ token: 'essu_ephemeral-token' });

      const headers = await createService().getEphemeralTokenHeaders(
        httpServerMock.createFakeKibanaRequest({
          headers: { authorization: 'ApiKey essu_internal-key' },
        })
      );

      expect(headers).toEqual({
        authorization: 'Bearer essu_ephemeral-token',
        [ES_CLIENT_AUTHENTICATION_HEADER]: assertionFor('essu_ephemeral-token'),
      });
      // The assertion is bound to the new token, so it gets the lifetime of a token.
      const claims = readAssertionClaims(headers[ES_CLIENT_AUTHENTICATION_HEADER]);
      expect(claims.exp - claims.iat).toBe(30);
      expect(fetchSpy.mock.calls[0][1].headers).toEqual({
        'Content-Type': 'application/json',
        'User-Agent': 'Kibana/9.0.0',
        Authorization: 'ApiKey essu_internal-key',
        [ES_CLIENT_AUTHENTICATION_HEADER]: 'secret',
      });
    });

    it.each([
      [
        'a request',
        () =>
          httpServerMock.createKibanaRequest({
            headers: { authorization: 'ApiKey essu_external-key' },
          }),
      ],
      [
        'a fake request marked as external',
        () => {
          const request = httpServerMock.createFakeKibanaRequest({
            headers: { authorization: 'ApiKey essu_external-key' },
          });
          markExternalUiamCredential(request);
          return request;
        },
      ],
    ])(
      'exchanges the external API key of %s without client authentication',
      async (_, createRequest) => {
        mockExchangeResponse({ token: 'essu_ephemeral-token' });

        const headers = await createService().getEphemeralTokenHeaders(createRequest());

        expect(headers).toEqual({
          authorization: 'Bearer essu_ephemeral-token',
          [ES_CLIENT_AUTHENTICATION_HEADER]: assertionFor('essu_ephemeral-token'),
        });
        expect(fetchSpy.mock.calls[0][1].headers).toEqual({
          'Content-Type': 'application/json',
          'User-Agent': 'Kibana/9.0.0',
          Authorization: 'ApiKey essu_external-key',
        });
      }
    );

    it.each([
      ['an API key that is not from UIAM', 'ApiKey some-key', 400, 'not compatible with UIAM'],
      ['a token that is not from UIAM', 'Bearer some-token', 400, 'not compatible with UIAM'],
      ['no credential', undefined, 401, 'does not contain an authorization header'],
    ])(
      'does not call UIAM for a request with %s',
      async (_, authorization, statusCode, message) => {
        const request = httpServerMock.createKibanaRequest({
          headers: authorization ? { authorization } : {},
        });

        const error = await createService()
          .getEphemeralTokenHeaders(request)
          .catch((err) => err);

        expect(error.message).toContain(message);
        expect(getErrorStatusCode(error)).toBe(statusCode);
        expect(fetchSpy).not.toHaveBeenCalled();
      }
    );

    it('throws when UIAM rejects the exchange', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({
          error: { message: 'Authentication failed', type: 'AUTHENTICATION.TOKEN' },
        }),
        headers: new Headers(),
      });

      const error = await createService()
        .getEphemeralTokenHeaders(createUiamRequest('secret'))
        .catch((err) => err);

      expect(getErrorStatusCode(error)).toBe(401);
      expect(uiamServiceLogger.error).toHaveBeenCalledTimes(1);
    });
  });

  describe('#grantApiKey', () => {
    it('properly calls UIAM service to grant an API key with Bearer scheme and name', async () => {
      const mockResponse: GrantUiamApiKeyResponse = {
        id: 'api-key-id',
        key: 'encoded-key-value',
        description: 'my-api-key',
      };

      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => mockResponse,
      });

      await expect(
        uiamService.grantApiKey(new HTTPAuthorizationHeader('Bearer', 'access-token'), {
          name: 'my-api-key',
        })
      ).resolves.toEqual(mockResponse);

      const expectedRequestBody: GrantUiamApiKeyRequestBody = {
        description: 'my-api-key',
        internal: true,
        role_assignments: {
          limit: {
            access: ['application'],
            resource: ['project'],
          },
        },
      };

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith('https://uiam.service/uiam/api/v1/api-keys/_grant', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Kibana/9.0.0',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'secret',
          Authorization: 'Bearer access-token',
        },
        body: JSON.stringify(expectedRequestBody),
        dispatcher: AGENT_MOCK,
      });
    });

    it('properly calls UIAM service to grant an API key with ApiKey scheme and name', async () => {
      const mockResponse: GrantUiamApiKeyResponse = {
        id: 'api-key-id',
        key: 'essu_api_key_from_grant',
        description: 'api-key-from-grant',
      };

      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => mockResponse,
      });

      await expect(
        uiamService.grantApiKey(new HTTPAuthorizationHeader('ApiKey', 'essu_api_key'), {
          name: 'api-key-from-grant',
        })
      ).resolves.toEqual(mockResponse);

      const expectedRequestBody: GrantUiamApiKeyRequestBody = {
        description: 'api-key-from-grant',
        internal: true,
        role_assignments: {
          limit: {
            access: ['application'],
            resource: ['project'],
          },
        },
      };

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith('https://uiam.service/uiam/api/v1/api-keys/_grant', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Kibana/9.0.0',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'secret',
          Authorization: 'ApiKey essu_api_key',
        },
        body: JSON.stringify(expectedRequestBody),
        dispatcher: AGENT_MOCK,
      });
    });

    it('withholds only the shared secret (not the mTLS certificate) when client authentication is not requested', async () => {
      const mockResponse: GrantUiamApiKeyResponse = {
        id: 'api-key-id',
        key: 'essu_api_key_from_grant',
        description: 'api-key-from-grant',
      };
      agentSpy.mockClear();
      const mtlsUiamService = new UiamService(
        loggingSystemMock.createLogger(),
        ConfigSchema.validate(
          {
            uiam: {
              enabled: true,
              url: 'https://uiam.service',
              sharedSecret: 'secret',
              ssl: {
                certificateAuthorities: '/some/ca/path',
                certificate: '/path/to/cert.pem',
                key: '/path/to/key.pem',
              },
            },
          },
          { serverless: true }
        ).uiam,
        { kibanaServerResourceURL: 'https://kibana.test', kibanaVersion: '9.0.0' }
      );

      // The dispatcher created during construction always includes the mTLS client certificate.
      expect(agentSpy).toHaveBeenCalledWith({
        connect: {
          ca: ['mocked file content for /some/ca/path'],
          cert: UIAM_CERTIFICATE,
          key: UIAM_KEY,
          allowPartialTrustChain: true,
          rejectUnauthorized: true,
        },
      });

      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => mockResponse,
      });

      await expect(
        mtlsUiamService.grantApiKey(
          new HTTPAuthorizationHeader('ApiKey', 'essu_api_key'),
          {
            name: 'api-key-from-grant',
          },
          null
        )
      ).resolves.toEqual(mockResponse);

      const expectedRequestBody: GrantUiamApiKeyRequestBody = {
        description: 'api-key-from-grant',
        internal: true,
        role_assignments: {
          limit: {
            access: ['application'],
            resource: ['project'],
          },
        },
      };

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith('https://uiam.service/uiam/api/v1/api-keys/_grant', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Kibana/9.0.0',
          Authorization: 'ApiKey essu_api_key',
        },
        body: JSON.stringify(expectedRequestBody),
        dispatcher: AGENT_MOCK,
      });
    });

    it('properly calls UIAM service to grant an API key with expiration', async () => {
      const mockResponse: GrantUiamApiKeyResponse = {
        id: 'api-key-id-with-exp',
        key: 'encoded-key-with-expiration',
        description: 'test-key-with-exp',
      };

      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => mockResponse,
      });

      await expect(
        uiamService.grantApiKey(new HTTPAuthorizationHeader('Bearer', 'access-token'), {
          name: 'test-key-with-exp',
          expiration: '7d',
        })
      ).resolves.toEqual(mockResponse);

      const expectedRequestBody: GrantUiamApiKeyRequestBody = {
        description: 'test-key-with-exp',
        internal: true,
        expiration: 'P7D',
        role_assignments: {
          limit: {
            access: ['application'],
            resource: ['project'],
          },
        },
      };

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith('https://uiam.service/uiam/api/v1/api-keys/_grant', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Kibana/9.0.0',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'secret',
          Authorization: 'Bearer access-token',
        },
        body: JSON.stringify(expectedRequestBody),
        dispatcher: AGENT_MOCK,
      });
    });

    describe('with configured unsafe default expiration', () => {
      let logger: ReturnType<typeof loggingSystemMock.createLogger>;
      let serviceWithDefaultExpiration: UiamService;
      beforeEach(() => {
        logger = loggingSystemMock.createLogger();
        serviceWithDefaultExpiration = new UiamService(
          logger,
          ConfigSchema.validate(
            {
              uiam: {
                enabled: true,
                url: 'https://uiam.service',
                sharedSecret: 'secret',
                ssl: { ...UIAM_SSL, certificateAuthorities: '/some/ca/path' },
                unsafe: { grantedApiKeyDefaultExpiration: '4h' },
              },
            },
            { serverless: true }
          ).uiam,
          {
            kibanaServerResourceURL:
              'https://my-project.kb.us-east-1.cloud.es.io:9243/api/agent_builder/mcp',
            kibanaVersion: '9.0.0',
          }
        );

        fetchSpy.mockResolvedValue({
          ok: true,
          json: async () => ({ id: 'api-key-id', key: 'encoded-key', description: 'test-key' }),
        });
      });

      it('logs a warning on startup', () => {
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining(
            '`xpack.security.uiam.unsafe.grantedApiKeyDefaultExpiration` is set to [PT4H]'
          )
        );
      });

      it('applies the default expiration when none is specified', async () => {
        await serviceWithDefaultExpiration.grantApiKey(
          new HTTPAuthorizationHeader('Bearer', 'access-token'),
          { name: 'test-key' }
        );

        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toEqual(
          expect.objectContaining({ description: 'test-key', expiration: 'PT4H' })
        );
      });

      it('prefers the explicitly specified expiration', async () => {
        await serviceWithDefaultExpiration.grantApiKey(
          new HTTPAuthorizationHeader('Bearer', 'access-token'),
          { name: 'test-key', expiration: '7d' }
        );

        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toEqual(
          expect.objectContaining({ description: 'test-key', expiration: 'P7D' })
        );
      });
    });

    it('does not log a warning on startup when no unsafe default expiration is configured', () => {
      const logger = loggingSystemMock.createLogger();
      new UiamService(
        logger,
        ConfigSchema.validate(
          {
            uiam: {
              enabled: true,
              url: 'https://uiam.service',
              sharedSecret: 'secret',
              ssl: UIAM_SSL,
            },
          },
          { serverless: true }
        ).uiam,
        {
          kibanaServerResourceURL:
            'https://my-project.kb.us-east-1.cloud.es.io:9243/api/agent_builder/mcp',
          kibanaVersion: '9.0.0',
        }
      );

      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('rejects invalid expiration without calling UIAM', async () => {
      await expect(
        uiamService.grantApiKey(new HTTPAuthorizationHeader('Bearer', 'access-token'), {
          name: 'test-key',
          expiration: 'invalid',
        })
      ).rejects.toThrow('Failed to parse value as time value');

      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('does not set expiration when none is specified and no default is configured', async () => {
      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => ({ id: 'api-key-id', key: 'encoded-key', description: 'test-key' }),
      });

      await uiamService.grantApiKey(new HTTPAuthorizationHeader('Bearer', 'access-token'), {
        name: 'test-key',
      });

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).not.toHaveProperty('expiration');
    });

    it('throws error if granting API key fails with 400 status code', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 400,
        headers: new Headers(),
        json: async () => ({ error: { message: 'Invalid request' } }),
      });

      await expect(
        uiamService.grantApiKey(new HTTPAuthorizationHeader('Bearer', 'access-token'), {
          name: 'test-key',
        })
      ).rejects.toThrow('Invalid request');

      const expectedRequestBody: GrantUiamApiKeyRequestBody = {
        description: 'test-key',
        internal: true,
        role_assignments: {
          limit: {
            access: ['application'],
            resource: ['project'],
          },
        },
      };

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith('https://uiam.service/uiam/api/v1/api-keys/_grant', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Kibana/9.0.0',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'secret',
          Authorization: 'Bearer access-token',
        },
        body: JSON.stringify(expectedRequestBody),
        dispatcher: AGENT_MOCK,
      });
    });

    it('throws error with "Unknown error" message if error response has no message', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 500,
        headers: new Headers(),
        json: async () => ({ error: {} }),
      });

      await expect(
        uiamService.grantApiKey(new HTTPAuthorizationHeader('Bearer', 'access-token'), {
          name: 'test-key',
        })
      ).rejects.toThrow('Unknown error');
    });

    it('throws error if granting API key fails with 401 unauthorized status code', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 401,
        headers: new Headers(),
        json: async () => ({ error: { message: 'Unauthorized' } }),
      });

      await expect(
        uiamService.grantApiKey(new HTTPAuthorizationHeader('Bearer', 'invalid-token'), {
          name: 'test-key',
        })
      ).rejects.toThrow('Unauthorized');
    });

    it('throws error if granting API key fails with 403 forbidden status code', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 403,
        headers: new Headers(),
        json: async () => ({ error: { message: 'Forbidden' } }),
      });

      await expect(
        uiamService.grantApiKey(new HTTPAuthorizationHeader('Bearer', 'access-token'), {
          name: 'test-key',
        })
      ).rejects.toThrow('Forbidden');
    });

    it('throws error if granting API key fails with 500 server error status code', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 500,
        headers: new Headers(),
        json: async () => ({ error: { message: 'Internal Server Error' } }),
      });

      await expect(
        uiamService.grantApiKey(new HTTPAuthorizationHeader('Bearer', 'access-token'), {
          name: 'test-key',
        })
      ).rejects.toThrow('Internal Server Error');
    });
  });

  describe('#cloneApiKey', () => {
    const source = 'essu_source_key';

    it('asks UIAM to clone the key, authenticated by the client certificate alone', async () => {
      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => ({
          id: 'clone-id',
          key: 'essu_clone_key',
          description: 'my-clone',
          organization_id: 'org-id',
          internal: true,
          role_assignments: {},
          creation_date: '2026-11-13T00:00:00Z',
        }),
      });

      await expect(uiamService.cloneApiKey(source, 'my-clone')).resolves.toEqual({
        id: 'clone-id',
        key: 'essu_clone_key',
        description: 'my-clone',
      });

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith('https://uiam.service/uiam/api/v1/api-keys/_clone', {
        method: 'POST',
        // Neither the key's `Authorization` nor Kibana's shared secret is sent.
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'Kibana/9.0.0' },
        // The limit is what lets UIAM clone an external key.
        body: JSON.stringify({
          api_key: 'essu_source_key',
          description: 'my-clone',
          role_assignments: { limit: { access: ['application'], resource: ['project'] } },
        }),
        dispatcher: AGENT_MOCK,
      });
    });

    it.each([
      ['no key', {}],
      ['an empty key', { id: 'clone-id', key: '', description: 'my-clone' }],
      ['an empty body', undefined],
      ['a key that is not a string', { id: 'clone-id', key: 1, description: 'my-clone' }],
    ])('rejects a response with %s', async (_, body) => {
      fetchSpy.mockResolvedValue({ ok: true, status: 200, json: async () => body });

      await expect(uiamService.cloneApiKey(source, 'my-clone')).rejects.toThrow(
        'UIAM returned an unexpected response when cloning an API key'
      );
    });

    it('does not log the key it clones or the key it gets', async () => {
      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => ({ id: 'clone-id', key: 'essu_clone_key', description: 'my-clone' }),
      });

      await uiamService.cloneApiKey(source, 'my-clone');

      const logged = JSON.stringify(uiamServiceLogger.debug.mock.calls);
      expect(logged).not.toContain('essu_source_key');
      expect(logged).not.toContain('essu_clone_key');
    });
  });

  describe('#revokeApiKey', () => {
    const createApiKeyRequest = () =>
      httpServerMock.createKibanaRequest({ headers: { authorization: 'ApiKey essu_api_key' } });

    it('properly calls UIAM service to revoke an API key', async () => {
      fetchSpy.mockResolvedValue({
        ok: true,
        status: 204,
      });

      await uiamService.revokeApiKey(createApiKeyRequest(), 'test-key-id');

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/api-keys/test-key-id',
        {
          method: 'DELETE',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'Kibana/9.0.0',
            [ES_CLIENT_AUTHENTICATION_HEADER]: 'secret',
            Authorization: 'ApiKey essu_api_key',
          },
          dispatcher: AGENT_MOCK,
        }
      );
    });

    it('throws error if revocation fails with 400 status code', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 400,
        headers: new Headers(),
        json: async () => ({ error: { message: 'Bad request' } }),
      });

      await expect(uiamService.revokeApiKey(createApiKeyRequest(), 'test-key-id')).rejects.toThrow(
        'Bad request'
      );

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/api-keys/test-key-id',
        {
          method: 'DELETE',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'Kibana/9.0.0',
            [ES_CLIENT_AUTHENTICATION_HEADER]: 'secret',
            Authorization: 'ApiKey essu_api_key',
          },
          dispatcher: AGENT_MOCK,
        }
      );
    });
  });

  describe('#convertApiKeys', () => {
    it('properly calls UIAM service to convert API keys with injected endpoint', async () => {
      const mockResponse = {
        results: [
          {
            status: 'success',
            id: 'converted-key-id',
            key: 'essu_converted_key',
            description: 'converted key',
            organization_id: 'org-123',
            internal: true,
            role_assignments: {},
            creation_date: '2026-01-01T00:00:00Z',
            expiration_date: null,
          },
        ],
      };

      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => mockResponse,
      });

      await expect(uiamService.convertApiKeys(['es-api-key-base64'])).resolves.toEqual(
        mockResponse
      );

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith('https://uiam.service/uiam/api/v1/api-keys/_convert', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Kibana/9.0.0',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'secret',
        },
        body: JSON.stringify({
          keys: [
            { type: 'elasticsearch', key: 'es-api-key-base64', endpoint: 'https://es.example.com' },
          ],
        }),
        dispatcher: AGENT_MOCK,
      });
    });

    it('properly calls UIAM service to convert multiple API keys with injected endpoint', async () => {
      const mockResponse = {
        results: [
          {
            status: 'success',
            id: 'key-1',
            key: 'essu_key_1',
            description: 'key 1',
            organization_id: 'org-1',
            internal: true,
            role_assignments: {},
            creation_date: '2026-01-01T00:00:00Z',
            expiration_date: null,
          },
          {
            status: 'failed',
            code: 'ES_API_KEY_AUTHENTICATION_FAILED',
            message: 'Auth failed',
            resource: null,
            type: 'UNKNOWN',
          },
        ],
      };

      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => mockResponse,
      });

      await expect(uiamService.convertApiKeys(['valid-key', 'invalid-key'])).resolves.toEqual(
        mockResponse
      );

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith('https://uiam.service/uiam/api/v1/api-keys/_convert', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Kibana/9.0.0',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'secret',
        },
        body: JSON.stringify({
          keys: [
            { type: 'elasticsearch', key: 'valid-key', endpoint: 'https://es.example.com' },
            { type: 'elasticsearch', key: 'invalid-key', endpoint: 'https://es.example.com' },
          ],
        }),
        dispatcher: AGENT_MOCK,
      });
    });

    it('throws when elasticsearchUrl is not configured', async () => {
      const serviceWithoutUrl = new UiamService(
        loggingSystemMock.createLogger(),
        ConfigSchema.validate(
          {
            uiam: {
              enabled: true,
              url: 'https://uiam.service',
              sharedSecret: 'secret',
              ssl: { ...UIAM_SSL, certificateAuthorities: '/some/ca/path' },
            },
          },
          { serverless: true }
        ).uiam,
        { kibanaServerResourceURL: 'https://kibana.test', kibanaVersion: '9.0.0' }
      );

      await expect(serviceWithoutUrl.convertApiKeys(['es-api-key'])).rejects.toThrow(
        'Cannot convert API keys: Elasticsearch URL could not be resolved from cloud.id'
      );

      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('throws error if conversion fails with 400 status code', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 400,
        headers: new Headers(),
        json: async () => ({ error: { message: 'Must authenticate using mTLS' } }),
      });

      await expect(uiamService.convertApiKeys(['es-api-key'])).rejects.toThrow(
        'Must authenticate using mTLS'
      );

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith('https://uiam.service/uiam/api/v1/api-keys/_convert', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Kibana/9.0.0',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'secret',
        },
        body: JSON.stringify({
          keys: [{ type: 'elasticsearch', key: 'es-api-key', endpoint: 'https://es.example.com' }],
        }),
        dispatcher: AGENT_MOCK,
      });
    });
  });

  describe('#getApiKeyCreator', () => {
    const authorization = new HTTPAuthorizationHeader('ApiKey', 'essu_api_key');
    // A background task's fake request, which Kibana's own client authentication speaks for.
    const getCreator = (credential: HTTPAuthorizationHeader = authorization) =>
      uiamService.getApiKeyCreator(
        httpServerMock.createFakeKibanaRequest({
          headers: { authorization: credential.toString() },
        })
      );
    const respondWith = (creator?: Record<string, string | number>) =>
      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => ({
          type: 'api-key',
          api_key_id: 'api-key-id',
          credentials: { id: 'api-key-id', type: 'api-key', internal: true, creator },
        }),
      });

    it('authenticates the key with Kibana client authentication and returns a user creator', async () => {
      respondWith({ type: 'user', user_id: 12345 });

      await expect(getCreator()).resolves.toEqual({
        type: 'user',
        user_id: 12345,
      });

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/authentication/_authenticate',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'Kibana/9.0.0',
            [ES_CLIENT_AUTHENTICATION_HEADER]: 'secret',
            Authorization: 'ApiKey essu_api_key',
          },
          signal: expect.any(AbortSignal),
          dispatcher: AGENT_MOCK,
        }
      );
    });

    it("keeps another client's relayed authentication instead of replacing it with Kibana's", async () => {
      respondWith({ type: 'user', user_id: 12345 });

      await uiamService.getApiKeyCreator(
        httpServerMock.createKibanaRequest({
          headers: {
            authorization: authorization.toString(),
            [ES_CLIENT_AUTHENTICATION_HEADER]: 'relayed-secret',
          },
        })
      );

      expect(fetchSpy.mock.calls[0][1].headers).toEqual(
        expect.objectContaining({ [ES_CLIENT_AUTHENTICATION_HEADER]: 'relayed-secret' })
      );
    });

    it('gives up on a lookup that never answers, and does not keep the failure', async () => {
      jest.useFakeTimers();
      try {
        // UIAM accepts the connection and then stalls: the call only ends when its signal aborts.
        fetchSpy.mockImplementationOnce(
          (_url, init) =>
            new Promise((_resolve, reject) => {
              init.signal.addEventListener('abort', () => reject(init.signal.reason));
            })
        );

        const stalled = expect(getCreator()).rejects.toThrow('aborted due to timeout');
        await jest.advanceTimersByTimeAsync(4_999);
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1);
        await stalled;

        respondWith({ type: 'user', user_id: 12345 });
        await expect(getCreator()).resolves.toEqual({ type: 'user', user_id: 12345 });
        expect(fetchSpy).toHaveBeenCalledTimes(2);
        // The deadline of a lookup that answered in time doesn't linger.
        expect(jest.getTimerCount()).toBe(0);
      } finally {
        jest.useRealTimers();
      }
    });

    it.each([
      ['an Elasticsearch API key', new HTTPAuthorizationHeader('ApiKey', 'some-es-api-key')],
      ['a UIAM bearer token', new HTTPAuthorizationHeader('Bearer', 'essu_access_token')],
    ])('does not ask UIAM for %s', async (_, credential) => {
      await expect(getCreator(credential)).resolves.toBeUndefined();
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    describe('for an external (user-created) key', () => {
      // UIAM rejects an external key that is presented with client authentication.
      const expectNoClientAuthentication = () => {
        const { headers } = fetchSpy.mock.calls[0][1];
        expect(headers).toEqual({
          'Content-Type': 'application/json',
          'User-Agent': 'Kibana/9.0.0',
          Authorization: 'ApiKey essu_api_key',
        });
        expect(headers).not.toHaveProperty(ES_CLIENT_AUTHENTICATION_HEADER);
      };

      it('returns the creator, asking without client authentication, for a fake request marked as external', async () => {
        respondWith({ type: 'user', user_id: 12345 });
        const fakeRequest = httpServerMock.createFakeKibanaRequest({
          headers: { authorization: authorization.toString() },
        });
        markExternalUiamCredential(fakeRequest);

        await expect(uiamService.getApiKeyCreator(fakeRequest)).resolves.toEqual({
          type: 'user',
          user_id: 12345,
        });
        expectNoClientAuthentication();
      });

      it('returns the creator, asking without client authentication, for a real request that carries none', async () => {
        respondWith({ type: 'user', user_id: 12345 });
        const request = httpServerMock.createKibanaRequest({
          headers: { authorization: authorization.toString() },
        });

        await expect(uiamService.getApiKeyCreator(request)).resolves.toEqual({
          type: 'user',
          user_id: 12345,
        });
        expectNoClientAuthentication();
      });
    });

    it('returns an API key creator for a key granted from another API key', async () => {
      respondWith({ type: 'api-key', api_key_id: 'source-key-id' });

      await expect(getCreator()).resolves.toEqual({
        type: 'api-key',
        api_key_id: 'source-key-id',
      });
    });

    it('returns an organization service account creator for a key granted by one', async () => {
      respondWith({
        type: 'organization-service-account',
        organization_service_account_id: 'service-account-id',
      });

      await expect(getCreator()).resolves.toEqual({
        type: 'organization-service-account',
        organization_service_account_id: 'service-account-id',
      });
    });

    it.each([
      ['a creator type that is not supported', { type: 'some-future-creator-type', id: 'id' }],
      ['no creator', undefined],
      ['a user creator without a numeric id', { type: 'user', user_id: 'not-a-number' }],
      ['an API key creator without an id', { type: 'api-key' }],
      [
        'an organization service account creator without an id',
        { type: 'organization-service-account' },
      ],
    ])('returns undefined when UIAM reports %s', async (_, creator) => {
      respondWith(creator);

      await expect(getCreator()).resolves.toBeUndefined();
      expect(uiamServiceLogger.debug).toHaveBeenCalledWith(
        expect.stringContaining('UIAM did not report a supported creator for the API key')
      );
      expect(uiamServiceLogger.warn).not.toHaveBeenCalled();
      expect(uiamServiceLogger.error).not.toHaveBeenCalled();
    });

    it.each([
      ['a creator', { type: 'user', user_id: 12345 }],
      ['that there is no known creator', undefined],
    ])('caches %s', async (_, creator) => {
      respondWith(creator);

      const first = await getCreator();
      await expect(getCreator()).resolves.toEqual(first);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('shares one lookup between concurrent requests for the same key', async () => {
      respondWith({ type: 'user', user_id: 12345 });

      const creators = await Promise.all([getCreator(), getCreator(), getCreator()]);

      expect(creators).toEqual(Array(3).fill({ type: 'user', user_id: 12345 }));
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('looks up each key separately', async () => {
      respondWith({ type: 'user', user_id: 12345 });

      await getCreator();
      await getCreator(new HTTPAuthorizationHeader('ApiKey', 'essu_another'));

      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it('throws a 401 without logging when UIAM rejects the key', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 401,
        headers: new Headers(),
        json: async () => ({ error: { message: 'Authentication failed', code: '0x8560B2' } }),
      });

      await expect(getCreator().catch(getErrorStatusCode)).resolves.toBe(401);
      // Callers log the failure with their own context, and decide whether it's an error.
      expect(uiamServiceLogger.error).not.toHaveBeenCalled();
    });
  });

  describe('#createServiceAccount', () => {
    const roleAssignments = {
      project: {
        security: [
          {
            role_id: 'security-application-only',
            organization_id: 'organization-id',
            all: false,
            project_ids: ['project-id'],
            application_roles: ['viewer'],
          },
        ],
      },
    };
    const body = {
      organization_id: 'organization-id',
      name: 'nightshift-relay',
      project_type: 'security' as const,
      project_id: 'project-id',
      role_assignments: roleAssignments,
      assumable_by: [
        {
          type: 'project-service-account' as const,
          organization_id: 'organization-id',
          project_type: 'security',
          project_id: 'project-id',
        },
      ],
    };

    it('properly calls UIAM service to create a service account', async () => {
      const mockResponse: UiamServiceAccount = {
        id: 'service-account-id',
        type: 'organization',
        scope: 'project',
        name: 'nightshift-relay',
        organization_id: 'organization-id',
        project_type: 'security',
        project_id: 'project-id',
        role_assignments: roleAssignments,
        assumable_by: body.assumable_by,
      };

      fetchSpy.mockResolvedValue({ ok: true, json: async () => mockResponse });

      await expect(
        uiamService.createServiceAccount(
          new HTTPAuthorizationHeader('Bearer', 'access-token'),
          body
        )
      ).resolves.toEqual(mockResponse);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith('https://uiam.service/uiam/api/v1/service-accounts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Kibana/9.0.0',
          [ES_CLIENT_AUTHENTICATION_HEADER]: 'secret',
          Authorization: 'Bearer access-token',
        },
        body: JSON.stringify({
          ...body,
          type: 'organization',
          scope: 'project',
        }),
        dispatcher: AGENT_MOCK,
      });
    });

    it('forwards a description as part of the request body', async () => {
      fetchSpy.mockResolvedValue({ ok: true, json: async () => ({ id: 'service-account-id' }) });

      await uiamService.createServiceAccount(
        new HTTPAuthorizationHeader('Bearer', 'access-token'),
        { ...body, description: 'Relays the nightshift alerts.' }
      );

      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/service-accounts',
        expect.objectContaining({
          body: JSON.stringify({
            ...body,
            description: 'Relays the nightshift alerts.',
            type: 'organization',
            scope: 'project',
          }),
        })
      );
    });

    it.each([false, true])(
      'authenticates API keys with client authentication withheld=%s',
      async (withheld) => {
        fetchSpy.mockResolvedValue({ ok: true, json: async () => ({ id: 'service-account-id' }) });
        await uiamService.createServiceAccount(
          new HTTPAuthorizationHeader('ApiKey', 'essu_key'),
          body,
          withheld ? null : undefined
        );
        expect(fetchSpy).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({
            headers: {
              'Content-Type': 'application/json',
              'User-Agent': 'Kibana/9.0.0',
              Authorization: 'ApiKey essu_key',
              ...(withheld ? {} : { [ES_CLIENT_AUTHENTICATION_HEADER]: 'secret' }),
            },
          })
        );
      }
    );

    it('withholds only the shared secret (not the mTLS certificate) when client authentication is not requested', async () => {
      agentSpy.mockClear();
      const mtlsUiamService = new UiamService(
        loggingSystemMock.createLogger(),
        ConfigSchema.validate(
          {
            uiam: {
              enabled: true,
              url: 'https://uiam.service',
              sharedSecret: 'secret',
              ssl: {
                certificateAuthorities: '/some/ca/path',
                certificate: '/path/to/cert.pem',
                key: '/path/to/key.pem',
              },
            },
          },
          { serverless: true }
        ).uiam,
        { kibanaServerResourceURL: 'https://kibana.test', kibanaVersion: '9.0.0' }
      );

      // The dispatcher created during construction always includes the mTLS client certificate.
      expect(agentSpy).toHaveBeenCalledWith({
        connect: {
          ca: ['mocked file content for /some/ca/path'],
          cert: UIAM_CERTIFICATE,
          key: UIAM_KEY,
          allowPartialTrustChain: true,
          rejectUnauthorized: true,
        },
      });

      fetchSpy.mockResolvedValue({ ok: true, json: async () => ({ id: 'service-account-id' }) });
      await mtlsUiamService.createServiceAccount(
        new HTTPAuthorizationHeader('ApiKey', 'essu_key'),
        body,
        null
      );

      expect(fetchSpy).toHaveBeenCalledWith('https://uiam.service/uiam/api/v1/service-accounts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Kibana/9.0.0',
          Authorization: 'ApiKey essu_key',
        },
        body: JSON.stringify({
          ...body,
          type: 'organization',
          scope: 'project',
        }),
        dispatcher: AGENT_MOCK,
      });
    });

    it('reproduces the UIAM status code and payload when creation fails', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 409,
        headers: new Headers(),
        json: async () => ({
          error: {
            code: 'SERVICE_ACCOUNT_LIMIT_REACHED',
            type: 'conflict',
            message: 'Project has reached its service account limit',
          },
        }),
      });

      await expect(
        uiamService.createServiceAccount(
          new HTTPAuthorizationHeader('Bearer', 'access-token'),
          body
        )
      ).rejects.toMatchObject({
        output: { statusCode: 409 },
      });
    });

    it('logs and rethrows transport errors', async () => {
      fetchSpy.mockRejectedValue(new Error('socket hang up'));

      await expect(
        uiamService.createServiceAccount(
          new HTTPAuthorizationHeader('Bearer', 'access-token'),
          body
        )
      ).rejects.toThrow('socket hang up');
    });
  });

  describe('#listServiceAccounts', () => {
    const mockResponse = {
      service_accounts: [
        {
          id: 'service-account-id',
          type: 'organization',
          scope: 'project',
          name: 'nightshift-relay',
          organization_id: 'organization-id',
          project_type: 'security',
          project_id: 'project-id',
          role_assignments: {},
          assumable_by: [],
          creator: { type: 'user', id: 'user-id', first_name: 'Ada', last_name: 'Lovelace' },
        },
      ],
    };

    it('authenticates with the mTLS client certificate only, sending no credential headers', async () => {
      fetchSpy.mockResolvedValue({ ok: true, json: async () => mockResponse });

      await expect(uiamService.listServiceAccounts()).resolves.toEqual(mockResponse);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith('https://uiam.service/uiam/api/v1/service-accounts', {
        method: 'GET',
        headers: { 'User-Agent': 'Kibana/9.0.0' },
        dispatcher: AGENT_MOCK,
      });

      const [, { headers }] = fetchSpy.mock.calls[0];
      expect(headers).not.toHaveProperty('Authorization');
      expect(headers).not.toHaveProperty('authorization');
      expect(headers).not.toHaveProperty(ES_CLIENT_AUTHENTICATION_HEADER);
    });

    it('forwards limit and after as query parameters', async () => {
      fetchSpy.mockResolvedValue({ ok: true, json: async () => mockResponse });

      await uiamService.listServiceAccounts({
        limit: 25,
        after: 'cursor',
      });

      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/service-accounts?limit=25&after=cursor',
        expect.anything()
      );
    });

    it('reproduces the UIAM status code when listing is unsupported', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 501,
        headers: new Headers(),
        json: async () => ({
          error: {
            code: 'NOT_IMPLEMENTED',
            type: 'not_implemented',
            message: 'Listing service accounts is not implemented',
          },
        }),
      });

      await expect(uiamService.listServiceAccounts()).rejects.toMatchObject({
        output: { statusCode: 501 },
      });
    });

    it('reproduces a 403 when Kibana is not in assumable_by', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 403,
        headers: new Headers(),
        json: async () => ({
          error: {
            code: 'FORBIDDEN',
            type: 'authorization',
            message: 'The assumable_by list doesn’t authorize the principal',
          },
        }),
      });

      await expect(uiamService.listServiceAccounts()).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
    });

    it('reproduces a 401 when client credentials cannot be authenticated', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 401,
        headers: new Headers(),
        json: async () => ({
          error: {
            code: 'UNAUTHORIZED',
            type: 'authentication',
            message: 'Credentials could not be authenticated',
          },
        }),
      });

      await expect(uiamService.listServiceAccounts()).rejects.toMatchObject({
        output: { statusCode: 401 },
      });
    });

    it('logs and rethrows transport errors', async () => {
      fetchSpy.mockRejectedValue(new Error('socket hang up'));

      await expect(uiamService.listServiceAccounts()).rejects.toThrow('socket hang up');
    });
  });

  describe('#getServiceAccount', () => {
    const mockResponse = {
      id: 'service-account-id',
      type: 'organization',
      scope: 'project',
      name: 'nightshift-relay',
      organization_id: 'organization-id',
      project_type: 'security',
      project_id: 'project-id',
      role_assignments: {},
      assumable_by: [],
      creator: { type: 'user', id: 'user-id', first_name: 'Ada', last_name: 'Lovelace' },
      revoked: false,
    };

    it('authenticates with the mTLS client certificate only, sending no credential headers', async () => {
      fetchSpy.mockResolvedValue({ ok: true, json: async () => mockResponse });

      await expect(uiamService.getServiceAccount('service-account-id')).resolves.toEqual(
        mockResponse
      );

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/service-accounts/service-account-id',
        {
          method: 'GET',
          headers: { 'User-Agent': 'Kibana/9.0.0' },
          dispatcher: AGENT_MOCK,
        }
      );

      const [, { headers }] = fetchSpy.mock.calls[0];
      expect(headers).not.toHaveProperty('Authorization');
      expect(headers).not.toHaveProperty('authorization');
      expect(headers).not.toHaveProperty(ES_CLIENT_AUTHENTICATION_HEADER);
    });

    it('passes the signal on to the request', async () => {
      fetchSpy.mockResolvedValue({ ok: true, json: async () => mockResponse });
      const signal = new AbortController().signal;

      await uiamService.getServiceAccount('service-account-id', { signal });

      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/service-accounts/service-account-id',
        expect.objectContaining({ signal })
      );
    });

    it('URL-encodes the service account id', async () => {
      fetchSpy.mockResolvedValue({ ok: true, json: async () => mockResponse });

      await uiamService.getServiceAccount('id/with spaces');

      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/service-accounts/id%2Fwith%20spaces',
        expect.anything()
      );
    });

    it('resolves `null` for the 404 UIAM sends when the account disappears before the read, logging it at debug only', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 404,
        headers: new Headers(),
        json: async () => ({
          error: {
            code: UIAM_ERROR_CODES.SA_NOT_FOUND,
            type: 'DATA',
            message: 'Service account [missing] not found',
          },
        }),
      });

      await expect(uiamService.getServiceAccount('missing')).resolves.toBeNull();
      expect(uiamServiceLogger.error).not.toHaveBeenCalled();
      expect(uiamServiceLogger.debug).toHaveBeenCalledWith(
        'Service account [missing] was not found.'
      );
    });

    it('rejects a 404 that carries any other UIAM error code', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 404,
        headers: new Headers(),
        json: async () => ({
          error: {
            code: 'NOT_FOUND',
            type: 'not_found',
            message: 'Not found',
          },
        }),
      });

      await expect(uiamService.getServiceAccount('service-account-id')).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
      expect(uiamServiceLogger.error).toHaveBeenCalled();
    });

    it('rejects a 404 that carries no UIAM error code, which may come from a gateway', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 404,
        headers: new Headers(),
        json: async () => ({ ok: false, message: 'Unknown resource.' }),
      });

      await expect(uiamService.getServiceAccount('service-account-id')).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
      expect(uiamServiceLogger.error).toHaveBeenCalled();
    });

    it('resolves `null` for the 403 UIAM sends for an unknown account, logging it at debug only', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 403,
        headers: new Headers(),
        json: async () => ({
          error: {
            code: UIAM_ERROR_CODES.ORGANIZATION_SERVICE_ACCOUNT_NOT_FOUND,
            type: 'AUTHZ_DENY',
            message: 'Organization service account not found',
          },
        }),
      });

      await expect(uiamService.getServiceAccount('missing')).resolves.toBeNull();
      expect(uiamServiceLogger.error).not.toHaveBeenCalled();
      expect(uiamServiceLogger.warn).not.toHaveBeenCalled();
      expect(uiamServiceLogger.debug).toHaveBeenCalledWith(
        'Service account [missing] was not found.'
      );
    });

    it('logs any other refusal as an error', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 403,
        headers: new Headers(),
        json: async () => ({
          error: { code: '0x93B121', type: 'AUTHZ_DENY', message: 'Denied' },
        }),
      });

      await expect(uiamService.getServiceAccount('service-account-id')).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
      expect(uiamServiceLogger.error).toHaveBeenCalledTimes(1);
    });

    it('logs and rethrows transport errors', async () => {
      fetchSpy.mockRejectedValue(new Error('socket hang up'));

      await expect(uiamService.getServiceAccount('service-account-id')).rejects.toThrow(
        'socket hang up'
      );
    });

    it('rejects a 204, which says nothing about the account', async () => {
      fetchSpy.mockResolvedValue({ ok: true, status: 204 });

      await expect(uiamService.getServiceAccount('service-account-id')).rejects.toThrow(
        'UIAM answered with an unexpected response'
      );
      expect(uiamServiceLogger.error).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['a `null` body', null],
      ['an account without an `id`', { ...mockResponse, id: undefined }],
      ['an account whose `revoked` is not a boolean', { ...mockResponse, revoked: 'false' }],
      ['an account without `revoked`', { ...mockResponse, revoked: undefined }],
    ])('rejects a 200 with %s', async (_, body) => {
      fetchSpy.mockResolvedValue({ ok: true, status: 200, json: async () => body });

      await expect(uiamService.getServiceAccount('service-account-id')).rejects.toThrow(
        'UIAM answered with an unexpected response'
      );
      expect(uiamServiceLogger.error).toHaveBeenCalledTimes(1);
    });
  });

  describe('#revokeServiceAccount', () => {
    it('authenticates with the mTLS client certificate only, sending no credential headers', async () => {
      fetchSpy.mockResolvedValue({ ok: true, status: 204 });

      await expect(uiamService.revokeServiceAccount('service-account-id')).resolves.toBeUndefined();

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/service-accounts/service-account-id',
        {
          method: 'DELETE',
          headers: { 'User-Agent': 'Kibana/9.0.0' },
          dispatcher: AGENT_MOCK,
        }
      );

      const [, { headers }] = fetchSpy.mock.calls[0];
      expect(headers).not.toHaveProperty('Authorization');
      expect(headers).not.toHaveProperty('authorization');
      expect(headers).not.toHaveProperty(ES_CLIENT_AUTHENTICATION_HEADER);
    });

    it('URL-encodes the service account id', async () => {
      fetchSpy.mockResolvedValue({ ok: true, status: 204 });

      await uiamService.revokeServiceAccount('id/with spaces');

      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/service-accounts/id%2Fwith%20spaces',
        expect.anything()
      );
    });

    it('reproduces the UIAM refusal with its error code', async () => {
      const payload = {
        error: {
          code: '0xEDF789',
          type: 'forbidden',
          message: 'Service account with id [missing] is not found.',
        },
      };
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 403,
        headers: new Headers(),
        json: async () => payload,
      });

      await expect(uiamService.revokeServiceAccount('missing')).rejects.toMatchObject({
        output: { statusCode: 403, payload },
      });
    });

    it('logs and rethrows transport errors', async () => {
      fetchSpy.mockRejectedValue(new Error('socket hang up'));

      await expect(uiamService.revokeServiceAccount('service-account-id')).rejects.toThrow(
        'socket hang up'
      );
    });
  });

  describe('#exchangeServiceAccountToken', () => {
    const exchangeLogger = loggingSystemMock.createLogger();

    beforeEach(() => {
      jest.mocked(exchangeLogger.debug).mockClear();
      jest.mocked(exchangeLogger.error).mockClear();
      uiamService = new UiamService(
        exchangeLogger,
        ConfigSchema.validate(
          {
            uiam: {
              enabled: true,
              url: 'https://uiam.service',
              sharedSecret: 'secret',
              ssl: { certificate: '/path/to/cert.pem', key: '/path/to/key.pem' },
            },
          },
          { serverless: true }
        ).uiam,
        {
          kibanaServerResourceURL: 'https://my-project.kb.us-east-1.cloud.es.io:9243',
          kibanaVersion: '9.0.0',
        }
      );
    });

    it('authenticates with mTLS without a shared secret or user credential', async () => {
      fetchSpy.mockResolvedValue({ ok: true, json: async () => ({ token: 'essu_token' }) });

      await expect(uiamService.exchangeServiceAccountToken('service-account-id')).resolves.toEqual({
        token: 'essu_token',
      });

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/service-accounts/service-account-id/credentials/_exchange',
        {
          method: 'POST',
          headers: {
            'User-Agent': 'Kibana/9.0.0',
          },
          dispatcher: AGENT_MOCK,
        }
      );

      expect(agentSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          connect: expect.objectContaining({
            cert: UIAM_CERTIFICATE,
            key: UIAM_KEY,
          }),
        })
      );
      expect(exchangeLogger.debug).toHaveBeenCalledWith(
        expect.stringContaining('service-account-id')
      );
      const [, { headers }] = fetchSpy.mock.calls[0];
      expect(headers).not.toHaveProperty(ES_CLIENT_AUTHENTICATION_HEADER);
      expect(headers).not.toHaveProperty('Authorization');
      expect(headers).not.toHaveProperty('authorization');
    });

    it('URL-encodes the service account id', async () => {
      fetchSpy.mockResolvedValue({ ok: true, json: async () => ({ token: 'essu_token' }) });

      await uiamService.exchangeServiceAccountToken('id/../with special?chars');

      expect(fetchSpy).toHaveBeenCalledWith(
        `https://uiam.service/uiam/api/v1/service-accounts/${encodeURIComponent(
          'id/../with special?chars'
        )}/credentials/_exchange`,
        expect.anything()
      );
    });

    it('reproduces the UIAM status code and payload when the exchange fails', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 403,
        headers: new Headers(),
        json: async () => ({
          error: {
            code: 'FORBIDDEN',
            type: 'authorization',
            message: 'Principal is not authorized to assume this service account',
          },
        }),
      });

      await expect(
        uiamService.exchangeServiceAccountToken('service-account-id')
      ).rejects.toMatchObject({ output: { statusCode: 403 } });
    });

    it('logs and rethrows transport errors', async () => {
      fetchSpy.mockRejectedValue(new Error('secret-credential'));

      await expect(uiamService.exchangeServiceAccountToken('service-account-id')).rejects.toThrow(
        'secret-credential'
      );
      expect(exchangeLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('service-account-id')
      );
      for (const call of jest.mocked(exchangeLogger.error).mock.calls) {
        expect(String(call[0])).not.toContain('secret-credential');
      }
    });
  });

  describe('#authenticateAsKibana', () => {
    const authenticateLogger = loggingSystemMock.createLogger();

    beforeEach(() => {
      jest.mocked(authenticateLogger.debug).mockClear();
      jest.mocked(authenticateLogger.error).mockClear();
      uiamService = new UiamService(
        authenticateLogger,
        ConfigSchema.validate(
          {
            uiam: {
              enabled: true,
              url: 'https://uiam.service',
              sharedSecret: 'secret',
              ssl: { certificate: '/path/to/cert.pem', key: '/path/to/key.pem' },
            },
          },
          { serverless: true }
        ).uiam,
        {
          kibanaServerResourceURL: 'https://my-project.kb.us-east-1.cloud.es.io:9243',
          kibanaVersion: '9.0.0',
        }
      );
    });

    it('authenticates with mTLS only and requests a token', async () => {
      const uiamResponse = {
        type: 'project',
        project_id: 'project-1',
        project_type: 'elasticsearch',
        organization_id: 'org-1',
        token: 'essu_kibana-token',
      };
      fetchSpy.mockResolvedValue({ ok: true, json: async () => uiamResponse });

      await expect(uiamService.authenticateAsKibana()).resolves.toEqual(uiamResponse);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/authentication/_authenticate?include_token=true',
        {
          method: 'POST',
          headers: { 'User-Agent': 'Kibana/9.0.0' },
          dispatcher: AGENT_MOCK,
        }
      );
      expect(agentSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          connect: expect.objectContaining({
            cert: UIAM_CERTIFICATE,
            key: UIAM_KEY,
          }),
        })
      );

      const [, { headers }] = fetchSpy.mock.calls[0];
      expect(headers).not.toHaveProperty(ES_CLIENT_AUTHENTICATION_HEADER);
      expect(headers).not.toHaveProperty('Authorization');
      expect(headers).not.toHaveProperty('authorization');
    });

    it('passes the caller abort signal to the request', async () => {
      fetchSpy.mockResolvedValue({ ok: true, json: async () => ({ type: 'project' }) });
      const controller = new AbortController();

      await uiamService.authenticateAsKibana(controller.signal);

      expect(fetchSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ signal: controller.signal })
      );
    });

    it('logs an abort by the caller at debug level rather than as a failure', async () => {
      const controller = new AbortController();
      controller.abort();
      const abortError = new Error('This operation was aborted');
      abortError.name = 'AbortError';
      fetchSpy.mockRejectedValue(abortError);

      await expect(uiamService.authenticateAsKibana(controller.signal)).rejects.toBe(abortError);

      expect(authenticateLogger.error).not.toHaveBeenCalled();
      expect(authenticateLogger.debug).toHaveBeenCalledWith(
        expect.stringContaining('aborted by the caller')
      );
    });

    it('reproduces the UIAM status code and payload when authentication fails', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 401,
        headers: new Headers(),
        json: async () => ({
          error: {
            code: 'UNAUTHENTICATED',
            type: 'authentication',
            message: 'Client certificate could not be verified',
          },
        }),
      });

      await expect(uiamService.authenticateAsKibana()).rejects.toMatchObject({
        output: { statusCode: 401 },
      });
      expect(authenticateLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('HTTP status: 401')
      );
    });

    it('logs and rethrows transport errors without their message', async () => {
      fetchSpy.mockRejectedValue(new Error('secret-credential'));

      await expect(uiamService.authenticateAsKibana()).rejects.toThrow('secret-credential');
      expect(authenticateLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('HTTP status: unavailable')
      );
      for (const call of jest.mocked(authenticateLogger.error).mock.calls) {
        expect(String(call[0])).not.toContain('secret-credential');
      }
    });
  });

  describe('#createOAuthClient', () => {
    it('properly calls UIAM service to create an OAuth client', async () => {
      const mockResponse: OAuthClientResponse = {
        id: 'client-id',
        resource: 'https://test-project.kb.us-central1.gcp.elastic.cloud',
        client_name: 'Test Client',
      };

      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => mockResponse,
      });

      await expect(
        uiamService.createOAuthClient(createUiamRequest(), {
          resource: 'https://test-project.kb.us-central1.gcp.elastic.cloud',
          project_id: 'test-project-id',
          client_name: 'Test Client',
        })
      ).resolves.toEqual(mockResponse);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith('https://uiam.service/uiam/api/v1/oauth/clients', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Kibana/9.0.0',
          Authorization: 'Bearer essu_access-token',
        },
        body: JSON.stringify({
          resource: 'https://test-project.kb.us-central1.gcp.elastic.cloud',
          project_id: 'test-project-id',
          client_name: 'Test Client',
        }),
        dispatcher: AGENT_MOCK,
      });
    });

    it('throws error if creation fails', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 400,
        headers: new Headers(),
        json: async () => ({ error: { message: 'Bad request' } }),
      });

      await expect(
        uiamService.createOAuthClient(createUiamRequest(), {
          resource: 'https://test-project.kb.us-central1.gcp.elastic.cloud',
          project_id: 'test-project-id',
        })
      ).rejects.toThrow('Bad request');
    });

    it('forwards redirect_uris, client_logo, and client_metadata verbatim to UIAM', async () => {
      const mockResponse: OAuthClientResponse = {
        id: 'client-id',
        resource: 'https://test-project.kb.us-central1.gcp.elastic.cloud',
        redirect_uris: ['https://example.com/cb'],
        client_logo: { media_type: 'image/png', data: 'abc' },
      };

      fetchSpy.mockResolvedValue({ ok: true, json: async () => mockResponse });

      const body = {
        resource: 'https://test-project.kb.us-central1.gcp.elastic.cloud',
        project_id: 'test-project-id',
        client_type: 'confidential' as const,
        client_metadata: { owner: 'admin' },
        client_logo: { media_type: 'image/png', data: 'abc' },
        redirect_uris: ['https://example.com/cb'],
      };

      await expect(uiamService.createOAuthClient(createUiamRequest(), body)).resolves.toEqual(
        mockResponse
      );

      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/oauth/clients',
        expect.objectContaining({ method: 'POST', body: JSON.stringify(body) })
      );
    });

    it('surfaces UIAM ErrorDetails (code, type, resource) in the thrown Boom message', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 400,
        headers: new Headers(),
        json: async () => ({
          error: {
            code: 'INVALID_REDIRECT_URI',
            type: 'validation_error',
            resource: 'redirect_uris[0]',
            message: 'Redirect URI must not contain a fragment',
          },
        }),
      });

      await expect(
        uiamService.createOAuthClient(createUiamRequest(), {
          resource: 'https://test-project.kb.us-central1.gcp.elastic.cloud',
          project_id: 'test-project-id',
        })
      ).rejects.toThrow(
        '[INVALID_REDIRECT_URI/validation_error] Redirect URI must not contain a fragment (resource: redirect_uris[0])'
      );
    });
  });

  describe('#listOAuthClients', () => {
    it('properly calls UIAM service to list OAuth clients', async () => {
      const mockResponse = { clients: [] };

      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => mockResponse,
      });

      await expect(uiamService.listOAuthClients(createUiamRequest())).resolves.toEqual(
        mockResponse
      );

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith('https://uiam.service/uiam/api/v1/oauth/clients', {
        method: 'GET',
        headers: {
          'User-Agent': 'Kibana/9.0.0',
          Authorization: 'Bearer essu_access-token',
        },
        dispatcher: AGENT_MOCK,
      });
    });

    it('includes client_id query parameter when provided', async () => {
      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => ({ clients: [] }),
      });

      await uiamService.listOAuthClients(createUiamRequest(), 'specific-client-id');

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/oauth/clients?client_id=specific-client-id',
        {
          method: 'GET',
          headers: {
            'User-Agent': 'Kibana/9.0.0',
            Authorization: 'Bearer essu_access-token',
          },
          dispatcher: AGENT_MOCK,
        }
      );
    });

    it('includes project_id query parameter when provided', async () => {
      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => ({ clients: [] }),
      });

      await uiamService.listOAuthClients(createUiamRequest(), undefined, 'my-project-id');

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/oauth/clients?project_id=my-project-id',
        {
          method: 'GET',
          headers: {
            'User-Agent': 'Kibana/9.0.0',
            Authorization: 'Bearer essu_access-token',
          },
          dispatcher: AGENT_MOCK,
        }
      );
    });

    it('throws error if listing fails', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 403,
        headers: new Headers(),
        json: async () => ({ error: { message: 'Forbidden' } }),
      });

      await expect(uiamService.listOAuthClients(createUiamRequest())).rejects.toThrow('Forbidden');
    });
  });

  describe('#updateOAuthClient', () => {
    it('properly calls UIAM service to update an OAuth client', async () => {
      const mockResponse: OAuthClientResponse = {
        id: 'client-id',
        resource: 'https://test-project.kb.us-central1.gcp.elastic.cloud',
        client_name: 'Updated Name',
      };

      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => mockResponse,
      });

      await expect(
        uiamService.updateOAuthClient(createUiamRequest(), 'client-id', {
          client_name: 'Updated Name',
          client_metadata: { key: 'value' },
        })
      ).resolves.toEqual(mockResponse);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/oauth/clients/client-id',
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'Kibana/9.0.0',
            Authorization: 'Bearer essu_access-token',
          },
          body: JSON.stringify({ client_name: 'Updated Name', client_metadata: { key: 'value' } }),
          dispatcher: AGENT_MOCK,
        }
      );
    });

    it('throws error if update fails', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 404,
        headers: new Headers(),
        json: async () => ({ error: { message: 'Client not found' } }),
      });

      await expect(
        uiamService.updateOAuthClient(createUiamRequest(), 'missing-id', {
          client_metadata: {},
        })
      ).rejects.toThrow('Client not found');
    });

    it('encodes reserved characters in the client id path segment', async () => {
      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => ({
          id: 'weird/id?x#y',
          resource: 'https://test-project.kb.us-central1.gcp.elastic.cloud',
        }),
      });

      await uiamService.updateOAuthClient(createUiamRequest(), 'weird/id?x#y', {
        client_name: 'Updated',
      });

      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/oauth/clients/weird%2Fid%3Fx%23y',
        expect.objectContaining({ method: 'PATCH' })
      );
    });
  });

  describe('#revokeOAuthClient', () => {
    it('properly calls UIAM service to revoke an OAuth client', async () => {
      const mockResponse: OAuthClientResponse = {
        id: 'client-id',
        resource: 'https://test-project.kb.us-central1.gcp.elastic.cloud',
        revoked: true,
      };

      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => mockResponse,
      });

      await expect(
        uiamService.revokeOAuthClient(createUiamRequest(), 'client-id', 'no longer needed')
      ).resolves.toEqual(mockResponse);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/oauth/clients/client-id/_revoke',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'Kibana/9.0.0',
            Authorization: 'Bearer essu_access-token',
          },
          body: JSON.stringify({ reason: 'no longer needed' }),
          dispatcher: AGENT_MOCK,
        }
      );
    });

    it('throws error if revocation fails', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 400,
        headers: new Headers(),
        json: async () => ({ error: { message: 'Already revoked' } }),
      });

      await expect(uiamService.revokeOAuthClient(createUiamRequest(), 'client-id')).rejects.toThrow(
        'Already revoked'
      );
    });

    it('encodes reserved characters in the client id path segment', async () => {
      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => ({
          id: 'weird/id?x#y',
          resource: 'https://test-project.kb.us-central1.gcp.elastic.cloud',
          revoked: true,
        }),
      });

      await uiamService.revokeOAuthClient(createUiamRequest(), 'weird/id?x#y');

      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/oauth/clients/weird%2Fid%3Fx%23y/_revoke',
        expect.objectContaining({ method: 'POST' })
      );
    });
  });

  describe('#deleteOAuthClient', () => {
    it('properly calls UIAM service to delete an OAuth client', async () => {
      fetchSpy.mockResolvedValue({ ok: true, status: 204 });

      await expect(
        uiamService.deleteOAuthClient(createUiamRequest(), 'client-id')
      ).resolves.toBeUndefined();

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/oauth/clients/client-id',
        {
          method: 'DELETE',
          headers: {
            'User-Agent': 'Kibana/9.0.0',
            Authorization: 'Bearer essu_access-token',
          },
          dispatcher: AGENT_MOCK,
        }
      );
    });

    it('throws error if deletion fails', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 404,
        headers: new Headers(),
        json: async () => ({ error: { message: 'OAuth client not found' } }),
      });

      await expect(uiamService.deleteOAuthClient(createUiamRequest(), 'client-id')).rejects.toThrow(
        'OAuth client not found'
      );
    });

    it('encodes reserved characters in the client id path segment', async () => {
      fetchSpy.mockResolvedValue({ ok: true, status: 204 });

      await uiamService.deleteOAuthClient(createUiamRequest(), 'weird/id?x#y');

      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/oauth/clients/weird%2Fid%3Fx%23y',
        expect.objectContaining({ method: 'DELETE' })
      );
    });
  });

  describe('#listOAuthConnections', () => {
    it('properly calls UIAM service to list OAuth connections', async () => {
      const mockResponse = { connections: [] };

      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => mockResponse,
      });

      await expect(uiamService.listOAuthConnections(createUiamRequest())).resolves.toEqual(
        mockResponse
      );

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith('https://uiam.service/uiam/api/v1/oauth/connections', {
        method: 'GET',
        headers: {
          'User-Agent': 'Kibana/9.0.0',
          Authorization: 'Bearer essu_access-token',
        },
        dispatcher: AGENT_MOCK,
      });
    });

    it('includes query parameters when provided', async () => {
      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => ({ connections: [] }),
      });

      await uiamService.listOAuthConnections(
        createUiamRequest(),
        'cid',
        'conn-id',
        'my-project-id'
      );

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/oauth/connections?client_id=cid&connection_id=conn-id&project_id=my-project-id',
        {
          method: 'GET',
          headers: {
            'User-Agent': 'Kibana/9.0.0',
            Authorization: 'Bearer essu_access-token',
          },
          dispatcher: AGENT_MOCK,
        }
      );
    });

    it('includes project_id query parameter when provided', async () => {
      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => ({ connections: [] }),
      });

      await uiamService.listOAuthConnections(
        createUiamRequest(),
        undefined,
        undefined,
        'my-project-id'
      );

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/oauth/connections?project_id=my-project-id',
        {
          method: 'GET',
          headers: {
            'User-Agent': 'Kibana/9.0.0',
            Authorization: 'Bearer essu_access-token',
          },
          dispatcher: AGENT_MOCK,
        }
      );
    });

    it('throws error if listing fails', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 500,
        headers: new Headers(),
        json: async () => ({ error: { message: 'Internal Server Error' } }),
      });

      await expect(uiamService.listOAuthConnections(createUiamRequest())).rejects.toThrow(
        'Internal Server Error'
      );
    });
  });

  describe('#updateOAuthConnection', () => {
    it('properly calls UIAM service to update an OAuth connection', async () => {
      const mockResponse: OAuthConnectionResponse = {
        id: 'conn-id',
        client_id: 'client-id',
        resource: 'https://test-project.kb.us-central1.gcp.elastic.cloud',
        name: 'New name',
      };

      fetchSpy.mockResolvedValue({ ok: true, json: async () => mockResponse });

      await expect(
        uiamService.updateOAuthConnection(createUiamRequest(), 'client-id', 'conn-id', {
          name: 'New name',
        })
      ).resolves.toEqual(mockResponse);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/oauth/clients/client-id/connections/conn-id',
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'Kibana/9.0.0',
            Authorization: 'Bearer essu_access-token',
          },
          body: JSON.stringify({ name: 'New name' }),
          dispatcher: AGENT_MOCK,
        }
      );
    });

    it('throws error if update fails', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 404,
        headers: new Headers(),
        json: async () => ({ error: { message: 'Connection not found' } }),
      });

      await expect(
        uiamService.updateOAuthConnection(createUiamRequest(), 'client-id', 'missing', {
          name: 'x',
        })
      ).rejects.toThrow('Connection not found');
    });

    it('encodes reserved characters in both path segments', async () => {
      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => ({
          id: 'conn/id?x',
          client_id: 'client/id#y',
          resource: 'https://test-project.kb.us-central1.gcp.elastic.cloud',
          name: 'n',
        }),
      });

      await uiamService.updateOAuthConnection(createUiamRequest(), 'client/id#y', 'conn/id?x', {
        name: 'n',
      });

      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/oauth/clients/client%2Fid%23y/connections/conn%2Fid%3Fx',
        expect.objectContaining({ method: 'PATCH' })
      );
    });
  });

  describe('#revokeOAuthConnection', () => {
    it('properly calls UIAM service to revoke an OAuth connection', async () => {
      const mockResponse: OAuthConnectionResponse = {
        id: 'conn-id',
        client_id: 'client-id',
        resource: 'https://test-project.kb.us-central1.gcp.elastic.cloud',
        revoked: true,
      };

      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => mockResponse,
      });

      await expect(
        uiamService.revokeOAuthConnection(createUiamRequest(), 'client-id', 'conn-id', 'revoked')
      ).resolves.toEqual(mockResponse);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/oauth/clients/client-id/connections/conn-id/_revoke',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'Kibana/9.0.0',
            Authorization: 'Bearer essu_access-token',
          },
          body: JSON.stringify({ reason: 'revoked' }),
          dispatcher: AGENT_MOCK,
        }
      );
    });

    it('throws error if revocation fails', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 400,
        headers: new Headers(),
        json: async () => ({ error: { message: 'Connection not found' } }),
      });

      await expect(
        uiamService.revokeOAuthConnection(createUiamRequest(), 'client-id', 'conn-id')
      ).rejects.toThrow('Connection not found');
    });

    it('encodes reserved characters in both path segments', async () => {
      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => ({
          id: 'conn/id?x',
          client_id: 'client/id#y',
          resource: 'https://test-project.kb.us-central1.gcp.elastic.cloud',
          revoked: true,
        }),
      });

      await uiamService.revokeOAuthConnection(createUiamRequest(), 'client/id#y', 'conn/id?x');

      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/oauth/clients/client%2Fid%23y/connections/conn%2Fid%3Fx/_revoke',
        expect.objectContaining({ method: 'POST' })
      );
    });
  });

  describe('#deleteOAuthConnection', () => {
    it('properly calls UIAM service to delete an OAuth connection', async () => {
      fetchSpy.mockResolvedValue({ ok: true, status: 204 });

      await expect(
        uiamService.deleteOAuthConnection(createUiamRequest(), 'client-id', 'conn-id')
      ).resolves.toBeUndefined();

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/oauth/clients/client-id/connections/conn-id',
        {
          method: 'DELETE',
          headers: {
            'User-Agent': 'Kibana/9.0.0',
            Authorization: 'Bearer essu_access-token',
          },
          dispatcher: AGENT_MOCK,
        }
      );
    });

    it('throws error if deletion fails', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 404,
        headers: new Headers(),
        json: async () => ({ error: { message: 'Connection not found' } }),
      });

      await expect(
        uiamService.deleteOAuthConnection(createUiamRequest(), 'client-id', 'conn-id')
      ).rejects.toThrow('Connection not found');
    });

    it('encodes reserved characters in both path segments', async () => {
      fetchSpy.mockResolvedValue({ ok: true, status: 204 });

      await uiamService.deleteOAuthConnection(createUiamRequest(), 'client/id#y', 'conn/id?x');

      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/oauth/clients/client%2Fid%23y/connections/conn%2Fid%3Fx',
        expect.objectContaining({ method: 'DELETE' })
      );
    });
  });

  describe('#checkAuthorization', () => {
    const checks = [
      { action: 'get', resource: { type: 'billing-details', organization_id: 'org' } },
    ];

    it('forwards the checks with the request credentials and normalizes the decisions', async () => {
      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => ({
          decision: 'deny',
          checks: [
            { check: checks[0], decision: 'permit' },
            {
              check: { action: 'update', resource: { type: 'billing-details' } },
              decision: 'deny',
            },
          ],
        }),
      });

      await expect(uiamService.checkAuthorization(createUiamRequest(), checks)).resolves.toEqual({
        permitted: false,
        checks: [
          { ...checks[0], permitted: true },
          { action: 'update', resource: { type: 'billing-details' }, permitted: false },
        ],
      });

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/authorization/_check',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'Kibana/9.0.0',
            Authorization: 'Bearer essu_access-token',
          },
          body: JSON.stringify({ checks }),
          dispatcher: AGENT_MOCK,
        }
      );
    });

    it('permits when every check is permitted', async () => {
      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => ({
          decision: 'permit',
          checks: [{ check: checks[0], decision: 'permit' }],
        }),
      });

      await expect(uiamService.checkAuthorization(createUiamRequest(), checks)).resolves.toEqual({
        permitted: true,
        checks: [{ ...checks[0], permitted: true }],
      });
    });

    it('relays the inbound client authentication that rode in with the token', async () => {
      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => ({ decision: 'permit', checks: [] }),
      });

      await uiamService.checkAuthorization(createUiamRequest('inbound-secret'), checks);

      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/authorization/_check',
        expect.objectContaining({
          headers: expect.objectContaining({
            [ES_CLIENT_AUTHENTICATION_HEADER]: 'inbound-secret',
            Authorization: 'Bearer essu_access-token',
          }),
        })
      );
    });

    it('fails without calling UIAM when the request does not carry a UIAM credential', async () => {
      await expect(
        uiamService.checkAuthorization(
          httpServerMock.createKibanaRequest({ headers: { authorization: 'Bearer es-token' } }),
          checks
        )
      ).rejects.toThrow('Provided credential is not compatible with UIAM');

      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('fails if UIAM responds with an error', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 403,
        headers: new Map(),
        json: async () => ({ error: { code: 'AUTHZ_DENY', message: 'Forbidden' } }),
      });

      await expect(uiamService.checkAuthorization(createUiamRequest(), checks)).rejects.toThrow(
        '[AUTHZ_DENY] Forbidden'
      );
    });
  });

  describe('#resolveUsers', () => {
    it('returns an empty map without calling UIAM when there are no user ids', async () => {
      await expect(uiamService.resolveUsers(createUiamRequest(), [])).resolves.toEqual({
        users: {},
      });

      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('resolves a single user id', async () => {
      const mockResponse = {
        users: {
          'user-1': { email: 'a@example.com', first_name: 'Ada', last_name: 'Lovelace' },
        },
      };

      fetchSpy.mockResolvedValue({ ok: true, json: async () => mockResponse });

      await expect(uiamService.resolveUsers(createUiamRequest(), ['user-1'])).resolves.toEqual(
        mockResponse
      );

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/users?user_id=user-1',
        {
          method: 'GET',
          headers: {
            'User-Agent': 'Kibana/9.0.0',
            Authorization: 'Bearer essu_access-token',
          },
          dispatcher: AGENT_MOCK,
        }
      );
    });

    it('comma-joins and deduplicates user ids', async () => {
      fetchSpy.mockResolvedValue({ ok: true, json: async () => ({ users: {} }) });

      await uiamService.resolveUsers(createUiamRequest(), ['user-1', 'user-2', 'user-1']);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://uiam.service/uiam/api/v1/users?user_id=user-1%2Cuser-2',
        expect.objectContaining({ method: 'GET' })
      );
    });

    it('splits large lists into batches and merges the results', async () => {
      const userIds = Array.from({ length: 250 }, (_, i) => `user-${i}`);

      fetchSpy
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ users: { 'user-0': { first_name: 'First' } } }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ users: { 'user-100': { first_name: 'Second' } } }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ users: { 'user-200': { first_name: 'Third' } } }),
        });

      await expect(uiamService.resolveUsers(createUiamRequest(), userIds)).resolves.toEqual({
        users: {
          'user-0': { first_name: 'First' },
          'user-100': { first_name: 'Second' },
          'user-200': { first_name: 'Third' },
        },
      });

      expect(fetchSpy).toHaveBeenCalledTimes(3);
    });

    it('returns partial results when some batches fail', async () => {
      const userIds = Array.from({ length: 250 }, (_, i) => `user-${i}`);

      fetchSpy
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ users: { 'user-0': { first_name: 'First' } } }),
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
          headers: new Headers(),
          json: async () => ({ error: { message: 'Internal Server Error' } }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ users: { 'user-200': { first_name: 'Third' } } }),
        });

      await expect(uiamService.resolveUsers(createUiamRequest(), userIds)).resolves.toEqual({
        users: {
          'user-0': { first_name: 'First' },
          'user-200': { first_name: 'Third' },
        },
      });

      expect(fetchSpy).toHaveBeenCalledTimes(3);
    });

    it('throws error if resolution fails', async () => {
      fetchSpy.mockResolvedValue({
        ok: false,
        status: 500,
        headers: new Headers(),
        json: async () => ({ error: { message: 'Internal Server Error' } }),
      });

      await expect(uiamService.resolveUsers(createUiamRequest(), ['user-1'])).rejects.toThrow(
        'Internal Server Error'
      );
    });
  });
});
