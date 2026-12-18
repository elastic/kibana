/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readEncryptionKeySecret } from './encryption_key';

const base64 = (value: string | Buffer): string => Buffer.from(value).toString('base64');
const KEY = Buffer.alloc(32, 7);
const metadata = { name: 'streams-encryption-key' };

describe('readEncryptionKeySecret', () => {
  it('reads the current kid and every key', () => {
    const { currentKid, keys } = readEncryptionKeySecret({
      metadata,
      data: {
        'current-kid': base64('k2\n'),
        'streams-encryption-key.k1': base64(Buffer.alloc(32, 1)),
        'streams-encryption-key.k2': base64(KEY),
      },
    });

    expect(currentKid).toBe('k2');
    expect([...keys.keys()]).toEqual(['k1', 'k2']);
    expect(keys.get('k2')).toEqual(KEY);
  });

  it('takes the only key as current when the Secret does not say', () => {
    const { currentKid } = readEncryptionKeySecret({
      metadata,
      data: { 'streams-encryption-key.dev': base64(KEY) },
    });

    expect(currentKid).toBe('dev');
  });

  it('refuses to guess between several keys', () => {
    expect(() =>
      readEncryptionKeySecret({
        metadata,
        data: {
          'streams-encryption-key.a': base64(KEY),
          'streams-encryption-key.b': base64(KEY),
        },
      })
    ).toThrow('does not say which key is current');
  });

  it('refuses a key that is not 32 bytes', () => {
    expect(() =>
      readEncryptionKeySecret({
        metadata,
        data: { 'streams-encryption-key.dev': base64('too short') },
      })
    ).toThrow('is not 32 bytes');
  });
});
