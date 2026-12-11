/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createSourceApiKeyPrivilegeCheck,
  createSourceApiKeyRoleDescriptors,
  createSourceResource,
  interpretSourceApiKeyPrivileges,
} from './helpers';

describe('source API key helpers', () => {
  const sourceId = 'my-otlp';

  it.each([
    ['otlp', 'source:otlp:my-source:*'],
    ['async-bulk', 'source:bulk:my-source:*'],
    ['prometheus-remote-write', 'source:prw:my-source:*'],
  ] as const)('builds the protocol-scoped resource for a %s source', (sourceTypeSlug, expected) => {
    expect(createSourceResource({ sourceTypeSlug, sourceId: 'my-source' })).toBe(expected);
  });

  it('scopes a managed source key to the streams application write privilege on its source', () => {
    expect(createSourceApiKeyRoleDescriptors({ sourceTypeSlug: 'otlp', sourceId })).toEqual({
      streams_source_writer: {
        applications: [
          { application: 'streams', privileges: ['write'], resources: ['source:otlp:my-otlp:*'] },
        ],
      },
    });
  });

  it('checks that the minting user holds what the key will carry, plus manage_own_api_key', () => {
    expect(createSourceApiKeyPrivilegeCheck({ sourceTypeSlug: 'otlp', sourceId })).toEqual({
      cluster: ['manage_own_api_key'],
      application: [
        { application: 'streams', privileges: ['write'], resources: ['source:otlp:my-otlp:*'] },
      ],
    });
    expect(createSourceApiKeyPrivilegeCheck({ sourceTypeSlug: 'bulk', sourceId })).toEqual({
      cluster: ['manage_own_api_key'],
      index: [{ names: ['*'], privileges: ['auto_configure', 'write'] }],
    });
  });

  describe('interpretSourceApiKeyPrivileges', () => {
    it('reports a missing cluster privilege first', () => {
      expect(
        interpretSourceApiKeyPrivileges({
          sourceTypeSlug: 'otlp',
          hasAllRequested: false,
          canManageApiKeys: false,
        })
      ).toEqual({ canCreate: false, failure: 'cluster' });
    });

    it('reports a missing streams application privilege for managed source types', () => {
      expect(
        interpretSourceApiKeyPrivileges({
          sourceTypeSlug: 'otlp',
          hasAllRequested: false,
          canManageApiKeys: true,
        })
      ).toEqual({ canCreate: false, failure: 'source' });
    });

    it('reports missing index privileges for direct source types', () => {
      expect(
        interpretSourceApiKeyPrivileges({
          sourceTypeSlug: 'es-otlp',
          hasAllRequested: false,
          canManageApiKeys: true,
        })
      ).toEqual({ canCreate: false, failure: 'index' });
    });

    it('allows creation when every privilege is held', () => {
      expect(
        interpretSourceApiKeyPrivileges({
          sourceTypeSlug: 'otlp',
          hasAllRequested: true,
          canManageApiKeys: true,
        })
      ).toEqual({ canCreate: true, failure: 'none' });
    });
  });
});
