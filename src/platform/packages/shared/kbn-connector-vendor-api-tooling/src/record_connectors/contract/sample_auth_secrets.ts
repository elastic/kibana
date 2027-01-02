/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { generateKeyPairSync } from 'crypto';
import { z } from '@kbn/zod/v4';

let privateKey: string | undefined;

// A key auth types can sign with, generated once, as the emulator accepts any signature.
const samplePrivateKey = (): string => {
  privateKey ??= generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  }).privateKey;
  return privateKey;
};

const sampleServiceAccountJson = (): string =>
  JSON.stringify({
    type: 'service_account',
    project_id: 'contract-emulator',
    private_key_id: 'contract-emulator',
    private_key: samplePrivateKey(),
    client_email: 'contract-emulator@contract-emulator.iam.gserviceaccount.com',
    client_id: 'contract-emulator',
    auth_uri: 'https://accounts.google.com/o/oauth2/auth',
    token_uri: 'https://oauth2.googleapis.com/token',
  });

// Secrets whose schema takes any string, but that auth types decode.
const DECODED_PLACEHOLDERS: Readonly<Record<string, () => string>> = {
  serviceAccountJson: sampleServiceAccountJson,
  accountKey: () => Buffer.from('contract-emulator-accountKey').toString('base64'),
  roleArn: () => 'arn:aws:iam::123456789012:role/contract-emulator',
};

// Optional fields that change the requests when they are set.
const UNSAMPLED_FIELDS: ReadonlySet<string> = new Set(['scope', 'caCert', 'verificationMode']);

const placeholdersFor = (key: string): readonly string[] => [
  ...(key in DECODED_PLACEHOLDERS ? [DECODED_PLACEHOLDERS[key]()] : []),
  `contract-emulator-${key}`,
  'https://contract-emulator.invalid/',
  // For schemas that fix the path of a URL, such as ThreatQ's `/api/token`.
  'https://contract-emulator.invalid/api/token',
  // For schemas that fix the host and path of a URL, such as PingOne's token URL.
  'https://auth.pingone.com/00000000-0000-4000-8000-000000000000/as/token',
  // OneLogin's token URL, on the account's own subdomain.
  'https://contract-emulator.onelogin.com/auth/oauth2/v2/token',
  // For schemas that fix the login domain and path of a URL, such as Zscaler's token URL.
  'https://contract-emulator.zslogin.net/oauth2/v1/token',
  'https://login.microsoftonline.com/00000000-0000-4000-8000-000000000000/oauth2/v2.0/token',
  // For a required scope with a fixed form, such as the TSG scope of Palo Alto Strata Cloud Manager.
  'tsg_id:1234567890',
  'contract-emulator@example.com',
  samplePrivateKey(),
];

export const sampleAuthSecrets = (
  schema: z.ZodObject,
  provided: Readonly<Record<string, unknown>>
): Record<string, unknown> => {
  const secrets: Record<string, unknown> = { ...provided };
  for (const [key, field] of Object.entries(schema.shape)) {
    if (key in secrets) {
      continue;
    }
    const fallback = field.safeParse(undefined);
    if (fallback.success && fallback.data !== undefined) {
      secrets[key] = fallback.data;
      continue;
    }
    // A sampled scope would be scope checked, though nobody configured it; left out, the auth
    // type requests its own default, as it would in Kibana. Sampled TLS settings would clear the
    // request interceptors of the client, and with them the one that sends forms as multipart.
    if (UNSAMPLED_FIELDS.has(key) && fallback.success) {
      continue;
    }
    const options = field instanceof z.ZodEnum ? field.options : [];
    const placeholder = [...options, ...placeholdersFor(key)].find(
      (value) => field.safeParse(value).success
    );
    if (placeholder !== undefined) {
      secrets[key] = placeholder;
    }
  }
  return schema.parse(secrets);
};
