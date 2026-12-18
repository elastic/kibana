/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { hkdfSync } from 'crypto';
import { createSessionCookiePassword, SESSION_COOKIE_PASSWORD_ID } from './cookie_password';

const encryptionKey = 'a'.repeat(32);

describe('createSessionCookiePassword', () => {
  it('derives separate 256-bit encryption and integrity keys with HKDF-SHA256', () => {
    const password = createSessionCookiePassword(encryptionKey);

    expect(password.encryption).toEqual(
      Buffer.from(hkdfSync('sha256', encryptionKey, 'kibana-session-cookie', 'v2-encryption', 32))
    );
    expect(password.integrity).toEqual(
      Buffer.from(hkdfSync('sha256', encryptionKey, 'kibana-session-cookie', 'v2-integrity', 32))
    );
    expect(password.encryption).toHaveLength(32);
    expect(password.integrity).toHaveLength(32);
    expect(password.encryption.equals(password.integrity)).toBe(false);
  });

  it('seals under the v2 password id', () => {
    const password = createSessionCookiePassword(encryptionKey);

    expect(SESSION_COOKIE_PASSWORD_ID).toBe('v2');
    expect(password.id).toBe('v2');
  });

  it('looks up v2 cookies with the derived keys and older cookies with the original string', () => {
    const password = createSessionCookiePassword(encryptionKey);

    expect(password.v2).toEqual({
      encryption: password.encryption,
      integrity: password.integrity,
    });
    expect(password.default).toBe(encryptionKey);
  });

  it('derives the same keys for the same encryption key, and different keys otherwise', () => {
    const first = createSessionCookiePassword(encryptionKey);
    const second = createSessionCookiePassword(encryptionKey);
    const other = createSessionCookiePassword('b'.repeat(32));

    expect(second.encryption.equals(first.encryption)).toBe(true);
    expect(other.encryption.equals(first.encryption)).toBe(false);
    expect(other.integrity.equals(first.integrity)).toBe(false);
  });
});
