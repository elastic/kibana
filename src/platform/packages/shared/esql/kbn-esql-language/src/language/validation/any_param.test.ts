/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ESQLVariableType } from '@kbn/esql-types';
import type { ESQLControlVariable } from '@kbn/esql-types';
import { isAnySupportedForVariable } from './any_param';
import { validateQuery } from './validation';

describe('isAnySupportedForVariable', () => {
  it.each([
    ['FROM a | WHERE host == ?v', '?v'],
    ['FROM a | WHERE ?v == host', '?v'],
    ['FROM a | WHERE host IN ("a", ?v)', '?v'],
    ['FROM a | WHERE MV_CONTAINS(?v, host)', '?v'],
    ['FROM a | WHERE MV_INTERSECTS(host, ?v)', '?v'],
    ['FROM a | WHERE ?v IS NULL', '?v'],
    ['FROM a | WHERE bytes > 10 AND (host == ?v OR os == "linux")', '?v'],
    ['FROM a | WHERE host == ?v | WHERE MV_CONTAINS(?v, tags)', '?v'],
    ['FROM a | FORK (WHERE host == ?v) (WHERE os == "linux")', '?v'],
    ['FROM a | WHERE host == "a"', '?v'],
    ['FROM a | WHERE host != ?other AND os == ?v', '?v'],
  ])('supports "Any" in %s', (query, variable) => {
    expect(isAnySupportedForVariable(query, variable)).toBe(true);
  });

  it.each([
    ['FROM a | WHERE host != ?v', '?v'],
    ['FROM a | WHERE NOT host == ?v', '?v'],
    ['FROM a | WHERE host NOT IN (?v)', '?v'],
    ['FROM a | WHERE bytes > ?v', '?v'],
    ['FROM a | WHERE (host == ?v) == false', '?v'],
    ['FROM a | WHERE host == ?v | EVAL same = host == ?v', '?v'],
    ['FROM a | EVAL x = CASE(host == ?v, 1, 0)', '?v'],
    ['FROM a | EVAL host == ?v', '?v'],
    ['FROM a | SORT host == ?v', '?v'],
    ['FROM a | STATS c = COUNT(*) WHERE host == ?v', '?v'],
    ['FROM a | LIMIT ?v', '?v'],
    ['FROM a | STATS c = COUNT(*) BY ??g', '??g'],
    ['FROM a | STATS BY host, ??g', '??g'],
    ['FROM a | STATS AVG(??g)', '??g'],
    ['FROM a | KEEP ??g', '??g'],
    ['FROM a | WHERE ??g == "a"', '??g'],
  ])('does not support "Any" in %s', (query, variable) => {
    expect(isAnySupportedForVariable(query, variable)).toBe(false);
  });
});

describe('"Any" validation warning', () => {
  const getAnyWarnings = async (query: string, variables: ESQLControlVariable[]) => {
    const { warnings } = await validateQuery(query, { getVariables: () => variables });
    return warnings.filter(({ code }) => code === 'anyParamUnsupported');
  };
  const host: ESQLControlVariable = {
    key: 'host',
    value: 'a',
    type: ESQLVariableType.VALUES,
    meta: { allowsAny: true },
  };

  it('warns on each use that does not support "Any", at the variable', async () => {
    const query = 'FROM a | WHERE name == ?host AND bytes > ?host | EVAL same = name == ?host';
    const warnings = await getAnyWarnings(query, [host]);

    expect(warnings.map(({ location }) => query.slice(location.min, location.max + 1))).toEqual([
      '?host',
      '?host',
    ]);
    expect(warnings.map(({ location }) => location.min)).toEqual([
      query.indexOf('bytes > ?host') + 'bytes > '.length,
      query.lastIndexOf('?host'),
    ]);
    expect(warnings[0].text).toBe(
      'The control for ?host can be cleared, but the query fails here when nothing is selected. Use ==, IN, MV_CONTAINS, or MV_INTERSECTS in a WHERE command, or turn off Make selection optional.'
    );
  });

  it('names only the multi-value functions and the plural switch for a multi-value variable', async () => {
    const [{ text }] = await getAnyWarnings('FROM a | WHERE name != ?host', [
      { ...host, type: ESQLVariableType.MULTI_VALUES },
    ]);

    expect(text).toBe(
      'The control for ?host can be cleared, but the query fails here when nothing is selected. Use MV_CONTAINS or MV_INTERSECTS in a WHERE command, or turn off Make selections optional.'
    );
  });

  it('does not warn when every use supports "Any"', async () => {
    expect(
      await getAnyWarnings('FROM a | WHERE name == ?host | STATS c = COUNT(*) BY name', [host])
    ).toEqual([]);
  });

  it('does not warn for a variable whose control does not allow "Any"', async () => {
    expect(await getAnyWarnings('FROM a | WHERE bytes > ?host', [{ ...host, meta: {} }])).toEqual(
      []
    );
  });
});
