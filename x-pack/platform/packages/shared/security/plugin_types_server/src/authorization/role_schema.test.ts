/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod';

import { elasticsearchRoleSchema, getKibanaRoleSchema } from './role_schema';
import {
  crossClusterApiKeySchema,
  getRestApiKeyWithKibanaPrivilegesSchema,
  restApiKeySchema,
  updateCrossClusterApiKeySchema,
  updateRestApiKeySchema,
} from '../authentication/api_keys/api_keys';

describe('elasticsearchRoleSchema', () => {
  test('defaults a missing Elasticsearch role to an empty object', () => {
    expect(elasticsearchRoleSchema.parse(undefined)).toEqual({});
  });
  test('allows empty and long previously unbounded strings, and retains OpenAPI metadata', () => {
    const role = { cluster: ['', 'x'.repeat(5000)], run_as: [''] };
    expect(elasticsearchRoleSchema.parse(role)).toEqual(role);
    const jsonSchema = z.toJSONSchema(elasticsearchRoleSchema);
    expect(jsonSchema.$defs?.security_role_elasticsearch).toMatchObject({
      description:
        'The Elasticsearch cluster, index, and remote cluster security privileges for the role.',
      properties: {
        cluster: {
          items: {
            description:
              'Cluster privileges that define the cluster level actions that users can perform.',
          },
        },
      },
    });
  });

  test('preserves allowed global role properties and rejects unknown properties elsewhere', () => {
    const global = { role: { manage: { indices: [{ names: ['*'] }] } } };
    expect(elasticsearchRoleSchema.parse({ global })).toEqual({ global });
    expect(() => elasticsearchRoleSchema.parse({ unexpected: true })).toThrow();
    expect(() => elasticsearchRoleSchema.parse({ global: { unexpected: true } })).toThrow();
    expect(() =>
      elasticsearchRoleSchema.parse({
        indices: [{ names: ['index'], privileges: ['read'], field_security: { other: [] } }],
      })
    ).toThrow();
    expect(elasticsearchRoleSchema.unwrap().meta()).toMatchObject({
      id: 'security_role_elasticsearch',
      description:
        'The Elasticsearch cluster, index, and remote cluster security privileges for the role.',
    });
  });

  test('accepts more than 100 names in role privilege arrays', () => {
    const names = Array.from({ length: 657 }, (_unused, index) => `index-${index}`);
    const users = Array.from({ length: 657 }, (_unused, index) => `user-${index}`);

    expect(() =>
      elasticsearchRoleSchema.parse({
        indices: [{ names, privileges: ['read'] }],
        remote_indices: [{ clusters: ['remote'], names, privileges: ['read'] }],
        run_as: users,
      })
    ).not.toThrow();
  });

  test.each([
    {
      name: 'data source names',
      role: (values: string[]) => ({
        global: { data_source: [{ names: values, privileges: ['read'] }] },
      }),
    },
    { name: 'cluster privileges', role: (values: string[]) => ({ cluster: values }) },
    {
      name: 'remote cluster privileges',
      role: (values: string[]) => ({
        remote_cluster: [{ privileges: values, clusters: ['remote'] }],
      }),
    },
    {
      name: 'remote cluster aliases',
      role: (values: string[]) => ({
        remote_cluster: [{ privileges: ['monitor_enrich'], clusters: values }],
      }),
    },
    {
      name: 'remote cluster entries',
      role: (values: string[]) => ({
        remote_cluster: values.map((cluster) => ({
          privileges: ['monitor_enrich'],
          clusters: [cluster],
        })),
      }),
    },
    {
      name: 'index names',
      role: (values: string[]) => ({ indices: [{ names: values, privileges: ['read'] }] }),
    },
    {
      name: 'index privileges',
      role: (values: string[]) => ({ indices: [{ names: ['index'], privileges: values }] }),
    },
    {
      name: 'remote index aliases',
      role: (values: string[]) => ({
        remote_indices: [{ clusters: values, names: ['index'], privileges: ['read'] }],
      }),
    },
    {
      name: 'remote index names',
      role: (values: string[]) => ({
        remote_indices: [{ clusters: ['remote'], names: values, privileges: ['read'] }],
      }),
    },
    {
      name: 'remote index privileges',
      role: (values: string[]) => ({
        remote_indices: [{ clusters: ['remote'], names: ['index'], privileges: values }],
      }),
    },
    { name: 'run-as users', role: (values: string[]) => ({ run_as: values }) },
  ])('$name accepts 1000 entries and rejects 1001', ({ role }) => {
    const values = Array.from({ length: 1001 }, (_unused, index) => `value-${index}`);

    expect(() => elasticsearchRoleSchema.parse(role(values.slice(0, 1000)))).not.toThrow();
    expect(() => elasticsearchRoleSchema.parse(role(values))).toThrow('Too big');
  });

  test.each([
    {
      name: 'indices',
      role: (value: unknown) => ({
        indices: [{ names: ['index'], privileges: ['read'], allow_restricted_indices: value }],
      }),
    },
    {
      name: 'remote indices',
      role: (value: unknown) => ({
        remote_indices: [
          {
            clusters: ['remote'],
            names: ['index'],
            privileges: ['read'],
            allow_restricted_indices: value,
          },
        ],
      }),
    },
  ])('$name coerces allow_restricted_indices boolean strings like config-schema', ({ role }) => {
    for (const [input, expected] of [
      [true, true],
      [false, false],
      ['true', true],
      ['FALSE', false],
      ['True', true],
      [' true ', true],
      ['\tfalse\n', false],
    ]) {
      expect(elasticsearchRoleSchema.parse(role(input))).toEqual(role(expected));
    }
    for (const input of ['yes', '1', '', ' ', 'tr ue', 1, null]) {
      expect(() => elasticsearchRoleSchema.parse(role(input))).toThrow();
    }
  });

  test('documents allow_restricted_indices as a boolean', () => {
    const { $defs = {} } = z.toJSONSchema(elasticsearchRoleSchema);
    for (const id of [
      'security_role_indices_privileges',
      'security_role_remote_indices_privileges',
    ]) {
      expect($defs[id]).toHaveProperty('properties.allow_restricted_indices', {
        type: 'boolean',
        description: expect.stringContaining('Restricted indices are a special category'),
      });
    }
  });
});

