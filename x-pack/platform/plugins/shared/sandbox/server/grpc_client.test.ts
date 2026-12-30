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
