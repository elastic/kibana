/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntriesArray } from '@kbn/securitysolution-io-ts-list-types';
import { getExceptionListItemSchemaMock } from '@kbn/lists-plugin/common/schemas/response/exception_list_item_schema.mock';

import { createSearchAfterReturnType } from '../../../utils/utils';
import { reportClusterFailures } from './report_cluster_failures';
import type { EsqlTable } from '../../esql_request';
import type { ExceptionFunctionUsage } from './types';

const computedItem = getExceptionListItemSchemaMock({
  item_id: 'computed',
  name: 'computed',
  list_id: 'list',
  entries: [{ field: 'risk', operator: 'included', type: 'match', value: 'low' }] as EntriesArray,
});

const usages: ExceptionFunctionUsage[] = [
  { function: 'MV_CONTAINS', entry: computedItem.entries[0], item: computedItem },
];

const unknownMvContains = {
  shard: -1,
  index: null,
  reason: {
    type: 'illegal_argument_exception',
    reason:
      'Unknown NamedWriteable [org.elasticsearch.xpack.esql.core.expression.Expression][MvContains]',
  },
};
const scriptFailure = {
  shard: 0,
  index: 'logs-1',
  reason: { type: 'script_exception', reason: 'runtime error' },
};

const responseWith = (details: NonNullable<EsqlTable['_clusters']>['details']): EsqlTable => ({
  columns: [],
  values: [],
  _clusters: { details },
});

describe('reportClusterFailures', () => {
  const ruleQuery = 'FROM logs-*,remote:logs-* | EVAL risk = "low"';

  it('adds the warning for the exceptions, and none from the generic message, for a cluster that does not know their function', () => {
    const result = createSearchAfterReturnType();

    reportClusterFailures({
      response: responseWith({ remote: { failures: [unknownMvContains] } }),
      result,
      usages,
      ruleQuery,
      isRuleAggregating: false,
      reportedClusters: new Set(),
    });

    expect(result.warningMessages).toHaveLength(1);
    expect(result.warningMessages[0]).toContain('The rule skipped the cluster "remote".');
    expect(result.warningMessages[0]).toContain('- "computed" (Item ID: computed, List ID: list):');
    expect(result.warningMessages[0]).toContain('risk is "low": needs MV_CONTAINS.');
  });

  it('adds both warnings when the cluster also fails for another cause', () => {
    const result = createSearchAfterReturnType();

    reportClusterFailures({
      response: responseWith({ remote: { failures: [unknownMvContains, scriptFailure] } }),
      result,
      usages,
      ruleQuery,
      isRuleAggregating: false,
      reportedClusters: new Set(),
    });

    expect(result.warningMessages).toHaveLength(2);
    expect(result.warningMessages[0]).toContain('needs MV_CONTAINS.');
    expect(result.warningMessages[1]).toContain(JSON.stringify([scriptFailure]));
    expect(result.warningMessages[1]).not.toContain('MvContains');
  });

  it('names a cluster once for the execution, also when a later search reports it again', () => {
    const result = createSearchAfterReturnType();
    const reportedClusters = new Set<string>();
    const response = responseWith({ remote: { failures: [unknownMvContains] } });

    reportClusterFailures({
      response,
      result,
      usages,
      ruleQuery,
      isRuleAggregating: false,
      reportedClusters,
    });
    reportClusterFailures({
      response,
      result,
      usages,
      ruleQuery,
      isRuleAggregating: false,
      reportedClusters,
    });

    expect(result.warningMessages).toHaveLength(1);
  });

  it('leaves the generic warning for the failure when no exception calls a function', () => {
    const result = createSearchAfterReturnType();

    reportClusterFailures({
      response: responseWith({ remote: { failures: [unknownMvContains] } }),
      result,
      usages: [],
      ruleQuery,
      isRuleAggregating: false,
      reportedClusters: new Set(),
    });

    expect(result.warningMessages).toHaveLength(1);
    expect(result.warningMessages[0]).toContain(
      'The ES|QL event query was only executed on the available shards'
    );
    expect(result.warningMessages[0]).toContain('MvContains');
  });

  it('adds no warning for a response without failures', () => {
    const result = createSearchAfterReturnType();

    reportClusterFailures({
      response: { columns: [], values: [] },
      result,
      usages,
      ruleQuery,
      isRuleAggregating: false,
      reportedClusters: new Set(),
    });

    expect(result.warningMessages).toEqual([]);
  });

  it('leaves the generic warning for the failure of an aggregating rule', () => {
    const result = createSearchAfterReturnType();

    reportClusterFailures({
      response: responseWith({ remote: { failures: [unknownMvContains] } }),
      result,
      usages,
      ruleQuery,
      isRuleAggregating: true,
      reportedClusters: new Set(),
    });

    expect(result.warningMessages).toHaveLength(1);
    expect(result.warningMessages[0]).toContain(
      'The ES|QL event query was only executed on the available shards'
    );
  });
});
