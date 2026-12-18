/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { hkdfSync } from 'crypto';

/**
 * Password id that new session cookies are sealed with. Cookies sealed before keys were derived
 * with HKDF carry no id, so `@hapi/iron` looks them up under `default`.
 */
export const SESSION_COOKIE_PASSWORD_ID = 'v2';

const HKDF_SALT = 'kibana-session-cookie';

interface SessionCookieKeys {
  encryption: Buffer;
  integrity: Buffer;
}

export interface SessionCookiePassword extends SessionCookieKeys {
  id: typeof SESSION_COOKIE_PASSWORD_ID;
  [SESSION_COOKIE_PASSWORD_ID]: SessionCookieKeys;
  default: string;
}

const deriveKey = (encryptionKey: string, purpose: keyof SessionCookieKeys) =>
  Buffer.from(
    hkdfSync('sha256', encryptionKey, HKDF_SALT, `${SESSION_COOKIE_PASSWORD_ID}-${purpose}`, 32)
  );

/**
 * Builds the `password` option for the session cookie.
 *
 * `@hapi/iron` derives keys from a password string with PBKDF2-SHA1, which FIPS 140-3 providers
 * such as the OpenSSL 3.6 FIPS provider reject. When it gets buffers instead, it uses them as keys
 * directly, so we derive separate encryption and integrity keys from `encryptionKey` with
 * HKDF-SHA256 and pass those.
 *
 * The same object is used in both directions:
 * - `Iron.seal()` reads `id`, `encryption` and `integrity`, so new cookies are sealed with the
 *   derived keys under the `v2` id.
 * - `Iron.unseal()` looks the password up by the id stored in the cookie: `v2` for new cookies, and
 *   `default` for cookies sealed before this change. Those still use the original string and
 *   PBKDF2, so they stay readable wherever PBKDF2-SHA1 is available and users don't have to log in
 *   again after an upgrade. On providers that reject PBKDF2-SHA1 they fail to unseal and are treated
 *   as missing.
 */
export function createSessionCookiePassword(encryptionKey: string): SessionCookiePassword {
  const keys: SessionCookieKeys = {
    encryption: deriveKey(encryptionKey, 'encryption'),
    integrity: deriveKey(encryptionKey, 'integrity'),
  };

  return {
    id: SESSION_COOKIE_PASSWORD_ID,
    ...keys,
    [SESSION_COOKIE_PASSWORD_ID]: keys,
    default: encryptionKey,
  };
}
