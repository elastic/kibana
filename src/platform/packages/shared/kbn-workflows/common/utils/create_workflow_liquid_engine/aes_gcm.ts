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
// Registers AES on `forge.cipher`; importing it alone keeps the rest of forge out of browser bundles.
import 'node-forge/lib/aes';

const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const KEY_LENGTHS = new Set([16, 24, 32]);
// Base64 length of a 32-byte key; longer keys are rejected before decoding.
const MAX_ENCODED_KEY_LENGTH = 44;
// forge.util.decode64 skips invalid characters, so the input is validated first.
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const decodeBase64 = (value: unknown): string | undefined =>
  typeof value === 'string' && BASE64.test(value) ? forge.util.decode64(value) : undefined;

const requireText = (filter: string, value: unknown): string => {
  const resolved: unknown = toValue(value);
  if (typeof resolved === 'string') {
    return resolved;
  }
  if (typeof resolved === 'number' || typeof resolved === 'boolean') {
    return String(resolved);
  }
  throw new Error(`${filter} requires a string value`);
};

// Error messages must never contain the key or the plaintext.
const requireKey = (filter: string, key: unknown): string => {
  const resolved: unknown = toValue(key);
  const bytes =
    typeof resolved === 'string' && resolved.length <= MAX_ENCODED_KEY_LENGTH
      ? decodeBase64(resolved)
      : undefined;
  if (bytes === undefined || !KEY_LENGTHS.has(bytes.length)) {
    throw new Error(`${filter} requires a base64-encoded 16, 24, or 32-byte key`);
  }
  return bytes;
};

const randomIv = (): string =>
  String.fromCharCode(...globalThis.crypto.getRandomValues(new Uint8Array(IV_LENGTH)));

/** Registers sync AES-GCM filters shared by the editor and the server. Ciphertext is base64(IV ‖ ciphertext ‖ tag). */
export const registerAesGcmFilters = (engine: SafeLiquidEngine): void => {
  engine.registerFilter('aes_gcm_encrypt', function (value: unknown, key: unknown): string {
    const text = requireText('aes_gcm_encrypt', value);
    const cipher = forge.cipher.createCipher('AES-GCM', requireKey('aes_gcm_encrypt', key));
    this.context.memoryLimit.use(text.length);
    const iv = randomIv();
    cipher.start({ iv });
    // forge's UTF-8 encoder throws on lone surrogates; toWellFormed replaces them like the built-in filters.
    cipher.update(forge.util.createBuffer(forge.util.encodeUtf8(text.toWellFormed())));
    cipher.finish();
    return forge.util.encode64(iv + cipher.output.getBytes() + cipher.mode.tag.getBytes());
  });

  engine.registerFilter('aes_gcm_decrypt', function (value: unknown, key: unknown): string {
    const encoded = requireText('aes_gcm_decrypt', value);
    const decipher = forge.cipher.createDecipher('AES-GCM', requireKey('aes_gcm_decrypt', key));
    this.context.memoryLimit.use(encoded.length);
    const bytes = decodeBase64(encoded);
    if (bytes === undefined || bytes.length < IV_LENGTH + TAG_LENGTH) {
      throw new Error('aes_gcm_decrypt requires base64-encoded AES-GCM ciphertext');
    }
    decipher.start({
      iv: bytes.slice(0, IV_LENGTH),
      tag: forge.util.createBuffer(bytes.slice(-TAG_LENGTH)),
    });
    decipher.update(forge.util.createBuffer(bytes.slice(IV_LENGTH, -TAG_LENGTH)));
    if (!decipher.finish()) {
      throw new Error('aes_gcm_decrypt failed: wrong key or modified ciphertext');
    }
    try {
      return forge.util.decodeUtf8(decipher.output.getBytes());
    } catch {
      throw new Error('aes_gcm_decrypt result is not UTF-8 text');
    }
  });
};
