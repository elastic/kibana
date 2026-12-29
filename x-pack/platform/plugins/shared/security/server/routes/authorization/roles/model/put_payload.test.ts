/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { KibanaFeature } from '@kbn/features-plugin/common';

import { getPutPayloadSchema } from './put_payload';
import { ALL_SPACES_ID } from '../../../../../common/constants';
import { validateKibanaPrivileges } from '../../../../lib';

const basePrivilegeNamesMap = {
  global: ['all', 'read'],
  space: ['all', 'read'],
};

describe('Put payload schema', () => {
  test('preserves empty descriptions and rejects unknown role fields', () => {
    const roleSchema = getPutPayloadSchema(() => basePrivilegeNamesMap);
    expect(roleSchema.parse({ description: '' })).toEqual({ description: '', elasticsearch: {} });
    expect(() => roleSchema.parse({ unexpected: true })).toThrow();
    expect(() => roleSchema.parse({ elasticsearch: { unexpected: true } })).toThrow();
  });

  test('parses metadata supplied as a JSON string', () => {
    const roleSchema = getPutPayloadSchema(() => basePrivilegeNamesMap);
    expect(roleSchema.parse({ metadata: '{"team":"security","tag":null}' })).toEqual({
      elasticsearch: {},
      metadata: { team: 'security', tag: null },
    });
  });

  test('rejects null in kibana[].base', () => {
    const roleSchema = getPutPayloadSchema(() => basePrivilegeNamesMap);
    const result = roleSchema.safeParse({
      kibana: [{ base: null, feature: { dashboard: ['read'] } }],
    });

    expect(result.error?.issues).toEqual([
      expect.objectContaining({ path: ['kibana', 0, 'base'] }),
    ]);
  });

  test('only allows features that match the pattern', () => {
    expect(() =>
      getPutPayloadSchema(() => basePrivilegeNamesMap).parse({
        kibana: [{ feature: { '!foo': ['foo'] } }],
      })
    ).toThrowErrorMatchingInlineSnapshot(`
      "[
        {
          \\"code\\": \\"invalid_key\\",
          \\"origin\\": \\"record\\",
          \\"issues\\": [
            {
              \\"origin\\": \\"string\\",
              \\"code\\": \\"invalid_format\\",
              \\"format\\": \\"regex\\",
              \\"pattern\\": \\"/^[a-zA-Z0-9_-]+$/\\",
              \\"path\\": [],
              \\"message\\": \\"only a-z, A-Z, 0-9, '_', and '-' are allowed\\"
            }
          ],
          \\"path\\": [
            \\"kibana\\",
            0,
            \\"feature\\",
            \\"!foo\\"
          ],
          \\"message\\": \\"Invalid key in record\\"
        }
      ]"
    `);
  });

  test('only allows feature privileges that match the pattern', () => {
    expect(() =>
      getPutPayloadSchema(() => basePrivilegeNamesMap).parse({
        kibana: [{ feature: { foo: ['!foo'] } }],
      })
    ).toThrowErrorMatchingInlineSnapshot(`
      "[
        {
          \\"origin\\": \\"string\\",
          \\"code\\": \\"invalid_format\\",
          \\"format\\": \\"regex\\",
          \\"pattern\\": \\"/^[a-zA-Z0-9_-]+$/\\",
          \\"path\\": [
            \\"kibana\\",
            0,
            \\"feature\\",
            \\"foo\\",
            0
          ],
          \\"message\\": \\"only a-z, A-Z, 0-9, '_', and '-' are allowed\\"
        }
      ]"
    `);
  });

  test('requires either base or feature', () => {
    for (const kibanaPrivilege of [
      {},
      { base: [] },
      { feature: {} },
      { feature: { foo: [], bar: [] } },
      { base: [], feature: {} },
      { base: [], feature: { foo: [], bar: [] } },
    ]) {
      expect(() =>
        getPutPayloadSchema(() => basePrivilegeNamesMap).parse({
          kibana: [kibanaPrivilege],
        })
      ).toThrow('either [base] or [feature] is expected, but none of them specified');
    }
  });

  test(`doesn't allow both base and feature in the same entry`, () => {
    expect(() =>
      getPutPayloadSchema(() => basePrivilegeNamesMap).parse({
        kibana: [{ base: ['all'], feature: { foo: ['foo'] } }],
      })
    ).toThrowErrorMatchingInlineSnapshot(`
      "[
        {
          \\"code\\": \\"custom\\",
          \\"message\\": \\"definition of [feature] isn't allowed when non-empty [base] is defined.\\",
          \\"path\\": [
            \\"kibana\\",
            0
          ]
        }
      ]"
    `);
  });

  describe('global', () => {
    test(`only allows known Kibana global base privileges`, () => {
      expect(() =>
        getPutPayloadSchema(() => basePrivilegeNamesMap).parse({
          kibana: [{ base: ['foo'], spaces: ['*'] }],
        })
      ).toThrowErrorMatchingInlineSnapshot(`
        "[
          {
            \\"code\\": \\"custom\\",
            \\"path\\": [
              \\"kibana\\",
              0,
              \\"base\\",
              0
            ],
            \\"message\\": \\"unknown global privilege \\\\\\"foo\\\\\\", must be one of [all,read]\\"
          }
        ]"
      `);
    });

    test(`doesn't allow Kibana reserved privileges`, () => {
      expect(() =>
        getPutPayloadSchema(() => basePrivilegeNamesMap).parse({
          kibana: [{ _reserved: ['customApplication1'], spaces: ['*'] }],
        })
      ).toThrowErrorMatchingInlineSnapshot(`
        "[
          {
            \\"code\\": \\"unrecognized_keys\\",
            \\"keys\\": [
              \\"_reserved\\"
            ],
            \\"path\\": [
              \\"kibana\\",
              0
            ],
            \\"message\\": \\"Unrecognized key: \\\\\\"_reserved\\\\\\"\\"
          },
          {
            \\"code\\": \\"custom\\",
            \\"message\\": \\"either [base] or [feature] is expected, but none of them specified\\",
            \\"path\\": [
              \\"kibana\\",
              0
            ]
          }
        ]"
      `);
    });

    test(`only allows one global entry`, () => {
      expect(() =>
        getPutPayloadSchema(() => basePrivilegeNamesMap).parse({
          kibana: [
            { feature: { foo: ['foo-privilege-1'] }, spaces: ['*'] },
            { feature: { bar: ['bar-privilege-1'] }, spaces: ['*'] },
          ],
        })
      ).toThrowErrorMatchingInlineSnapshot(`
        "[
          {
            \\"code\\": \\"custom\\",
            \\"message\\": \\"more than one privilege is applied to the following spaces: [*]\\",
            \\"path\\": [
              \\"kibana\\"
            ]
          }
        ]"
      `);
    });
  });

  describe('space', () => {
    test(`doesn't allow * in a space ID`, () => {
      expect(() =>
        getPutPayloadSchema(() => basePrivilegeNamesMap).parse({
          kibana: [{ spaces: ['foo-*'] }],
        })
      ).toThrowErrorMatchingInlineSnapshot(`
        "[
          {
            \\"origin\\": \\"string\\",
            \\"code\\": \\"invalid_format\\",
            \\"format\\": \\"regex\\",
            \\"pattern\\": \\"/^[a-z0-9_-]+$/\\",
            \\"path\\": [
              \\"kibana\\",
              0,
              \\"spaces\\",
              0
            ],
            \\"message\\": \\"must be lower case, a-z, 0-9, '_', and '-' are allowed\\"
          },
          {
            \\"code\\": \\"custom\\",
            \\"message\\": \\"either [base] or [feature] is expected, but none of them specified\\",
            \\"path\\": [
              \\"kibana\\",
              0
            ]
          }
        ]"
      `);
    });

    test(`can't assign space and global in same entry`, () => {
      expect(() =>
        getPutPayloadSchema(() => basePrivilegeNamesMap).parse({
          kibana: [{ spaces: ['*', 'foo-space'] }],
        })
      ).toThrowErrorMatchingInlineSnapshot(`
        "[
          {
            \\"origin\\": \\"string\\",
            \\"code\\": \\"invalid_format\\",
            \\"format\\": \\"regex\\",
            \\"pattern\\": \\"/^[a-z0-9_-]+$/\\",
            \\"path\\": [
              \\"kibana\\",
              0,
              \\"spaces\\",
              0
            ],
            \\"message\\": \\"must be lower case, a-z, 0-9, '_', and '-' are allowed\\"
          },
          {
            \\"code\\": \\"custom\\",
            \\"message\\": \\"either [base] or [feature] is expected, but none of them specified\\",
            \\"path\\": [
              \\"kibana\\",
              0
            ]
          }
        ]"
      `);
    });

    test(`only allows known Kibana space base privileges`, () => {
      expect(() =>
        getPutPayloadSchema(() => basePrivilegeNamesMap).parse({
          kibana: [{ base: ['foo'], spaces: ['foo-space'] }],
        })
      ).toThrowErrorMatchingInlineSnapshot(`
        "[
          {
            \\"code\\": \\"custom\\",
            \\"path\\": [
              \\"kibana\\",
              0,
              \\"base\\",
              0
            ],
            \\"message\\": \\"unknown space privilege \\\\\\"foo\\\\\\", must be one of [all,read]\\"
          }
        ]"
      `);
    });

    test(`only allows space to be in one entry`, () => {
      expect(() =>
        getPutPayloadSchema(() => basePrivilegeNamesMap).parse({
          kibana: [
            { feature: { foo: ['foo-privilege-1'] }, spaces: ['marketing'] },
            { feature: { bar: ['bar-privilege-1'] }, spaces: ['sales', 'marketing'] },
          ],
        })
      ).toThrowErrorMatchingInlineSnapshot(`
        "[
          {
            \\"code\\": \\"custom\\",
            \\"message\\": \\"more than one privilege is applied to the following spaces: [marketing]\\",
            \\"path\\": [
              \\"kibana\\"
            ]
          }
        ]"
      `);
    });

    test(`doesn't allow Kibana reserved privileges`, () => {
      expect(() =>
        getPutPayloadSchema(() => basePrivilegeNamesMap).parse({
          kibana: [{ _reserved: ['customApplication1'], spaces: ['marketing'] }],
        })
      ).toThrowErrorMatchingInlineSnapshot(`
        "[
          {
            \\"code\\": \\"unrecognized_keys\\",
            \\"keys\\": [
              \\"_reserved\\"
            ],
            \\"path\\": [
              \\"kibana\\",
              0
            ],
            \\"message\\": \\"Unrecognized key: \\\\\\"_reserved\\\\\\"\\"
          },
          {
            \\"code\\": \\"custom\\",
            \\"message\\": \\"either [base] or [feature] is expected, but none of them specified\\",
            \\"path\\": [
              \\"kibana\\",
              0
            ]
          }
        ]"
      `);
    });
  });

  test('allows empty role', () => {
    expect(getPutPayloadSchema(() => basePrivilegeNamesMap).parse({})).toMatchInlineSnapshot(`
      Object {
        "elasticsearch": Object {},
      }
    `);
  });

  test('if spaces is not specified, defaults to global', () => {
    expect(
      getPutPayloadSchema(() => basePrivilegeNamesMap).parse({
        kibana: [{ base: ['all'] }],
      })
    ).toMatchInlineSnapshot(`
      Object {
        "elasticsearch": Object {},
        "kibana": Array [
          Object {
            "base": Array [
              "all",
            ],
            "spaces": Array [
              "*",
            ],
          },
        ],
      }
    `);
  });

  test('allows base with empty array and feature in the same entry', () => {
    expect(
      getPutPayloadSchema(() => basePrivilegeNamesMap).parse({
        kibana: [{ base: [], feature: { foo: ['foo'] } }],
      })
    ).toMatchInlineSnapshot(`
      Object {
        "elasticsearch": Object {},
        "kibana": Array [
          Object {
            "base": Array [],
            "feature": Object {
              "foo": Array [
                "foo",
              ],
            },
            "spaces": Array [
              "*",
            ],
          },
        ],
      }
    `);
  });

  test('allows base and feature with empty object in the same entry', () => {
    expect(
      getPutPayloadSchema(() => basePrivilegeNamesMap).parse({
        kibana: [{ base: ['all'], feature: {} }],
      })
    ).toMatchInlineSnapshot(`
      Object {
        "elasticsearch": Object {},
        "kibana": Array [
          Object {
            "base": Array [
              "all",
            ],
            "feature": Object {},
            "spaces": Array [
              "*",
            ],
          },
        ],
      }
    `);
  });

  test('allows full set of fields', () => {
    expect(
      getPutPayloadSchema(() => basePrivilegeNamesMap).parse({
        metadata: {
          foo: 'test-metadata',
        },
        elasticsearch: {
          cluster: ['test-cluster-privilege'],
          indices: [
            {
              field_security: {
                grant: ['test-field-security-grant-1', 'test-field-security-grant-2'],
                except: ['test-field-security-except-1', 'test-field-security-except-2'],
              },
              names: ['test-index-name-1', 'test-index-name-2'],
              privileges: ['test-index-privilege-1', 'test-index-privilege-2'],
              query: `{ "match": { "title": "foo" } }`,
            },
          ],

          remote_indices: [
            {
              field_security: {
                grant: ['test-field-security-grant-1', 'test-field-security-grant-2'],
                except: ['test-field-security-except-1', 'test-field-security-except-2'],
              },
              clusters: ['test-cluster-name-1', 'test-cluster-name-2'],
              names: ['test-index-name-1', 'test-index-name-2'],
              privileges: ['test-index-privilege-1', 'test-index-privilege-2'],
              query: `{ "match": { "title": "foo" } }`,
            },
          ],

          run_as: ['test-run-as-1', 'test-run-as-2'],
        },
        kibana: [
          {
            base: ['all', 'read'],
            spaces: ['*'],
          },
          {
            base: ['all', 'read'],
            spaces: ['test-space-1', 'test-space-2'],
          },
          {
            feature: {
              foo: ['foo-privilege-1', 'foo-privilege-2'],
            },
            spaces: ['test-space-3'],
          },
        ],
      })
    ).toMatchInlineSnapshot(`
      Object {
        "elasticsearch": Object {
          "cluster": Array [
            "test-cluster-privilege",
          ],
          "indices": Array [
            Object {
              "field_security": Object {
                "except": Array [
                  "test-field-security-except-1",
                  "test-field-security-except-2",
                ],
                "grant": Array [
                  "test-field-security-grant-1",
                  "test-field-security-grant-2",
                ],
              },
              "names": Array [
                "test-index-name-1",
                "test-index-name-2",
              ],
              "privileges": Array [
                "test-index-privilege-1",
                "test-index-privilege-2",
              ],
              "query": "{ \\"match\\": { \\"title\\": \\"foo\\" } }",
            },
          ],
          "remote_indices": Array [
            Object {
              "clusters": Array [
                "test-cluster-name-1",
                "test-cluster-name-2",
              ],
              "field_security": Object {
                "except": Array [
                  "test-field-security-except-1",
                  "test-field-security-except-2",
                ],
                "grant": Array [
                  "test-field-security-grant-1",
                  "test-field-security-grant-2",
                ],
              },
              "names": Array [
                "test-index-name-1",
                "test-index-name-2",
              ],
              "privileges": Array [
                "test-index-privilege-1",
                "test-index-privilege-2",
              ],
              "query": "{ \\"match\\": { \\"title\\": \\"foo\\" } }",
            },
          ],
          "run_as": Array [
            "test-run-as-1",
            "test-run-as-2",
          ],
        },
        "kibana": Array [
          Object {
            "base": Array [
              "all",
              "read",
            ],
            "spaces": Array [
              "*",
            ],
          },
          Object {
            "base": Array [
              "all",
              "read",
            ],
            "spaces": Array [
              "test-space-1",
              "test-space-2",
            ],
          },
          Object {
            "feature": Object {
              "foo": Array [
                "foo-privilege-1",
                "foo-privilege-2",
              ],
            },
            "spaces": Array [
              "test-space-3",
            ],
          },
        ],
        "metadata": Object {
          "foo": "test-metadata",
        },
      }
    `);
  });

  test('passes through remote_indices when specified', () => {
    expect(
      getPutPayloadSchema(() => basePrivilegeNamesMap).parse({
        elasticsearch: {
          remote_indices: [
            {
              clusters: ['remote_cluster'],
              names: ['remote_index'],
              privileges: ['all'],
            },
          ],
        },
      })
    ).toMatchInlineSnapshot(`
      Object {
        "elasticsearch": Object {
          "remote_indices": Array [
            Object {
              "clusters": Array [
                "remote_cluster",
              ],
              "names": Array [
                "remote_index",
              ],
              "privileges": Array [
                "all",
              ],
            },
          ],
        },
      }
    `);
  });

  test('passes through remote_cluster when specified', () => {
    expect(
      getPutPayloadSchema(() => basePrivilegeNamesMap).parse({
        elasticsearch: {
          remote_cluster: [
            {
              privileges: ['monitor_enrich'],
              clusters: ['my_remote*'],
            },
          ],
        },
      })
    ).toMatchInlineSnapshot(`
      Object {
        "elasticsearch": Object {
          "remote_cluster": Array [
            Object {
              "clusters": Array [
                "my_remote*",
              ],
              "privileges": Array [
                "monitor_enrich",
              ],
            },
          ],
        },
      }
    `);
  });

  test('passes through global.data_source when specified', () => {
    expect(
      getPutPayloadSchema(() => basePrivilegeNamesMap).parse({
        elasticsearch: {
          global: {
            data_source: [
              {
                names: ['acme_*'],
                privileges: ['read', 'manage'],
              },
            ],
          },
        },
      })
    ).toMatchInlineSnapshot(`
      Object {
        "elasticsearch": Object {
          "global": Object {
            "data_source": Array [
              Object {
                "names": Array [
                  "acme_*",
                ],
                "privileges": Array [
                  "read",
                  "manage",
                ],
              },
            ],
          },
        },
      }
    `);
  });

  test(`doesn't allow unknown global.data_source privileges`, () => {
    expect(
      () =>
        getPutPayloadSchema(() => basePrivilegeNamesMap).parse({
          elasticsearch: {
            global: {
              data_source: [
                {
                  names: ['acme_*'],
                  privileges: ['unknown_privilege'],
                },
              ],
            },
          },
        })
      // todo not sure this makes sense
    ).toThrowErrorMatchingInlineSnapshot(`
      "[
        {
          \\"code\\": \\"invalid_value\\",
          \\"values\\": [
            \\"create\\",
            \\"read_metadata\\",
            \\"delete\\",
            \\"read\\",
            \\"manage\\"
          ],
          \\"path\\": [
            \\"elasticsearch\\",
            \\"global\\",
            \\"data_source\\",
            0,
            \\"privileges\\",
            0
          ],
          \\"message\\": \\"Invalid option: expected one of \\\\\\"create\\\\\\"|\\\\\\"read_metadata\\\\\\"|\\\\\\"delete\\\\\\"|\\\\\\"read\\\\\\"|\\\\\\"manage\\\\\\"\\"
        }
      ]"
    `);
  });

  test(`doesn't allow empty privilege for remote_cluster`, () => {
    expect(() =>
      getPutPayloadSchema(() => basePrivilegeNamesMap).parse({
        elasticsearch: {
          remote_cluster: [
            {
              privileges: [],
              clusters: ['cluster1'],
            },
          ],
        },
      })
    ).toThrowErrorMatchingInlineSnapshot(`
      "[
        {
          \\"origin\\": \\"array\\",
          \\"code\\": \\"too_small\\",
          \\"minimum\\": 1,
          \\"inclusive\\": true,
          \\"path\\": [
            \\"elasticsearch\\",
            \\"remote_cluster\\",
            0,
            \\"privileges\\"
          ],
          \\"message\\": \\"Too small: expected array to have >=1 items\\"
        }
      ]"
    `);
  });

  test(`doesn't allow empty clusters for remote_cluster`, () => {
    expect(() =>
      getPutPayloadSchema(() => basePrivilegeNamesMap).parse({
        elasticsearch: {
          remote_cluster: [
            {
              privileges: ['enrich_monitor'],
              clusters: [],
            },
          ],
        },
      })
    ).toThrowErrorMatchingInlineSnapshot(`
      "[
        {
          \\"origin\\": \\"array\\",
          \\"code\\": \\"too_small\\",
          \\"minimum\\": 1,
          \\"inclusive\\": true,
          \\"path\\": [
            \\"elasticsearch\\",
            \\"remote_cluster\\",
            0,
            \\"clusters\\"
          ],
          \\"message\\": \\"Too small: expected array to have >=1 items\\"
        }
      ]"
    `);
  });

  // This is important for backwards compatibility
  test('does not set default value for remote_indices/remote_cluster when not specified', () => {
    expect(getPutPayloadSchema(() => basePrivilegeNamesMap).parse({})).toMatchInlineSnapshot(`
      Object {
        "elasticsearch": Object {},
      }
    `);
  });
});

