/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { BuildContext } from '../client_type_spec';
import { ldapClientType, PROXY_NOT_SUPPORTED_MESSAGE } from './ldap_client_type';
import { CONNECTION_LOST_CODE } from './ldap_client';
import {
  escapeFilterBytes,
  escapeFilterValue,
  parseLdapUrls,
  parsePemCertificates,
} from './ldap_utils';

interface FakeLdapts {
  url: string;
  options: Record<string, unknown>;
  startTLS: jest.Mock;
  bind: jest.Mock;
  unbind: jest.Mock;
  isConnected: boolean;
  isBound: boolean;
}

const mockClients: FakeLdapts[] = [];
// Per URL: what bind (or startTLS) does.
const mockBehaviour: Record<string, { bind?: unknown; startTLS?: unknown }> = {};

jest.mock('ldapts', () => ({
  Client: class {
    public startTLS: jest.Mock;
    public bind: jest.Mock;
    public unbind = jest.fn().mockResolvedValue(undefined);
    public isConnected = true;
    public isBound = true;
    public url: string;
    constructor(public options: { url: string }) {
      this.url = options.url;
      const behaviour = mockBehaviour[options.url] ?? {};
      this.startTLS = jest.fn(() =>
        behaviour.startTLS ? Promise.reject(behaviour.startTLS) : Promise.resolve()
      );
      this.bind = jest.fn(() =>
        behaviour.bind ? Promise.reject(behaviour.bind) : Promise.resolve()
      );
      mockClients.push(this as unknown as FakeLdapts);
    }
  },
}));

const withCode = (message: string, code: string | number) =>
  Object.assign(new Error(message), { code });

const BIND_DN = 'CN=svc-elastic,OU=Service,DC=example,DC=com';

