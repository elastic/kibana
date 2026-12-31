/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { deterministicUuid } from './deterministic_uuid';

const DNS_NAMESPACE = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';

describe('deterministicUuid', () => {
  it('matches the RFC 9562 Appendix B.2 test vector', () => {
    expect(deterministicUuid('www.example.com', DNS_NAMESPACE)).toBe(
      '5c146b14-3c52-8afd-938a-375d0df1fbf6'
    );
  });

  it('handles empty and non-ASCII names', () => {
    expect(deterministicUuid('', DNS_NAMESPACE)).toBe('4ebc3bf9-4458-8d83-baae-f9d9dc2ad979');
    expect(deterministicUuid('héllo-世界', DNS_NAMESPACE)).toBe(
      '41c70ecc-c1f4-8091-8479-a0807b1ed2ad'
    );
  });

  it('accepts uppercase namespaces and returns lowercase UUIDs', () => {
    expect(deterministicUuid('www.example.com', DNS_NAMESPACE.toUpperCase())).toBe(
      '5c146b14-3c52-8afd-938a-375d0df1fbf6'
    );
  });

  it('throws a TypeError for an invalid namespace', () => {
    expect(() => deterministicUuid('www.example.com', 'not-a-uuid')).toThrow(TypeError);
  });

  it('returns different UUIDs for different inputs', () => {
    expect(deterministicUuid('connector-a', DNS_NAMESPACE)).not.toBe(
      deterministicUuid('connector-b', DNS_NAMESPACE)
    );
  });
});
