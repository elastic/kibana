/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiPrivileges } from '../api_privileges';
import {
  REGISTRY_EXTENDED_PRIVILEGES,
  collectGatedPrivileges,
  collectGatedTypes,
  flattenPrivilegeLeaves,
  hasPrivilege,
  resolveTypeAccess,
} from './type_privileges';

const def = { display_name: 'x', description: 'y' };

describe('type privileges', () => {
  it('reports the privileges named by the shipped registry', () => {
    expect(REGISTRY_EXTENDED_PRIVILEGES).toEqual([
      'manage_searchInferenceEndpoints',
      'ml:canCreateJob',
    ]);
  });

  it('flattens nested sets to leaf names', () => {
    expect(
      flattenPrivilegeLeaves({ anyRequired: ['a', { allOf: ['b', 'c'] }], allRequired: ['d'] })
    ).toEqual(['a', 'b', 'c', 'd']);
  });

  it('evaluates strings and sets, failing closed on unknown names', () => {
    expect(hasPrivilege('a', { a: true })).toBe(true);
    expect(hasPrivilege('a', {})).toBe(false);
    expect(hasPrivilege('a', undefined)).toBe(false);
    expect(hasPrivilege({ anyRequired: ['a', 'b'] }, { b: true })).toBe(true);
    expect(hasPrivilege({ anyRequired: ['a', { allOf: ['b', 'c'] }] }, { b: true })).toBe(false);
    expect(hasPrivilege({ allRequired: ['a', { anyOf: ['b', 'c'] }] }, { a: true, c: true })).toBe(
      true
    );
    expect(
      hasPrivilege({ anyRequired: ['a'], allRequired: ['b'] }, { a: true, b: false })
    ).toBe(false);
    expect(hasPrivilege({}, { a: true })).toBe(false);
  });

  it('collects gated types and the deduped privilege union', () => {
    const gated = collectGatedTypes({
      ns: {
        pretty_name: 'n',
        icon: 'bell',
        types: {
          one: { ...def, visible_with_privilege: 'a' },
          two: { ...def, visible_with_privilege: { anyRequired: ['a', 'b'] } },
          open: def,
        },
      },
    });
    expect(gated.map(({ type }) => type)).toEqual(['one', 'two']);
    expect(collectGatedPrivileges(gated)).toEqual(['a', 'b']);
  });

  it('rejects a type that names the routes required privilege', () => {
    expect(() =>
      collectGatedPrivileges([
        { namespace: 'ns', type: 't', privilege: apiPrivileges.readNotifications },
      ])
    ).toThrow(/cannot name/);
  });

  it('splits gated types by what the caller holds', () => {
    const gated = [
      { namespace: 'ns', type: 'one', privilege: 'a' },
      { namespace: 'ns', type: 'two', privilege: 'b' },
    ];
    expect(resolveTypeAccess({ a: true, b: false }, gated)).toEqual({
      visible: [{ namespace: 'ns', type: 'one' }],
      hidden: [{ namespace: 'ns', type: 'two' }],
    });
  });
});
