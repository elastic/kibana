/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ClientOptions } from 'ldapts';
import type { BuildContext, ClientTypeSpec } from '../client_type_spec';
import { ensureNoProxyRequired } from '../ensure_no_proxy_required';
import { parseBasicAuthHeader } from '../parse_basic_auth_header';
import {
  CONFIGURATION_ERROR_CODE,
  CONNECTION_LOST_CODE,
  LdapClient,
  type OpenLdapConnection,
} from './ldap_client';
import {
  errorCode,
  errorMessage,
  isTlsErrorCode,
  ldapResultCode,
  NETWORK_ERROR_CODES,
  parseLdapUrls,
  parsePemCertificates,
  type LdapTarget,
} from './ldap_utils';

export const UNREACHABLE_CODE = 'LDAP_UNREACHABLE';
export const TLS_FAILED_CODE = 'LDAP_TLS_FAILED';

export const PROXY_NOT_SUPPORTED_MESSAGE =
  'LDAP connections cannot be routed through the configured xpack.actions.proxyUrl: ' +
  'the LDAP protocol cannot be tunnelled through an HTTP(S) forward proxy. ' +
  "Add the connector's hosts to xpack.actions.proxyBypassHosts to allow a direct connection.";

// LDAP result codes that mean the user's configuration or credential is wrong.
// 8 strongAuthRequired, 13 confidentialityRequired, 32 noSuchObject, 34 invalidDNSyntax,
// 48 inappropriateAuthentication, 49 invalidCredentials, 50 insufficientAccessRights.
const USER_RESULT_CODES = new Set([8, 13, 32, 34, 48, 49, 50]);

const configError = (message: string): Error =>
  Object.assign(new Error(message), { code: CONFIGURATION_ERROR_CODE });

const readTargets = (value: unknown, field: string): LdapTarget[] => {
  try {
    return parseLdapUrls(value);
  } catch (err) {
    throw configError(`${field}: ${(err as Error).message}`);
  }
};

type TlsOptions = NonNullable<ClientOptions['tlsOptions']>;

const isIpAddress = (hostname: string): boolean =>
  hostname.includes(':') || /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname);

interface Failure {
  url: string;
  kind: 'network' | 'tls';
  code: string;
}

const describeFailures = (failures: Failure[]): string =>
  failures.map(({ url, kind, code }) => `${url} (${kind}: ${code})`).join('; ');

const allFailedError = (failures: Failure[]): Error => {
  if (failures.some(({ kind }) => kind === 'tls')) {
    return Object.assign(
      new Error(
        `TLS or certificate trust failed for every LDAP server: ${describeFailures(failures)}`
      ),
      { code: TLS_FAILED_CODE }
    );
  }
  return Object.assign(
    new Error(`Could not reach any LDAP server: ${describeFailures(failures)}`),
    { code: UNREACHABLE_CODE }
  );
};

const bindError = (url: string, err: unknown): Error => {
  const code = ldapResultCode(err);
  return Object.assign(
    new Error(`Binding to ${url} failed (result ${code}): ${errorMessage(err)}`),
    { code }
  );
};

export const ldapClientType: ClientTypeSpec<LdapClient> = {
  id: 'ldap',

  async build(ctx: BuildContext): Promise<LdapClient> {
    const servers = readTargets(ctx.config?.domainControllerUrls, 'Server URLs');
    const readOnlyServers = readTargets(ctx.config?.globalCatalogUrls, 'Global Catalog URLs');
    if (servers.length === 0) throw configError('At least one LDAP server URL is required');
    let customCas: string[];
    try {
      customCas = parsePemCertificates(ctx.config?.caCertificate);
    } catch (err) {
      throw configError((err as Error).message);
    }

    const targets = [...servers, ...readOnlyServers];
    targets.forEach(({ hostname }) => ctx.networkSettings.ensureHostnameAllowed(hostname));
    ensureNoProxyRequired(ctx, targets, PROXY_NOT_SUPPORTED_MESSAGE);

    const headers = await ctx.credential.getAuthHeaders();
    const credentials = parseBasicAuthHeader(headers.Authorization ?? headers.authorization ?? '');
    const { username = '', password = '' } = credentials ?? {};
    // A simple bind with a name and an empty password is an unauthenticated bind (RFC 4513 5.1.2).
    if (!username || !password) {
      throw configError('The bind DN or user principal name and the password are both required');
    }
    const { timeout, maxContentLength } = ctx.networkSettings.getResponseSettings();

    // Certificate and host name verification are always on: the bind sends the service account
    // password. A custom CA replaces the default trust store, next to any CA from xpack.actions.ssl.
    const tlsOptionsFor = ({ hostname, port }: LdapTarget): TlsOptions => {
      const tls: TlsOptions = { ...ctx.platform.buildTlsOptions([{ hostname, port }], ctx.logger) };
      delete tls.checkServerIdentity;
      tls.rejectUnauthorized = true;
      if (customCas.length > 0) tls.ca = [...(tls.ca ? [tls.ca].flat() : []), ...customCas];
      // SNI takes a host name only, never an IP address.
      if (!isIpAddress(hostname)) tls.servername = hostname;
      // The certificate is checked against host. A StartTLS upgrade opens no connection of its own,
      // so without it an IP address target is checked against localhost.
      tls.host = hostname;
      return tls;
    };

    const { Client } = await import('ldapts');
    const open: OpenLdapConnection = async (list) => {
      const failures: Failure[] = [];
      for (const target of list) {
        const tlsOptions = tlsOptionsFor(target);
        const client = new Client({
          url: target.url,
          timeout,
          connectTimeout: timeout,
          ...(target.startTls ? {} : { tlsOptions }),
        });
        let stage: 'tls' | 'bind' = 'tls';
        try {
          if (target.startTls) await client.startTLS(tlsOptions);
          stage = 'bind';
          await client.bind(username, password);
          ctx.logger.debug(`[ldap] Connected to ${target.url}`);
          return { client, url: target.url };
        } catch (err) {
          await client.unbind().catch(() => {});
          const code = errorCode(err);
          if (stage === 'bind' && typeof code === 'number') {
            // Same directory and credential on every server: no failover.
            throw bindError(target.url, err);
          }
          const tlsFailure = isTlsErrorCode(code) || (stage === 'tls' && typeof code === 'number');
          failures.push({
            url: target.url,
            kind: tlsFailure ? 'tls' : 'network',
            code: code === undefined ? (err as Error).message : String(code),
          });
          ctx.logger.warn(`[ldap] Could not connect to ${target.url}: ${(err as Error).message}`);
        }
      }
      throw allFailedError(failures);
    };

    const client = new LdapClient(open, servers, readOnlyServers, maxContentLength);
    await client.connect();
    return client;
  },

  async terminate(client: LdapClient): Promise<void> {
    await client.close();
  },

  isUserError(err: unknown): boolean {
    if (!(err instanceof Error)) return false;
    if (err.message === PROXY_NOT_SUPPORTED_MESSAGE) return true;
    const code = errorCode(err);
    if (typeof code === 'number') return USER_RESULT_CODES.has(code);
    return (
      code === UNREACHABLE_CODE || code === TLS_FAILED_CODE || code === CONFIGURATION_ERROR_CODE
    );
  },

  shouldInvalidateOnError(err: unknown): boolean {
    const code = errorCode(err);
    return (
      code === CONNECTION_LOST_CODE || (typeof code === 'string' && NETWORK_ERROR_CODES.has(code))
    );
  },
};
