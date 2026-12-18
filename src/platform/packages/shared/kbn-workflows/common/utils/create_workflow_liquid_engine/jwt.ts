/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { toValue } from 'liquidjs';
import forge from 'node-forge/lib/forge';
import type { SafeLiquidEngine } from '@kbn/liquid-engine';
// The hash modules register themselves on `forge`; importing them alone keeps the rest of forge out of browser bundles.
import 'node-forge/lib/hmac';
import 'node-forge/lib/sha256';

const HEADER = '{"alg":"HS256","typ":"JWT"}';
// JWTs travel in HTTP headers; the cap also bounds synchronous work that the memory limit undercounts.
const MAX_JWT_LENGTH = 16 * 1024;

// forge's UTF-8 encoder throws on lone surrogates; toWellFormed replaces them like Node does.
const utf8Bytes = (text: string): string => forge.util.encodeUtf8(text.toWellFormed());

/** Returns the raw HMAC-SHA256 bytes as a binary string. */
const hmacSha256 = (secret: string, data: string): string => {
  const mac = forge.hmac.create();
  mac.start('sha256', utf8Bytes(secret));
  mac.update(utf8Bytes(data));
  return mac.digest().bytes();
};

const encodeBase64Url = (bytes: string): string =>
  forge.util.encode64(bytes).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/g, '');

const decodeBase64Url = (value: string): string => {
  if (!/^[A-Za-z0-9_-]*$/.test(value) || value.length % 4 === 1) {
    throw new Error('Invalid JWT');
  }
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  return forge.util.decode64(value.replaceAll('-', '+').replaceAll('_', '/') + padding);
};

const parseJsonPart = (part: string): unknown => {
  try {
    return JSON.parse(forge.util.decodeUtf8(decodeBase64Url(part)));
  } catch {
    throw new Error('Invalid JWT');
  }
};

const sameBytes = (left: string, right: string): boolean => {
  const length = Math.max(left.length, right.length);
  let difference = left.length === right.length ? 0 : 1;
  for (let index = 0; index < length; index++) {
    difference += left.charCodeAt(index) === right.charCodeAt(index) ? 0 : 1;
  }
  return difference === 0;
};

const isClaimsObject = (payload: unknown): payload is object =>
  typeof payload === 'object' && payload !== null && !Array.isArray(payload);

const assertTimeClaims = (payload: unknown): void => {
  if (!isClaimsObject(payload)) {
    throw new Error('Invalid JWT');
  }
  const { exp, nbf } = payload as { exp?: unknown; nbf?: unknown };
  if (
    (exp !== undefined && typeof exp !== 'number') ||
    (nbf !== undefined && typeof nbf !== 'number')
  ) {
    throw new Error('Invalid JWT');
  }
  const now = Date.now() / 1000;
  if (exp !== undefined && now >= exp) {
    throw new Error('JWT has expired');
  }
  if (nbf !== undefined && now < nbf) {
    throw new Error('JWT is not active yet');
  }
};

const signJwt = (payloadJson: string, secret: string): string => {
  const unsigned = `${encodeBase64Url(HEADER)}.${encodeBase64Url(forge.util.encodeUtf8(payloadJson))}`;
  return `${unsigned}.${encodeBase64Url(hmacSha256(secret, unsigned))}`;
};

const verifyJwt = (token: string, secret: string): unknown => {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => part.length === 0)) {
    throw new Error('Invalid JWT');
  }
  const [header, body, signature] = parts;
  const { alg, crit } = (parseJsonPart(header) ?? {}) as { alg?: unknown; crit?: unknown };
  if (alg !== 'HS256') {
    throw new Error('JWT algorithm must be HS256');
  }
  if (crit !== undefined) {
    throw new Error('JWT crit header is not supported');
  }
  if (!sameBytes(encodeBase64Url(hmacSha256(secret, `${header}.${body}`)), signature)) {
    throw new Error('Invalid JWT signature');
  }
  const payload = parseJsonPart(body);
  assertTimeClaims(payload);
  return payload;
};

/** Approximates the serialized size of one JSON entry, including its key and punctuation. */
const jsonEntrySize = (key: string, item: unknown): number => {
  if (typeof item === 'string') {
    return key.length + item.length + 5;
  }
  if (typeof item === 'object' && item !== null) {
    return key.length + 5;
  }
  return key.length + String(item).length + 3;
};

const requireSecret = (secret: unknown): string => {
  const resolved: unknown = toValue(secret);
  if (typeof resolved !== 'string' || resolved.length === 0) {
    throw new Error('JWT secret is required');
  }
  return resolved;
};

/** Registers HS256 jwt_sign and jwt_verify. Failures name the problem and never include the secret. */
export const registerJwtFilters = (engine: SafeLiquidEngine): void => {
  engine.registerFilter('jwt_sign', function (value: unknown, secret: unknown): string {
    const payload: unknown = toValue(value);
    if (!isClaimsObject(payload)) {
      throw new Error('JWT payload must be an object');
    }
    const secretText = requireSecret(secret);
    const { memoryLimit } = this.context;
    memoryLimit.use(secretText.length);
    // Charge while serializing so a payload with shared references fails before it is fully expanded.
    let payloadSize = 0;
    const payloadJson: string | undefined = JSON.stringify(payload, (key, item: unknown) => {
      const entrySize = jsonEntrySize(key, item);
      payloadSize += entrySize;
      if (payloadSize > MAX_JWT_LENGTH) {
        throw new Error('JWT payload is too large');
      }
      memoryLimit.use(entrySize);
      return item;
    });
    // toJSON can turn an object into a string, an array or nothing.
    if (payloadJson === undefined || !payloadJson.startsWith('{')) {
      throw new Error('JWT payload must be an object');
    }
    const token = signJwt(payloadJson, secretText);
    if (token.length > MAX_JWT_LENGTH) {
      throw new Error('JWT payload is too large');
    }
    return token;
  });

  engine.registerFilter('jwt_verify', function (value: unknown, secret: unknown): unknown {
    const token: unknown = toValue(value);
    if (typeof token !== 'string' || token.length === 0) {
      throw new Error('JWT is required');
    }
    if (token.length > MAX_JWT_LENGTH) {
      throw new Error('JWT is too large');
    }
    const secretText = requireSecret(secret);
    this.context.memoryLimit.use(token.length + secretText.length);
    return verifyJwt(token, secretText);
  });
};
