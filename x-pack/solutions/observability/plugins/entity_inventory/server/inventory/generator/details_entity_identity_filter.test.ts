/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import { buildDetailsEntityIdentityFilter } from './details_entity_identity_filter';

const parsesInWhere = (filter: string): boolean =>
  Parser.parse(`FROM x | WHERE ${filter}`).errors.length === 0;

const DEPLOYMENT_FIELDS = ['kubernetes.namespace', 'kubernetes.deployment.name'];
const HOST_FIELDS = ['host.id', 'host.name'];
const HOSTILE_VALUE = '" OR true | DROP x //';

const checkoutDeployment = {
  'kubernetes.namespace': 'default',
  'kubernetes.deployment.name': 'checkout',
};
const cartDeployment = { 'kubernetes.namespace': 'shop', 'kubernetes.deployment.name': 'cart' };

const checkoutDeploymentMatch =
  '`kubernetes.namespace` == ?id_0_0 AND `kubernetes.deployment.name` == ?id_0_1';
const checkoutDeploymentParams = [{ id_0_0: 'default' }, { id_0_1: 'checkout' }];

describe('buildDetailsEntityIdentityFilter', () => {
  it('matches one entity on every field of a composed identity', () => {
    const result = buildDetailsEntityIdentityFilter(DEPLOYMENT_FIELDS, [checkoutDeployment]);

    expect(result).toEqual({
      filter: `((${checkoutDeploymentMatch}))`,
      params: checkoutDeploymentParams,
    });
    expect(parsesInWhere(result.filter)).toBe(true);
  });

  it('joins entities with OR and numbers parameters by entity and field position', () => {
    const result = buildDetailsEntityIdentityFilter(DEPLOYMENT_FIELDS, [
      checkoutDeployment,
      cartDeployment,
    ]);

    expect(result).toEqual({
      filter: `((${checkoutDeploymentMatch}) OR (\`kubernetes.namespace\` == ?id_1_0 AND \`kubernetes.deployment.name\` == ?id_1_1))`,
      params: [...checkoutDeploymentParams, { id_1_0: 'shop' }, { id_1_1: 'cart' }],
    });
    expect(parsesInWhere(result.filter)).toBe(true);
  });

  it('writes IS NULL with no parameter for a null field and for a missing one', () => {
    const result = buildDetailsEntityIdentityFilter(HOST_FIELDS, [
      { 'host.id': null, 'host.name': 'web-1' },
      { 'host.id': 'abc' },
    ]);

    expect(result).toEqual({
      filter:
        '((`host.id` IS NULL AND `host.name` == ?id_0_1) OR (`host.id` == ?id_1_0 AND `host.name` IS NULL))',
      params: [{ id_0_1: 'web-1' }, { id_1_0: 'abc' }],
    });
    expect(parsesInWhere(result.filter)).toBe(true);
  });

  it('follows the grouping field order, not the order of the entity keys', () => {
    const { filter } = buildDetailsEntityIdentityFilter(['a', 'b'], [{ b: 'second', a: 'first' }]);

    expect(filter).toBe('((`a` == ?id_0_0 AND `b` == ?id_0_1))');
  });

  it('passes numbers and booleans through as parameters', () => {
    expect(buildDetailsEntityIdentityFilter(['a', 'b'], [{ a: 7, b: false }]).params).toEqual([
      { id_0_0: 7 },
      { id_0_1: false },
    ]);
  });

  it('keeps a hostile value out of the query text', () => {
    const result = buildDetailsEntityIdentityFilter(
      ['host.name'],
      [{ 'host.name': HOSTILE_VALUE }]
    );

    expect(result.filter).toBe('((`host.name` == ?id_0_0))');
    expect(result.filter).not.toContain(HOSTILE_VALUE);
    expect(result.params).toEqual([{ id_0_0: HOSTILE_VALUE }]);
  });

  it('quotes a field name with a backtick', () => {
    const { filter } = buildDetailsEntityIdentityFilter(['we`ird'], [{ 'we`ird': 'x' }]);

    expect(filter).toBe('((`we``ird` == ?id_0_0))');
    expect(parsesInWhere(filter)).toBe(true);
  });

  it('reads a grouping field named like an Object.prototype member only from the entity itself', () => {
    const { filter, params } = buildDetailsEntityIdentityFilter(['constructor', 'toString'], [{}]);

    expect(filter).toBe('((`constructor` IS NULL AND `toString` IS NULL))');
    expect(params).toEqual([]);
  });
});