const makeCredential = (username: string, password: string): BuildContext['credential'] => ({
  getAuthHeaders: jest.fn().mockResolvedValue({
    Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`,
  }),
});

const makeNetworkSettings = (
  overrides: Partial<BuildContext['networkSettings']> = {}
): BuildContext['networkSettings'] => ({
  ensureHostnameAllowed: jest.fn(),
  ensureUriAllowed: jest.fn(),
  getSslSettings: jest.fn().mockReturnValue({}),
  getProxySettings: jest.fn().mockReturnValue(undefined),
  getCustomHostSettings: jest.fn().mockReturnValue(undefined),
  getResponseSettings: jest.fn().mockReturnValue({ timeout: 60000, maxContentLength: 10485760 }),
  ...overrides,
});

const makeCtx = (
  config: Record<string, unknown> = {},
  overrides: Partial<BuildContext> = {}
): BuildContext => ({
  logger: { info: jest.fn(), debug: jest.fn(), error: jest.fn(), warn: jest.fn() } as never,
  config: { domainControllerUrls: 'ldaps://dc1.example.com, ldaps://dc2.example.com', ...config },
  networkSettings: makeNetworkSettings(),
  credential: makeCredential(BIND_DN, 'Secret-Pa55'),
  platform: {
    resolveSrvHosts: jest.fn(),
    buildTlsOptions: jest
      .fn()
      .mockReturnValue({ rejectUnauthorized: false, checkServerIdentity: () => undefined }),
  },
  ...overrides,
});

const CERT_BODY = 'A'.repeat(100);
const ONE_LINE_PEM = `-----BEGIN CERTIFICATE----- ${CERT_BODY} -----END CERTIFICATE-----`;

describe('ldapClientType', () => {
  beforeEach(() => {
    mockClients.length = 0;
    Object.keys(mockBehaviour).forEach((url) => delete mockBehaviour[url]);
  });

  describe('build', () => {
    it('binds on the first server with the basic auth credential', async () => {
      const client = await ldapClientType.build(makeCtx());

      expect(client.url).toBe('ldaps://dc1.example.com:636');
      expect(mockClients).toHaveLength(1);
      expect(mockClients[0].bind).toHaveBeenCalledWith(BIND_DN, 'Secret-Pa55');
      expect(mockClients[0].options).toMatchObject({
        url: 'ldaps://dc1.example.com:636',
        timeout: 60000,
        connectTimeout: 60000,
      });
      expect(client.maxResponseBytes).toBe(10485760);
    });

    it('keeps every colon after the first in the password (the bind name cannot hold one)', async () => {
      await ldapClientType.build(
        makeCtx({}, { credential: makeCredential('svc-elastic@example.com', 'Pa:55:word') })
      );

      expect(mockClients[0].bind).toHaveBeenCalledWith('svc-elastic@example.com', 'Pa:55:word');
    });

    it('checks every host against the allowed hosts and does not connect when one is refused', async () => {
      const networkSettings = makeNetworkSettings();
      await ldapClientType.build(
        makeCtx({ globalCatalogUrls: 'ldaps://gc1.example.com:3269' }, { networkSettings })
      );

      expect((networkSettings.ensureHostnameAllowed as jest.Mock).mock.calls).toEqual([
        ['dc1.example.com'],
        ['dc2.example.com'],
        ['gc1.example.com'],
      ]);

      mockClients.length = 0;
      const refusing = makeNetworkSettings({
        ensureHostnameAllowed: jest.fn().mockImplementation((host: string) => {
          if (host === 'dc2.example.com') throw new Error('Host dc2.example.com not allowed');
        }),
      });

      await expect(
        ldapClientType.build(makeCtx({}, { networkSettings: refusing }))
      ).rejects.toThrow('Host dc2.example.com not allowed');
      expect(mockClients).toHaveLength(0);
    });

    it('refuses to connect when xpack.actions.proxyUrl applies', async () => {
      const networkSettings = makeNetworkSettings({
        getProxySettings: jest.fn().mockReturnValue({ proxyUrl: 'http://proxy:8080' }),
      });

      await expect(ldapClientType.build(makeCtx({}, { networkSettings }))).rejects.toThrow(
        PROXY_NOT_SUPPORTED_MESSAGE
      );
      expect(mockClients).toHaveLength(0);
    });

    it('refuses an empty password, which would be an unauthenticated bind', async () => {
      await expect(
        ldapClientType.build(makeCtx({}, { credential: makeCredential(BIND_DN, '') }))
      ).rejects.toThrow('The bind DN or user principal name and the password are both required');
      expect(mockClients).toHaveLength(0);
    });

    it('rejects a URL with another scheme', async () => {
      await expect(
        ldapClientType.build(makeCtx({ domainControllerUrls: 'https://dc1.example.com' }))
      ).rejects.toThrow(
        'Server URLs: "https://dc1.example.com" must start with ldaps:// or ldap://'
      );
    });

    it('forces certificate verification and keeps host name verification', async () => {
      await ldapClientType.build(makeCtx());

      const tls = mockClients[0].options.tlsOptions as Record<string, unknown>;
      expect(tls.rejectUnauthorized).toBe(true);
      expect(tls.checkServerIdentity).toBeUndefined();
      expect(tls.servername).toBe('dc1.example.com');
    });

    it('trusts the custom CA, rebuilt from a one-line paste, next to the xpack.actions.ssl CA', async () => {
      const ctx = makeCtx({ caCertificate: ONE_LINE_PEM });
      (ctx.platform.buildTlsOptions as jest.Mock).mockReturnValue({ ca: 'PLATFORM-CA' });

      await ldapClientType.build(ctx);

      expect((mockClients[0].options.tlsOptions as { ca: string[] }).ca).toEqual([
        'PLATFORM-CA',
        `-----BEGIN CERTIFICATE-----\n${'A'.repeat(64)}\n${'A'.repeat(36)}\n-----END CERTIFICATE-----\n`,
      ]);
    });

    it.each([
      ['dc1.example.com', 'dc1.example.com'],
      ['10.0.0.5', undefined],
    ])('upgrades ldap://%s with StartTLS before binding', async (host, servername) => {
      await ldapClientType.build(makeCtx({ domainControllerUrls: `ldap://${host}` }));

      const [client] = mockClients;
      expect(client.options.url).toBe(`ldap://${host}:389`);
      expect(client.options.tlsOptions).toBeUndefined();
      // The upgraded socket has no host of its own: Node checks the certificate against this one.
      const options = client.startTLS.mock.calls[0][0];
      expect(options).toMatchObject({ rejectUnauthorized: true, host });
      expect(options.servername).toBe(servername);
      expect(options.checkServerIdentity).toBeUndefined();
      expect(client.startTLS.mock.invocationCallOrder[0]).toBeLessThan(
        client.bind.mock.invocationCallOrder[0]
      );
    });

    it('fails over to the next server when the first is unreachable', async () => {
      mockBehaviour['ldaps://dc1.example.com:636'] = { bind: withCode('refused', 'ECONNREFUSED') };

      const client = await ldapClientType.build(makeCtx());

      expect(client.url).toBe('ldaps://dc2.example.com:636');
      expect(mockClients[0].unbind).toHaveBeenCalled();
    });

    it('does not fail over when the bind is rejected (result 49) and removes the NUL byte of the diagnostic', async () => {
      mockBehaviour['ldaps://dc1.example.com:636'] = {
        bind: withCode('Invalid credentials\n\u0000', 49),
      };

      const error = await ldapClientType.build(makeCtx()).catch((err) => err);

      expect(error.message).toBe(
        'Binding to ldaps://dc1.example.com:636 failed (result 49): Invalid credentials\n'
      );
      expect(error.code).toBe(49);
      expect(mockClients).toHaveLength(1);
      expect(error.message).not.toContain('Secret-Pa55');
    });

    it('reports a TLS failure when no server presents a trusted certificate', async () => {
      const tlsError = withCode('self signed', 'SELF_SIGNED_CERT_IN_CHAIN');
      mockBehaviour['ldaps://dc1.example.com:636'] = { bind: tlsError };
      mockBehaviour['ldaps://dc2.example.com:636'] = { bind: withCode('refused', 'ECONNREFUSED') };

      const error = await ldapClientType.build(makeCtx()).catch((err) => err);

      expect(error.code).toBe('LDAP_TLS_FAILED');
      expect(error.message).toBe(
        'TLS or certificate trust failed for every LDAP server: ldaps://dc1.example.com:636 (tls: SELF_SIGNED_CERT_IN_CHAIN); ldaps://dc2.example.com:636 (network: ECONNREFUSED)'
      );
    });

    it('reports unreachable when every server fails on the network', async () => {
      mockBehaviour['ldaps://dc1.example.com:636'] = { bind: withCode('x', 'ENOTFOUND') };
      mockBehaviour['ldaps://dc2.example.com:636'] = { bind: withCode('y', 'ETIMEDOUT') };

      const error = await ldapClientType.build(makeCtx()).catch((err) => err);

      expect(error.code).toBe('LDAP_UNREACHABLE');
      expect(error.message).toBe(
        'Could not reach any LDAP server: ldaps://dc1.example.com:636 (network: ENOTFOUND); ldaps://dc2.example.com:636 (network: ETIMEDOUT)'
      );
    });

    it('treats a StartTLS refusal by the server as a TLS failure', async () => {
      mockBehaviour['ldap://dc1.example.com:389'] = { startTLS: withCode('unavailable', 52) };

      const error = await ldapClientType
        .build(makeCtx({ domainControllerUrls: 'ldap://dc1.example.com' }))
        .catch((err) => err);

      expect(error.code).toBe('LDAP_TLS_FAILED');
      expect(mockClients[0].bind).not.toHaveBeenCalled();
    });
  });

  describe('terminate', () => {
    it('unbinds the pooled connection', async () => {
      const client = await ldapClientType.build(makeCtx());
      await ldapClientType.terminate?.(client);
      expect(mockClients[0].unbind).toHaveBeenCalled();
      expect(client.url).toBeUndefined();
    });
  });

  it.each([
    ['invalid credentials (49)', withCode('x', 49), true],
    ['insufficient access (50)', withCode('x', 50), true],
    ['unreachable', withCode('x', 'LDAP_UNREACHABLE'), true],
    ['TLS failed', withCode('x', 'LDAP_TLS_FAILED'), true],
    ['configuration', withCode('x', 'LDAP_CONFIGURATION'), true],
    ['proxy refusal', new Error(PROXY_NOT_SUPPORTED_MESSAGE), true],
    ['busy (51)', withCode('x', 51), false],
    ['a plain error', new Error('boom'), false],
    ['a non-error', 'boom', false],
  ])('isUserError for %s is %s', (_name, err, expected) => {
    expect(ldapClientType.isUserError?.(err)).toBe(expected);
  });

  it.each([
    ['a lost connection', withCode('x', CONNECTION_LOST_CODE), true],
    ['a socket error', withCode('x', 'ECONNRESET'), true],
    ['an LDAP result', withCode('x', 50), false],
  ])('shouldInvalidateOnError for %s is %s', (_name, err, expected) => {
    expect(ldapClientType.shouldInvalidateOnError?.(err)).toBe(expected);
  });
});