describe('validateKibanaPrivileges', () => {
  const fooFeature = new KibanaFeature({
    id: 'foo',
    name: 'Foo',
    privileges: {
      all: {
        requireAllSpaces: true,
        savedObject: {
          all: [],
          read: [],
        },
        ui: [],
      },
      read: {
        disabled: true,
        savedObject: {
          all: [],
          read: [],
        },
        ui: [],
      },
    },
    app: [],
    category: { id: 'foo', label: 'foo' },
  });

  test('allows valid privileges', () => {
    expect(
      validateKibanaPrivileges(
        [fooFeature],
        [
          {
            spaces: [ALL_SPACES_ID],
            base: [],
            feature: {
              foo: ['all'],
            },
          },
        ]
      ).validationErrors
    ).toEqual([]);
  });

  test('does not reject unknown features', () => {
    expect(
      validateKibanaPrivileges(
        [fooFeature],
        [
          {
            spaces: [ALL_SPACES_ID],
            base: [],
            feature: {
              foo: ['all'],
              bar: ['all'],
            },
          },
        ]
      ).validationErrors
    ).toEqual([]);
  });

  test('returns errors if requireAllSpaces: true and not all spaces specified', () => {
    expect(
      validateKibanaPrivileges(
        [fooFeature],
        [
          {
            spaces: ['foo-space'],
            base: [],
            feature: {
              foo: ['all'],
            },
          },
        ]
      ).validationErrors
    ).toEqual([
      `Feature privilege [foo.all] requires all spaces to be selected but received [foo-space]`,
    ]);
  });

  test('returns errors if disabled: true and privilege is specified', () => {
    expect(
      validateKibanaPrivileges(
        [fooFeature],
        [
          {
            spaces: [ALL_SPACES_ID],
            base: [],
            feature: {
              foo: ['read'],
            },
          },
        ]
      ).validationErrors
    ).toEqual([`Feature [foo] does not support privilege [read].`]);
  });

  test('returns multiple errors when necessary', () => {
    expect(
      validateKibanaPrivileges(
        [fooFeature],
        [
          {
            spaces: ['foo-space'],
            base: [],
            feature: {
              foo: ['all', 'read'],
            },
          },
        ]
      ).validationErrors
    ).toEqual([
      `Feature privilege [foo.all] requires all spaces to be selected but received [foo-space]`,
      `Feature [foo] does not support privilege [read].`,
    ]);
  });

  const fooSubFeature = new KibanaFeature({
    id: 'foo',
    name: 'Foo',
    privileges: {
      all: {
        savedObject: {
          all: [],
          read: [],
        },
        ui: [],
      },
      read: {
        disabled: true,
        savedObject: {
          all: [],
          read: [],
        },
        ui: [],
      },
    },
    subFeatures: [
      {
        name: 'Require All Spaces Enabled',
        requireAllSpaces: true,
        privilegeGroups: [
          {
            groupType: 'mutually_exclusive',
            privileges: [
              {
                id: 'test',
                name: 'foo',
                includeIn: 'none',
                ui: ['test-ui'],
                savedObject: {
                  all: [],
                  read: [],
                },
              },
            ],
          },
        ],
      },
    ],
    app: [],
    category: { id: 'foo', label: 'foo' },
  });

  test('returns no error when subfeature requireAllSpaces enabled and all spaces selected', () => {
    expect(
      validateKibanaPrivileges(
        [fooSubFeature],
        [
          {
            spaces: ['*'],
            base: [],
            feature: {
              foo: ['all', 'test'],
            },
          },
        ]
      ).validationErrors
    ).toEqual([]);
  });
  test('returns error when subfeature requireAllSpaces enabled but not all spaces selected', () => {
    expect(
      validateKibanaPrivileges(
        [fooSubFeature],
        [
          {
            spaces: ['foo-space'],
            base: [],
            feature: {
              foo: ['all', 'test'],
            },
          },
        ]
      ).validationErrors
    ).toEqual([
      'Sub-feature privilege [Foo - Require All Spaces Enabled] requires all spaces to be selected but received [foo-space]',
    ]);
  });
});
