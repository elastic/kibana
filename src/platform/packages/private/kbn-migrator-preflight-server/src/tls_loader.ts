/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFileSync } from 'fs';
import type { ConnectionOptions as TlsConnectionOptions } from 'tls';
import { isPlainRecord } from './config_path';

export type TlsLoadResult =
  | { readonly ok: true; readonly tls: TlsConnectionOptions }
  | { readonly ok: false; readonly reason: string; readonly detail: string };

type VerificationMode = 'none' | 'certificate' | 'full';

interface ParsedSslPaths {
  readonly verificationMode: VerificationMode;
  readonly certificate?: string;
  readonly key?: string;
  readonly keyPassphrase?: string;
  readonly certificateAuthorities?: readonly string[];
  readonly keystorePath?: string;
  readonly keystorePassword?: string;
  readonly truststorePath?: string;
  readonly truststorePassword?: string;
}

const isVerificationMode = (value: unknown): value is VerificationMode =>
  value === 'none' || value === 'certificate' || value === 'full';

const readOptionalString = (value: unknown, fieldName: string): string | undefined => {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new Error(`Invalid elasticsearch.ssl.${fieldName}: expected string`);
  }
  return value;
};

const readOptionalStorePassword = (value: unknown, fieldName: string): string | undefined => {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    return String(value);
  }
  throw new Error(`Invalid elasticsearch.ssl.${fieldName}: expected string`);
};

const readCertificateAuthorityPaths = (value: unknown): readonly string[] | undefined => {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string')) {
    return value;
  }
  throw new Error('Invalid elasticsearch.ssl.certificateAuthorities');
};

const parseSslPaths = (rawSsl: Record<string, unknown>): ParsedSslPaths => {
  const verificationMode = rawSsl.verificationMode ?? 'full';
  if (!isVerificationMode(verificationMode)) {
    throw new Error(`Unknown ssl verificationMode: ${String(verificationMode)}`);
  }

  const rawKeystore = rawSsl.keystore;
  if (rawKeystore !== undefined && !isPlainRecord(rawKeystore)) {
    throw new Error('Invalid elasticsearch.ssl.keystore');
  }

  const rawTruststore = rawSsl.truststore;
  if (rawTruststore !== undefined && !isPlainRecord(rawTruststore)) {
    throw new Error('Invalid elasticsearch.ssl.truststore');
  }

  const keystorePath = rawKeystore
    ? readOptionalString(rawKeystore.path, 'keystore.path')
    : undefined;
  const key = readOptionalString(rawSsl.key, 'key');
  const certificate = readOptionalString(rawSsl.certificate, 'certificate');

  if (key && keystorePath) {
    throw new Error('cannot use [key] when [keystore.path] is specified');
  }
  if (certificate && keystorePath) {
    throw new Error('cannot use [certificate] when [keystore.path] is specified');
  }

  return {
    verificationMode,
    certificate,
    key,
    keyPassphrase: readOptionalString(rawSsl.keyPassphrase, 'keyPassphrase'),
    certificateAuthorities: readCertificateAuthorityPaths(rawSsl.certificateAuthorities),
    keystorePath,
    keystorePassword: rawKeystore
      ? readOptionalStorePassword(rawKeystore.password, 'keystore.password')
      : undefined,
    truststorePath: rawTruststore
      ? readOptionalString(rawTruststore.path, 'truststore.path')
      : undefined,
    truststorePassword: rawTruststore
      ? readOptionalStorePassword(rawTruststore.password, 'truststore.password')
      : undefined,
  };
};

const buildVerificationOptions = (mode: VerificationMode): TlsConnectionOptions => {
  switch (mode) {
    case 'none':
      return { rejectUnauthorized: false };
    case 'certificate':
      return { rejectUnauthorized: true, checkServerIdentity: () => undefined };
    case 'full':
      return { rejectUnauthorized: true };
  }
};

const loadKeyCertAndCas = async (parsed: ParsedSslPaths) => {
  const needsPkcs12 = Boolean(parsed.keystorePath || parsed.truststorePath);
  const cryptoMod = needsPkcs12 ? await import('@kbn/crypto') : undefined;

  const pkcs12Keystore =
    parsed.keystorePath && cryptoMod
      ? cryptoMod.readPkcs12Keystore(parsed.keystorePath, parsed.keystorePassword)
      : undefined;

  if (pkcs12Keystore && !pkcs12Keystore.key) {
    throw new Error('Did not find key in Elasticsearch keystore.');
  }
  if (pkcs12Keystore && !pkcs12Keystore.cert) {
    throw new Error('Did not find certificate in Elasticsearch keystore.');
  }

  const key = pkcs12Keystore
    ? pkcs12Keystore.key
    : parsed.key
    ? readFileSync(parsed.key, 'utf8')
    : undefined;
  const cert = pkcs12Keystore
    ? pkcs12Keystore.cert
    : parsed.certificate
    ? readFileSync(parsed.certificate, 'utf8')
    : undefined;
  const passphrase = pkcs12Keystore ? undefined : parsed.key ? parsed.keyPassphrase : undefined;

  const truststoreCa =
    parsed.truststorePath && cryptoMod
      ? cryptoMod.readPkcs12Truststore(parsed.truststorePath, parsed.truststorePassword) ?? []
      : [];
  const pemCa = (parsed.certificateAuthorities ?? []).map((caPath) => readFileSync(caPath, 'utf8'));
  const ca = [...(pkcs12Keystore?.ca ?? []), ...truststoreCa, ...pemCa];

  return { key, cert, passphrase, ca };
};

/** Loads PEM and lazy-required PKCS#12 TLS options matching Kibana's Elasticsearch client semantics. */
export const loadTlsOptions = async (rawSsl: unknown): Promise<TlsLoadResult> => {
  if (rawSsl === undefined) {
    return { ok: true, tls: { rejectUnauthorized: true } };
  }
  if (!isPlainRecord(rawSsl)) {
    return {
      ok: false,
      reason: 'invalid_ssl_config',
      detail: 'elasticsearch.ssl must be an object',
    };
  }

  try {
    const parsed = parseSslPaths(rawSsl);
    const { key, cert, passphrase, ca } = await loadKeyCertAndCas(parsed);
    const tls: TlsConnectionOptions = {
      ...buildVerificationOptions(parsed.verificationMode),
      ...(ca.length > 0 ? { ca } : {}),
      ...(cert && key ? { cert, key, ...(passphrase !== undefined ? { passphrase } : {}) } : {}),
    };
    return { ok: true, tls };
  } catch (error) {
    return {
      ok: false,
      reason: 'tls_load_error',
      detail: error instanceof Error ? error.message : String(error),
    };
  }
};