describe('ldap utils', () => {
  it('parses URLs separated by commas and spaces with default ports', () => {
    expect(
      parseLdapUrls('ldaps://a.example.com, ldap://b.example.com:3268 ldaps://[::1]:1636')
    ).toEqual([
      { url: 'ldaps://a.example.com:636', hostname: 'a.example.com', port: 636, startTls: false },
      { url: 'ldap://b.example.com:3268', hostname: 'b.example.com', port: 3268, startTls: true },
      { url: 'ldaps://[::1]:1636', hostname: '::1', port: 1636, startTls: false },
    ]);
  });

  it.each([
    ['a user', 'ldaps://user@dc.example.com'],
    ['a path', 'ldaps://dc.example.com/DC=example'],
    ['a query', 'ldaps://dc.example.com?x'],
  ])('rejects a URL with %s', (_name, url) => {
    expect(() => parseLdapUrls(url)).toThrow(
      `"${url}" must contain only a host and an optional port`
    );
  });

  it('rejects a PEM text without a certificate', () => {
    expect(() => parsePemCertificates('not a pem')).toThrow(
      'The CA certificate must contain at least one PEM certificate'
    );
  });

  it('escapes filter values (RFC 4515)', () => {
    expect(escapeFilterValue('CN=a*(b)\\c\0')).toBe('CN=a\\2a\\28b\\29\\5cc\\00');
    expect(escapeFilterBytes(Buffer.from([0x01, 0xab]))).toBe('\\01\\ab');
  });
});
