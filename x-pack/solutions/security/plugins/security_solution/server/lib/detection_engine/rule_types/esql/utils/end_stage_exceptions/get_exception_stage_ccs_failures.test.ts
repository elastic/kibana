/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntriesArray } from '@kbn/securitysolution-io-ts-list-types';
import { getExceptionListItemSchemaMock } from '@kbn/lists-plugin/common/schemas/response/exception_list_item_schema.mock';

import { getExceptionStageCcsFailures } from './get_exception_stage_ccs_failures';
import type { EndStageFunction, ExceptionFunctionUsage } from './types';

const usage = (fn: EndStageFunction, itemId: string, field = 'risk'): ExceptionFunctionUsage => {
  const item = getExceptionListItemSchemaMock({
    item_id: itemId,
    name: `name of ${itemId}`,
    list_id: 'list',
    entries: [{ field, operator: 'included', type: 'match', value: 'low' }] as EntriesArray,
  });
  return { function: fn, entry: item.entries[0], item };
};

const unknown = (className: string) => ({
  shard: -1,
  index: null,
  reason: {
    type: 'illegal_argument_exception',
    reason: `Unknown NamedWriteable [org.elasticsearch.xpack.esql.core.expression.Expression][${className}]`,
  },
});

const failedCluster = (...failures: Array<ReturnType<typeof unknown>>) => ({
  status: 'skipped',
  failures,
});

const withoutExceptions = 'FROM logs-* | EVAL risk = "low"';

describe('getExceptionStageCcsFailures', () => {
  it('attributes to the exceptions a cluster that does not know the function that they call', () => {
    const usages = [usage('MV_CONTAINS', 'a'), usage('MV_LIKE', 'b')];

    const { failures, remainingDetails } = getExceptionStageCcsFailures({
      details: { remote: failedCluster(unknown('MvContains')) },
      usages,
      ruleQuery: withoutExceptions,
    });

    expect(failures).toEqual([
      { cluster: 'remote', functions: ['MV_CONTAINS'], usages: [usages[0]] },
    ]);
    expect(remainingDetails).toEqual({});
  });

  it.each([
    ['MV_CONTAINS', 'MvContains'],
    ['MV_INTERSECTS', 'MvIntersects'],
    ['MV_LIKE', 'MvLike'],
    ['MV_IN_RANGE', 'MvInRange'],
  ] as const)('recognizes %s by the name %s', (fn, className) => {
    const { failures } = getExceptionStageCcsFailures({
      details: { remote: failedCluster(unknown(className)) },
      usages: [usage(fn, 'a')],
      ruleQuery: withoutExceptions,
    });

    expect(failures.map(({ functions }) => functions)).toEqual([[fn]]);
  });

  it('does not attribute a function that the exceptions do not call, because the rule query can call it', () => {
    const details = { remote: failedCluster(unknown('MvLike')) };

    const { failures, remainingDetails } = getExceptionStageCcsFailures({
      details,
      usages: [usage('MV_CONTAINS', 'a')],
      ruleQuery: 'FROM logs-* | WHERE MV_LIKE(name, "a*")',
    });

    expect(failures).toEqual([]);
    expect(remainingDetails).toEqual(details);
  });

  it('does not attribute a function that the exceptions and the rule query both call, in any letter case', () => {
    const details = { remote: failedCluster(unknown('MvContains')) };

    const { failures, remainingDetails } = getExceptionStageCcsFailures({
      details,
      usages: [usage('MV_CONTAINS', 'a')],
      ruleQuery: 'FROM logs-* | WHERE mv_contains (tags, "a")',
    });

    expect(failures).toEqual([]);
    expect(remainingDetails).toEqual(details);
  });

  it('does not take a column named like a function for a call of it', () => {
    const { failures } = getExceptionStageCcsFailures({
      details: { remote: failedCluster(unknown('MvContains')) },
      usages: [usage('MV_CONTAINS', 'a')],
      ruleQuery: 'FROM logs-* | KEEP MV_CONTAINS_FLAG',
    });

    expect(failures).toHaveLength(1);
  });

  it('attributes the function of the exceptions and leaves the other one, when the error names both', () => {
    const usages = [usage('MV_CONTAINS', 'a')];

    const { failures, remainingDetails } = getExceptionStageCcsFailures({
      details: { remote: failedCluster(unknown('MvLike'), unknown('MvContains')) },
      usages,
      ruleQuery: 'FROM logs-* | WHERE MV_LIKE(name, "a*")',
    });

    expect(failures).toEqual([{ cluster: 'remote', functions: ['MV_CONTAINS'], usages }]);
    expect(remainingDetails).toEqual({ remote: failedCluster(unknown('MvLike')) });
  });

  it('lists the functions of one cluster in a fixed order, with the usages that need them', () => {
    const usages = [usage('MV_LIKE', 'a'), usage('MV_CONTAINS', 'b'), usage('MV_CONTAINS', 'c')];

    const { failures } = getExceptionStageCcsFailures({
      details: { remote: failedCluster(unknown('MvLike'), unknown('MvContains')) },
      usages,
      ruleQuery: withoutExceptions,
    });

    expect(failures).toEqual([
      { cluster: 'remote', functions: ['MV_CONTAINS', 'MV_LIKE'], usages },
    ]);
  });

  it('reports each cluster on its own', () => {
    const usages = [usage('MV_CONTAINS', 'a'), usage('MV_LIKE', 'b')];

    const { failures } = getExceptionStageCcsFailures({
      details: {
        one: failedCluster(unknown('MvContains')),
        two: failedCluster(unknown('MvLike')),
      },
      usages,
      ruleQuery: withoutExceptions,
    });

    expect(failures).toEqual([
      { cluster: 'one', functions: ['MV_CONTAINS'], usages: [usages[0]] },
      { cluster: 'two', functions: ['MV_LIKE'], usages: [usages[1]] },
    ]);
  });

  it('leaves the failures of other causes to the generic warning', () => {
    const shardFailure = {
      shard: 0,
      index: 'logs-1',
      reason: { type: 'script_exception', reason: 'runtime error' },
    };
    const details = { '(local)': { status: 'partial', failures: [shardFailure] } };

    const { failures, remainingDetails } = getExceptionStageCcsFailures({
      details,
      usages: [usage('MV_CONTAINS', 'a')],
      ruleQuery: withoutExceptions,
    });

    expect(failures).toEqual([]);
    expect(remainingDetails).toEqual(details);
  });

  it('attributes nothing when no exception calls a function', () => {
    const details = { remote: failedCluster(unknown('MvContains')) };

    const { failures, remainingDetails } = getExceptionStageCcsFailures({
      details,
      usages: [],
      ruleQuery: withoutExceptions,
    });

    expect(failures).toEqual([]);
    expect(remainingDetails).toEqual(details);
  });

  it('returns nothing for a response without cluster details or without failures', () => {
    expect(
      getExceptionStageCcsFailures({
        details: undefined,
        usages: [usage('MV_CONTAINS', 'a')],
        ruleQuery: withoutExceptions,
      })
    ).toEqual({ failures: [], remainingDetails: {} });
    expect(
      getExceptionStageCcsFailures({
        details: { '(local)': { status: 'successful' } },
        usages: [usage('MV_CONTAINS', 'a')],
        ruleQuery: withoutExceptions,
      })
    ).toEqual({ failures: [], remainingDetails: {} });
  });
});
