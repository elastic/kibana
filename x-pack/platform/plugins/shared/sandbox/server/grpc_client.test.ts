/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  deserializeFinishSessionResponse,
  serializeFinishSessionRequest,
  serializeRunCommandRequest,
} from './grpc_client';

const baseRequest = {
  command: 'ls',
  env: {},
  directory: '',
  timeout_seconds: 0,
  task_group_id: '',
  secret_env_keys: [],
};

describe('serializeRunCommandRequest', () => {
  it('omits secret_env_keys when none are given', () => {
    // field 1 (command) = "ls"
    expect(serializeRunCommandRequest(baseRequest)).toEqual(Buffer.from('0a026c73', 'hex'));
  });

  it('encodes each secret env key as a repeated SecretEnvKey message in field 6', () => {
    const buffer = serializeRunCommandRequest({
      ...baseRequest,
      secret_env_keys: [
        { key: 'K', allowed_hosts: ['a.b', 'c.d'] },
        { key: 'L', allowed_hosts: [] },
      ],
    });

    expect(buffer).toEqual(
      Buffer.concat([
        // field 1 (command) = "ls"
        Buffer.from('0a026c73', 'hex'),
        // field 6, length 13: key = "K", allowed_hosts = "a.b", allowed_hosts = "c.d"
        Buffer.from('320d0a014b1203612e621203632e64', 'hex'),
        // field 6, length 3: key = "L"
        Buffer.from('32030a014c', 'hex'),
      ])
    );
  });

  it('encodes allowed_headers in SecretEnvKey field 3 when present', () => {
    const buffer = serializeRunCommandRequest({
      ...baseRequest,
      secret_env_keys: [
        { key: 'K', allowed_hosts: ['a.b'], allowed_headers: ['Authorization', 'X-Api-Key'] },
      ],
    });

    const authHex = Buffer.from('Authorization', 'utf8').toString('hex');
    const apiKeyHex = Buffer.from('X-Api-Key', 'utf8').toString('hex');
    const entry = Buffer.concat([
      // field 1: key = "K"
      Buffer.from('0a014b', 'hex'),
      // field 2: allowed_hosts = "a.b"
      Buffer.from('1203612e62', 'hex'),
      // field 3: allowed_headers = "Authorization" (tag 0x1a, len 13 = 0x0d)
      Buffer.from(`1a0d${authHex}`, 'hex'),
      // field 3: allowed_headers = "X-Api-Key" (tag 0x1a, len 9 = 0x09)
      Buffer.from(`1a09${apiKeyHex}`, 'hex'),
    ]);

    expect(buffer).toEqual(
      Buffer.concat([
        // field 1 (command) = "ls"
        Buffer.from('0a026c73', 'hex'),
        // field 6 (secret_env_keys)
        Buffer.from([0x32, entry.length]),
        entry,
      ])
    );
  });

  it('preserves empty string entries in allowed_headers so server validation fails closed', () => {
    const buffer = serializeRunCommandRequest({
      ...baseRequest,
      secret_env_keys: [{ key: 'K', allowed_hosts: [], allowed_headers: [''] }],
    });

    // field 6: key="K" (0a 01 4b) + field 3 empty string (1a 00)
    expect(buffer).toEqual(
      Buffer.concat([Buffer.from('0a026c73', 'hex'), Buffer.from('32050a014b1a00', 'hex')])
    );
  });

  it('encodes session-level allowed_hosts / egress rules in field 7', () => {
    const buffer = serializeRunCommandRequest({
      ...baseRequest,
      allowed_hosts: ['api.github.com', 'deny api.github.com POST /gists'],
    });

    expect(buffer).toEqual(
      Buffer.concat([
        Buffer.from('0a026c73', 'hex'),
        Buffer.from('3a0e6170692e6769746875622e636f6d', 'hex'),
        Buffer.from('3a1f64656e79206170692e6769746875622e636f6d20504f5354202f6769737473', 'hex'),
      ])
    );
  });
});

describe('FinishSession protobuf codecs', () => {
  it('encodes an empty reason as an empty buffer', () => {
    expect(serializeFinishSessionRequest('')).toEqual(Buffer.alloc(0));
  });

  it('encodes reason as string field 1', () => {
    // field 1 (wire type 2) = 0x0a, len 4 = 0x04, "eval" = 65 76 61 6c
    expect(serializeFinishSessionRequest('eval')).toEqual(Buffer.from('0a046576616c', 'hex'));
  });

  it('decodes released boolean field 1', () => {
    expect(deserializeFinishSessionResponse(Buffer.alloc(0))).toEqual({ released: false });
    expect(deserializeFinishSessionResponse(Buffer.from([0x08, 0x00]))).toEqual({
      released: false,
    });
    expect(deserializeFinishSessionResponse(Buffer.from([0x08, 0x01]))).toEqual({ released: true });
  });
});
