/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPrivateKey, X509Certificate } from 'crypto';
import { readFileSync } from 'fs';
import type { Logger } from '@kbn/core/server';
import type { SandboxSslConfig } from './config';

export interface SandboxTlsCredentials {
  readonly rootCertPem?: Buffer;
  readonly clientCertPem?: Buffer;
  readonly clientKeyPem?: Buffer;
}

const readPemFile = (setting: keyof SandboxSslConfig, path: string): Buffer => {
  try {
    return readFileSync(path);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Unable to read xpack.sandbox.ssl.${setting} from "${path}": ${reason}`);
  }
};

/**
 * Reads the PEM files referenced by `xpack.sandbox.ssl`. Configured paths must be readable; without
 * `certificate` and `key`, no client certificate is used.
 */
export const readTlsCredentials = ({
  certificate_authorities: certificateAuthorities,
  certificate,
  key,
}: SandboxSslConfig): SandboxTlsCredentials => {
  const rootCertPem = certificateAuthorities
    ? readPemFile('certificate_authorities', certificateAuthorities)
    : undefined;

  if (!certificate || !key) {
    return { rootCertPem };
  }

  return {
    rootCertPem,
    clientCertPem: readPemFile('certificate', certificate),
    clientKeyPem: readPemFile('key', key),
  };
};

const EDDSA_KEY_TYPES = new Set(['ed25519', 'ed448']);

const detectEdDsaCert = (pem: Buffer): string | undefined => {
  const blocks =
    pem.toString('utf8').match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) ??
    [];
  for (const block of blocks) {
    try {
      const keyType = new X509Certificate(block).publicKey.asymmetricKeyType;
      if (keyType && EDDSA_KEY_TYPES.has(keyType)) {
        return keyType;
      }
    } catch {
      // Ignore malformed PEM; gRPC/OpenSSL will surface parse errors.
    }
  }
  return undefined;
};

const detectEdDsaKey = (pem: Buffer): string | undefined => {
  try {
    const keyType = createPrivateKey(pem).asymmetricKeyType;
    return keyType && EDDSA_KEY_TYPES.has(keyType) ? keyType : undefined;
  } catch {
    return undefined;
  }
};

export const warnIfEdDsaCredentials = (
  { rootCertPem, clientCertPem, clientKeyPem }: SandboxTlsCredentials,
  logger: Logger
): void => {
  const clientKeyType =
    (clientCertPem && detectEdDsaCert(clientCertPem)) ??
    (clientKeyPem && detectEdDsaKey(clientKeyPem));
  if (clientKeyType) {
    logger.warn(
      `xpack.sandbox.ssl client credentials use ${clientKeyType}; use ECDSA P-384 (secp384r1) instead`
    );
  }

  const caKeyType = rootCertPem && detectEdDsaCert(rootCertPem);
  if (caKeyType) {
    logger.warn(
      `xpack.sandbox.ssl.certificate_authorities contains a ${caKeyType} CA certificate; use ECDSA P-384 (secp384r1) instead`
    );
  }
};
