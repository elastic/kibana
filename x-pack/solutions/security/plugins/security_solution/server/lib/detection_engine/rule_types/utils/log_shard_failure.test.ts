/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ruleExecutionLogMock } from '../../rule_monitoring/mocks';
import { logShardFailures } from './log_shard_failure';
import { createSearchAfterReturnType, didSearchComplete } from './utils';

describe('logShardFailures', () => {
  const shardFailures = [
    {
      shard: 0,
      index: 'red-index',
      node: 'node-1',
      reason: { type: 'no_shard_available_action_exception', reason: 'no active shard copy' },
    },
  ];
  const ruleExecutionLogger = ruleExecutionLogMock.forExecutors.create();

  it('fails a sequence query without leaving the window uncovered', () => {
    const result = createSearchAfterReturnType();

    logShardFailures(true, shardFailures, result, ruleExecutionLogger);

    expect(result.errors).toEqual([expect.stringContaining('no active shard copy')]);
    expect(result.nonGapErrors).toEqual(result.errors);
    expect(didSearchComplete(result)).toEqual(true);
  });

  it('warns for a non-sequence query', () => {
    const result = createSearchAfterReturnType();

    logShardFailures(false, shardFailures, result, ruleExecutionLogger);

    expect(result.errors).toEqual([]);
    expect(result.warningMessages).toEqual([expect.stringContaining('no active shard copy')]);
  });
});
