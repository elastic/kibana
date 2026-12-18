/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ESQLVariableType } from '@kbn/esql-types';
import { getComparableCategorizeColumn } from './comparison_query_eligibility';

const stats = 'STATS count = COUNT(*) BY Pattern = CATEGORIZE(message)';
const variableStats = 'STATS count = COUNT(*) BY Pattern = CATEGORIZE(??field)';
const context = {
  timeFieldName: 'event_time',
  esqlVariables: [{ key: 'field', type: ESQLVariableType.FIELDS, value: 'message' }],
};

describe('getComparableCategorizeColumn', () => {
  it.each([
    ['FROM logs | STATS count = COUNT(*) BY CATEGORIZE(message)', 'CATEGORIZE(message)'],
    [
      `FROM logs | WHERE @timestamp <= ?_tend AND @timestamp > ?_tstart
      | SAMPLE .001
      | STATS Count = COUNT(*) / .001, Sparkline = SPARKLINE(COUNT(*), @timestamp, 40, ?_tstart, ?_tend)
        BY Pattern = CATEGORIZE(message)
      | SORT Count DESC`,
      'Pattern',
    ],
    [`FROM logs | ${stats} | SAMPLE 0.1`, 'Pattern'],
    [`FROM logs | ${stats} | EVAL other = "x"`, 'Pattern'],
    [`FROM logs | INLINE STATS total = COUNT(*) | ${stats}`, 'Pattern'],
    [`FROM logs | KEEP message, event_time, host | DROP host | ${stats}`, 'Pattern'],
    [`FROM logs | EVAL @timestamp = NOW() | ${stats}`, 'Pattern'],
    [`FROM logs | RENAME raw AS message | ${stats}`, 'Pattern'],
    [`FROM logs | EVAL message = raw | ${stats}`, 'Pattern'],
    [`FROM logs | ${variableStats}`, 'Pattern'],
  ])('returns the visible pattern column for %s', (query, expected) => {
    expect(getComparableCategorizeColumn(query, context)).toBe(expected);
  });

  it.each([
    'FROM logs | STATS count = COUNT(*)',
    `FROM logs | ${stats}, host`,
    `FROM logs | ${stats}, host | DROP host`,
    `FROM logs | ${stats} | EVAL Pattern = "other"`,
    `FROM logs | ${stats} | EVAL Pattern = CONCAT(Pattern, " x")`,
    `FROM logs | ${stats} | RENAME count AS Pattern`,
    `FROM logs | SAMPLE .1 | WHERE host IS NOT NULL | ${stats}`,
    `FROM logs | ${stats} | STATS total = SUM(count) BY Pattern`,
    `FROM logs | MV_EXPAND tags | ${stats}`,
    `FROM logs | LOOKUP JOIN hosts ON host | ${stats}`,
    `FROM logs | LIMIT 10 | ${stats}`,
    'FROM logs | STATS count = COUNT(*) WHERE level == "error" BY CATEGORIZE(message)',
    'FROM logs | STATS count = COUNT(*) BY CATEGORIZE(TO_LOWER(message))',
    `FROM logs | EVAL message = TO_LOWER(raw) | ${stats}`,
    `FROM logs | GROK raw "%{WORD:message}" | ${stats}`,
    `FROM logs | DISSECT raw "%{message} %{rest}" | ${stats}`,
    `FROM logs | INLINE STATS message = MAX(raw) | ${stats}`,
    `FROM logs | EVAL event_time = NOW() | ${stats}`,
    `FROM logs | RENAME other_time AS event_time | ${stats}`,
    `FROM logs | INLINE STATS event_time = MAX(event_time) | ${stats}`,
    `FROM logs | EVAL message = TO_LOWER(raw) | ${variableStats}`,
  ])('hides Compare for %s', (query) => {
    expect(getComparableCategorizeColumn(query, context)).toBeUndefined();
  });

  it('requires a field parameter to resolve to a string', () => {
    const query = `FROM logs | ${variableStats}`;
    expect(getComparableCategorizeColumn(query)).toBeUndefined();
    expect(
      getComparableCategorizeColumn(query, {
        esqlVariables: [{ key: 'field', type: ESQLVariableType.VALUES, value: 42 }],
      })
    ).toBeUndefined();
  });
});
