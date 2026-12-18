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
import 'node-forge/lib/md5';
import 'node-forge/lib/sha1';
import 'node-forge/lib/sha512';

// sha256 and hmac_sha256 are built into liquidjs.
const ALGORITHMS = ['md5', 'sha1', 'sha512'] as const;

type DigestAlgorithm = (typeof ALGORITHMS)[number];

const createDigest = (algorithm: DigestAlgorithm) => forge.md[algorithm].create();

const asText = (value: unknown): string => {
  const resolved: unknown = toValue(value);
  if (typeof resolved === 'string') {
    return resolved;
  }
  if (resolved == null) {
    return '';
  }
  if (Array.isArray(resolved)) {
    return resolved.map(asText).join('');
  }
  return String(resolved);
};

const requireKey = (algorithm: DigestAlgorithm, key: unknown): string => {
  const resolved: unknown = toValue(key);
  if (typeof resolved !== 'string' || resolved.length === 0) {
    throw new Error(`hmac_${algorithm} requires a non-empty key`);
  }
  return resolved;
};

// forge's UTF-8 encoder throws on lone surrogates; toWellFormed replaces them like the built-in filters.
const utf8Bytes = (text: string): string => forge.util.encodeUtf8(text.toWellFormed());

const encodeDigest = (digest: forge.util.ByteStringBuffer, encoding: unknown): string => {
  if (encoding == null || encoding === 'hex') {
    return digest.toHex();
  }
  if (encoding === 'base64') {
    return forge.util.encode64(digest.bytes());
  }
  throw new Error(`Unsupported digest encoding: ${String(encoding)}`);
};

/** Registers sync hash and HMAC filters shared by the editor and the server. Omitting the encoding keeps the hex digest. */
export const registerDigestFilters = (engine: SafeLiquidEngine): void => {
  for (const algorithm of ALGORITHMS) {
    engine.registerFilter(algorithm, function (value: unknown, encoding?: unknown): string {
      const text = asText(value);
      this.context.memoryLimit.use(text.length);
      const digest = createDigest(algorithm);
      digest.update(utf8Bytes(text));
      return encodeDigest(digest.digest(), encoding);
    });
    engine.registerFilter(
      `hmac_${algorithm}`,
      function (value: unknown, key: unknown, encoding?: unknown): string {
        const text = asText(value);
        const keyText = requireKey(algorithm, key);
        this.context.memoryLimit.use(text.length + keyText.length);
        const mac = forge.hmac.create();
        mac.start(createDigest(algorithm), utf8Bytes(keyText));
        mac.update(utf8Bytes(text));
        return encodeDigest(mac.digest(), encoding);
      }
    );
  }
};
