/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export interface LdapTarget {
  url: string;
  hostname: string;
  port: number;
  /** ldaps:// connects with TLS; ldap:// must be upgraded with StartTLS before anything else is sent. */
  startTls: boolean;
}

const DEFAULT_PORTS: Record<string, number> = { 'ldaps:': 636, 'ldap:': 389 };

/**
 * Parses a list of LDAP server URLs separated by commas, spaces or new lines.
 * Only ldaps:// and ldap:// (which is then always upgraded with StartTLS) are accepted; a URL may
 * carry a host and a port only, no user, path or query.
 */
export const parseLdapUrls = (value: unknown): LdapTarget[] => {
  if (typeof value !== 'string') return [];
  return value
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((raw) => {
      let parsed: URL;
      try {
        parsed = new URL(raw);
      } catch {
        throw new Error(`"${raw}" is not a valid LDAP URL`);
      }
      const defaultPort = DEFAULT_PORTS[parsed.protocol];
      if (defaultPort === undefined) {
        throw new Error(`"${raw}" must start with ldaps:// or ldap://`);
      }
      if (
        !parsed.hostname ||
        parsed.username ||
        parsed.password ||
        (parsed.pathname && parsed.pathname !== '/') ||
        parsed.search ||
        parsed.hash
      ) {
        throw new Error(`"${raw}" must contain only a host and an optional port`);
      }
      const port = parsed.port ? Number(parsed.port) : defaultPort;
      const hostname = parsed.hostname;
      return {
        url: `${parsed.protocol}//${hostname}:${port}`,
        hostname: hostname.startsWith('[') ? hostname.slice(1, -1) : hostname,
        port,
        startTls: parsed.protocol === 'ldap:',
      };
    });
};

const PEM_BLOCK = /-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/g;

/**
 * Returns the certificates of a PEM text, each rebuilt with 64-character lines. A PEM pasted into a
 * one-line text field loses its line breaks; the base64 body is still intact.
 */
export const parsePemCertificates = (value: unknown): string[] => {
  if (typeof value !== 'string' || !value.trim()) return [];
  const certificates = [...value.matchAll(PEM_BLOCK)].map(([, body]) => {
    const base64 = body.replace(/\s+/g, '');
    const lines = base64.match(/.{1,64}/g) ?? [];
    return ['-----BEGIN CERTIFICATE-----', ...lines, '-----END CERTIFICATE-----', ''].join('\n');
  });
  if (certificates.length === 0) {
    throw new Error('The CA certificate must contain at least one PEM certificate');
  }
  return certificates;
};

/** Escapes a value inserted into an LDAP search filter (RFC 4515 section 3). */
export const escapeFilterValue = (value: string): string =>
  value.replace(/[\\*()\0]/g, (char) => `\\${char.charCodeAt(0).toString(16).padStart(2, '0')}`);

/** Escapes every byte of a binary value for an LDAP search filter, for example an objectSid. */
export const escapeFilterBytes = (value: Buffer): string =>
  [...value].map((byte) => `\\${byte.toString(16).padStart(2, '0')}`).join('');

// Socket errors that mean the server could not be reached (wrong host, port, routing or firewall).
export const NETWORK_ERROR_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ECONNRESET',
  'EPIPE',
]);

// Node TLS error codes for a certificate that is not trusted or does not match the host.
const TLS_ERROR_CODES = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'CERT_REVOKED',
  'CERT_UNTRUSTED',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

export const errorCode = (err: unknown): string | number | undefined =>
  (err as { code?: string | number } | null)?.code;

export const isTlsErrorCode = (code: unknown): boolean =>
  typeof code === 'string' &&
  (TLS_ERROR_CODES.has(code) || code.startsWith('ERR_TLS_') || code.startsWith('ERR_SSL_'));

/**
 * The message of an error without control characters (tab and line breaks are kept): an Active
 * Directory diagnostic message ends with a NUL byte.
 */
export const errorMessage = (err: unknown): string =>
  [...String((err as Error | null)?.message)]
    .filter((char) => {
      const code = char.charCodeAt(0);
      return code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127);
    })
    .join('');

/** The LDAP result code of an error returned by the server (ldapts ResultCodeError), if any. */
export const ldapResultCode = (err: unknown): number | undefined => {
  const code = errorCode(err);
  return typeof code === 'number' ? code : undefined;
};