const basePrivilegeNamesMap = {
  global: ['all', 'read'],
  space: ['all', 'read'],
};

describe('getKibanaRoleSchema', () => {
  test('defaults spaces to global and resolves privileges lazily by scope', () => {
    const getBasePrivilegeNames = jest.fn(() => ({ global: ['manage'], space: ['read'] }));
    const roleSchema = getKibanaRoleSchema(getBasePrivilegeNames);
    expect(roleSchema.parse([{ feature: { foo: ['read'] } }])).toEqual([
      { spaces: ['*'], feature: { foo: ['read'] } },
    ]);
    expect(getBasePrivilegeNames).not.toHaveBeenCalled();
    expect(roleSchema.parse([{ base: ['manage'] }])).toEqual([{ spaces: ['*'], base: ['manage'] }]);
    expect(roleSchema.parse([{ spaces: ['foo'], base: ['read'] }])).toEqual([
      { spaces: ['foo'], base: ['read'] },
    ]);
    expect(() => roleSchema.parse([{ base: ['read'] }])).toThrow('unknown global privilege');
    expect(() => roleSchema.parse([{ spaces: ['foo'], base: ['manage'] }])).toThrow(
      'unknown space privilege'
    );
    expect(getBasePrivilegeNames).toHaveBeenCalledTimes(1);
  });

  test('validates spaces and mutually exclusive privilege definitions', () => {
    const roleSchema = getKibanaRoleSchema(() => basePrivilegeNamesMap);
    for (const role of [
      [{ spaces: ['*', 'foo'], base: ['all'] }],
      [{ spaces: ['INVALID'], base: ['all'] }],
      [{ spaces: [''], base: ['all'] }],
      [{ feature: { 'invalid name': ['read'] } }],
      [{ feature: { '': ['read'] } }],
      [{ feature: { foo: ['invalid privilege'] } }],
      [{ base: [], feature: { foo: [] } }],
      [{ base: ['all'], feature: { foo: [] } }],
      [{ base: ['all'], unexpected: true }],
    ]) {
      expect(() => roleSchema.parse(role)).toThrow();
    }
    expect(roleSchema.parse([{ base: ['all'], feature: {} }])).toEqual([
      { spaces: ['*'], base: ['all'], feature: {} },
    ]);
  });

  describe('input hardening', () => {
    test('feature privileges accept 1000 entries and reject 1001', () => {
      const values = Array.from({ length: 1001 }, (_unused, index) => `privilege-${index}`);
      const role = (privileges: string[]) => [{ feature: { foo: privileges } }];
      const roleSchema = getKibanaRoleSchema(() => basePrivilegeNamesMap);

      expect(() => roleSchema.parse(role(values.slice(0, 1000)))).not.toThrow();
      expect(() => roleSchema.parse(role(values))).toThrow('Too big');
    });

    test('resolves base privilege names at most once regardless of entry/privilege count', () => {
      const getBasePrivilegeNames = jest.fn(() => basePrivilegeNamesMap);
      const kibana = Array.from({ length: 25 }, (_unused, i) => ({
        spaces: [`space-${i}`],
        base: ['all', 'read'],
      }));

      expect(() => getKibanaRoleSchema(getBasePrivilegeNames).parse(kibana)).not.toThrow();

      // Without memoization this would be invoked once per base privilege entry (50 times here);
      // the expensive privilege-map resolution must happen at most once per schema.
      expect(getBasePrivilegeNames).toHaveBeenCalledTimes(1);
    });

    describe('API key schemas', () => {
      test('preserve defaults and reject unknown top-level properties', () => {
        expect(restApiKeySchema.parse({ name: '' })).toEqual({ name: '', role_descriptors: {} });
        expect(updateRestApiKeySchema.parse({ id: 'id' })).toEqual({
          id: 'id',
          role_descriptors: {},
        });
        expect(() => restApiKeySchema.parse({ name: 'key', extra: true })).toThrow();
        expect(() => restApiKeySchema.parse({ name: 'x'.repeat(257) })).toThrow();
      });

      test('preserves arbitrary role descriptors, metadata and access extensions', () => {
        const metadata = { custom: { value: true } };
        const roleDescriptors = { custom: { cluster: ['all'], future: true } };
        expect(
          restApiKeySchema.parse({ name: 'key', role_descriptors: roleDescriptors, metadata })
        ).toEqual({
          name: 'key',
          role_descriptors: roleDescriptors,
          metadata,
        });
        const access = {
          search: [{ names: ['index'], query: { term: { foo: 'bar' } } }],
          future: {},
        };
        expect(
          crossClusterApiKeySchema.parse({ type: 'cross_cluster', name: 'key', access })
        ).toEqual({
          type: 'cross_cluster',
          name: 'key',
          access,
        });
        expect(
          crossClusterApiKeySchema.parse({ type: 'cross_cluster', name: 'key' }).access
        ).toEqual({});
        expect(
          updateCrossClusterApiKeySchema.parse({
            type: 'cross_cluster',
            id: 'id',
            certificate_identity: null,
            access,
          }).certificate_identity
        ).toBeNull();
        expect(() =>
          crossClusterApiKeySchema.parse({
            type: 'cross_cluster',
            name: 'key',
            access: { search: [{ names: [], extra: true }] },
          })
        ).toThrow();
      });

      test('coerce allow_restricted_indices boolean strings like config-schema', () => {
        expect(
          crossClusterApiKeySchema.parse({
            type: 'cross_cluster',
            name: 'key',
            access: {
              search: [{ names: ['index'], allow_restricted_indices: 'TRUE' }],
              replication: [{ names: ['index'], allow_restricted_indices: 'false' }],
            },
          }).access
        ).toEqual({
          search: [{ names: ['index'], allow_restricted_indices: true }],
          replication: [{ names: ['index'], allow_restricted_indices: false }],
        });
        expect(() =>
          updateCrossClusterApiKeySchema.parse({
            type: 'cross_cluster',
            id: 'id',
            access: { search: [{ names: ['index'], allow_restricted_indices: 'yes' }] },
          })
        ).toThrow();

        const roleSchema = getRestApiKeyWithKibanaPrivilegesSchema(() => basePrivilegeNamesMap);
        expect(
          roleSchema.parse({
            name: 'key',
            kibana_role_descriptors: {
              role: {
                elasticsearch: {
                  indices: [
                    { names: ['index'], privileges: ['read'], allow_restricted_indices: 'true' },
                  ],
                },
                kibana: [{ base: ['all'] }],
              },
            },
          }).kibana_role_descriptors.role.elasticsearch.indices
        ).toEqual([{ names: ['index'], privileges: ['read'], allow_restricted_indices: true }]);
      });

      test('allows additional Elasticsearch role fields but rejects unknown nested fields', () => {
        const roleSchema = getRestApiKeyWithKibanaPrivilegesSchema(() => basePrivilegeNamesMap);
        const role = {
          name: 'key',
          kibana_role_descriptors: {
            role: { elasticsearch: { custom: true }, kibana: [{ base: ['all'] }] },
          },
        };
        expect(roleSchema.parse(role).kibana_role_descriptors.role.elasticsearch.custom).toBe(true);
        expect(
          roleSchema.parse({
            name: 'key',
            kibana_role_descriptors: { role: { kibana: [{ base: ['all'] }] } },
          }).kibana_role_descriptors.role.elasticsearch
        ).toEqual({});
        expect(() =>
          roleSchema.parse({
            ...role,
            kibana_role_descriptors: {
              role: {
                elasticsearch: {
                  indices: [{ names: ['index'], privileges: ['read'], custom: true }],
                },
                kibana: [{ base: ['all'] }],
              },
            },
          })
        ).toThrow();
      });
    });

    test('rejects more than 1000 Kibana privilege entries', () => {
      const kibana = Array.from({ length: 1001 }, (_unused, i) => ({
        spaces: [`space-${i}`],
        base: ['all'],
      }));

      expect(() => getKibanaRoleSchema(() => basePrivilegeNamesMap).parse(kibana)).toThrow(
        'Too big'
      );
    });

    test('allows up to 1000 Kibana privilege entries', () => {
      const kibana = Array.from({ length: 1000 }, (_unused, i) => ({
        spaces: [`space-${i}`],
        base: ['all'],
      }));

      expect(() => getKibanaRoleSchema(() => basePrivilegeNamesMap).parse(kibana)).not.toThrow();
    });
  });

  describe('space overlap', () => {
    test('rejects the same space claimed by two entries', () => {
      expect(() =>
        getKibanaRoleSchema(() => basePrivilegeNamesMap).parse([
          { feature: { foo: ['foo-privilege-1'] }, spaces: ['marketing'] },
          { feature: { bar: ['bar-privilege-1'] }, spaces: ['sales', 'marketing'] },
        ])
      ).toThrow('more than one privilege is applied to the following spaces: [marketing]');
    });

    test('reports the first duplicate when two entries share multiple spaces', () => {
      expect(() =>
        getKibanaRoleSchema(() => basePrivilegeNamesMap).parse([
          { base: ['all'], spaces: ['alpha', 'beta'] },
          { base: ['read'], spaces: ['alpha', 'beta'] },
        ])
      ).toThrow('more than one privilege is applied to the following spaces: [alpha]');
    });

    test('rejects duplicate space IDs within a single entry', () => {
      expect(() =>
        getKibanaRoleSchema(() => basePrivilegeNamesMap).parse([
          { base: ['all'], spaces: ['marketing', 'marketing'] },
        ])
      ).toThrow('more than one privilege is applied to the following spaces: [marketing]');
    });

    test('allows disjoint spaces across entries', () => {
      expect(() =>
        getKibanaRoleSchema(() => basePrivilegeNamesMap).parse([
          { base: ['all'], spaces: ['marketing'] },
          { base: ['read'], spaces: ['sales'] },
        ])
      ).not.toThrow();
    });
  });
});
