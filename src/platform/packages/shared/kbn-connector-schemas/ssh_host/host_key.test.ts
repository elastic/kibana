/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parsePinnedHostKey, pinnedHostKeyType } from './host_key';

const blobFor = (type: string) => {
  const typeBytes = Buffer.from(type, 'ascii');
  const body = Buffer.alloc(4 + typeBytes.length + 4);
  body.writeUInt32BE(typeBytes.length, 0);
  typeBytes.copy(body, 4);
  return body.toString('base64');
};

describe('parsePinnedHostKey', () => {
  const blob = blobFor('ssh-ed25519');

  it('accepts a bare blob and an OpenSSH line', () => {
    expect(parsePinnedHostKey(blob)).toBe(blob);
    expect(parsePinnedHostKey(`ssh-ed25519 ${blob} server.example`)).toBe(blob);
    expect(parsePinnedHostKey(`ssh-ed25519 ${blob}`)).toBe(blob);
  });

  it('reads a known key type from the blob and ignores other prefixes', () => {
    expect(pinnedHostKeyType(blobFor('ssh-ed25519'))).toBe('ssh-ed25519');
    expect(pinnedHostKeyType(blobFor('ssh-rsa'))).toBe('ssh-rsa');
    expect(pinnedHostKeyType(blobFor('ssh-dss'))).toBeUndefined();
    expect(pinnedHostKeyType(Buffer.from('host-key-a').toString('base64'))).toBeUndefined();
  });

  it('rejects empty, short, and non-key text', () => {
    expect(parsePinnedHostKey(undefined)).toBeUndefined();
    expect(parsePinnedHostKey('')).toBeUndefined();
    expect(parsePinnedHostKey('   ')).toBeUndefined();
    expect(parsePinnedHostKey('not-a-key')).toBeUndefined();
    expect(parsePinnedHostKey('ssh-ed25519 not-base64')).toBeUndefined();
    expect(parsePinnedHostKey(Buffer.from('host-key-a').toString('base64'))).toBeUndefined();
    expect(parsePinnedHostKey(blobFor('ssh-dss'))).toBeUndefined();
  });
});
