/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** OpenSSH public-key lines and bare blobs both fit under this, including a comment. */
export const HOST_KEY_MAX_LENGTH = 4096;

const BASE64_KEY =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=|[A-Za-z0-9+/]{4})$/;

const PINNED_HOST_KEY_TYPES = new Set([
  'ssh-ed25519',
  'ecdsa-sha2-nistp256',
  'ecdsa-sha2-nistp384',
  'ecdsa-sha2-nistp521',
  'ssh-rsa',
]);

/** The key type encoded as the first SSH string in a pinned public-key blob. */
export const pinnedHostKeyType = (blob: string | undefined | null): string | undefined => {
  if (!blob) {
    return undefined;
  }
  const bytes = Buffer.from(blob, 'base64');
  if (bytes.length < 5) {
    return undefined;
  }
  const length = bytes.readUInt32BE(0);
  if (length < 1 || length > 64 || 4 + length > bytes.length) {
    return undefined;
  }
  const type = bytes.subarray(4, 4 + length).toString('ascii');
  return PINNED_HOST_KEY_TYPES.has(type) ? type : undefined;
};

/**
 * Returns the base64 key blob from an OpenSSH public key line or a bare blob.
 * The blob is what the SSH server presents during key exchange.
 */
export const parsePinnedHostKey = (value: string | undefined | null): string | undefined => {
  if (!value) {
    return undefined;
  }
  const trimmed = value.replace(/\r/g, '').trim();
  if (!trimmed || trimmed.length > HOST_KEY_MAX_LENGTH) {
    return undefined;
  }
  const parts = trimmed.split(/\s+/);
  const blob = parts.length === 1 ? parts[0] : parts[1];
  if (!blob || blob.length < 16 || !BASE64_KEY.test(blob) || !pinnedHostKeyType(blob)) {
    return undefined;
  }
  return blob;
};
