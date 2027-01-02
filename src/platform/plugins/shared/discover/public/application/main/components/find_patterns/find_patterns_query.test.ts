/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getCategorizeField } from '@kbn/esql-utils';
import { getMatchingMessagesQuery, findPatterns } from './find_patterns_query';

describe('findPatterns', () => {
  it('keeps the original LIMIT before MATCH', () => {
    const source = 'FROM logs-* | LIMIT 10 // selected sample';
    const query = getMatchingMessagesQuery(
      findPatterns(source, 'log text'),
      'log text',
      '.*?payment.+?failed.*?'
    );
    expect(query).toContain(source + '\n  | WHERE MATCH(');
  });

  it('highlights MATCH results in a separate stage before the ordered comparison', () => {
    const source = 'FROM logs';
    const query = getMatchingMessagesQuery(
      findPatterns(source, 'message'),
      'message',
      '.*?error.*?'
    );
    const stages = query?.split('\n  | ') ?? [];
    const highlighted = stages.at(-1)?.replace('DROP ', '');
    expect(stages).toEqual([
      source,
      expect.stringMatching(/^WHERE MATCH\(/),
      expect.stringContaining(`EVAL ${highlighted} = TOP_SNIPPETS(message,`),
      expect.stringContaining(`WHERE TO_LOWER(${highlighted}) LIKE TO_LOWER(TOP_SNIPPETS(`),
      `DROP ${highlighted}`,
    ]);
  });

  it('defaults grouping to approximation when the source has only an unrelated setting', () => {
    const header = '/* 🔎 */ SET unmapped_fields = "nullify";\n';
    const pipeline = 'FROM logs-* | LIMIT 10';
    const grouped = findPatterns(header + pipeline, 'message', undefined, true);
    expect(grouped).toContain(header + 'SET approximation = true; // Find patterns\n' + pipeline);
    expect(getMatchingMessagesQuery(grouped, 'message', '.*')).toBe(
      header + pipeline + '\n  | WHERE message IS NOT NULL'
    );
  });

  it.each(['SET approximation = false;', 'SET approximation = { "rows": 1000 };'])(
    'preserves %s for both grouping and drilldown',
    (setting) => {
      const source = setting + '\nFROM logs-* | LIMIT 10';
      const grouped = findPatterns(source, 'message', undefined, true);
      expect(grouped).toBe(findPatterns(source, 'message'));
      expect(getMatchingMessagesQuery(grouped, 'message', '.*')).toBe(
        source + '\n  | WHERE message IS NOT NULL'
      );
    }
  );

  it('removes only the generated sparkline when drilling back into the original pipeline', () => {
    const source = 'FROM logs-* | WHERE message IS NOT NULL | LIMIT 20';
    const grouped = findPatterns(source, 'message', 'log.event-time');
    expect(grouped).toContain(
      'sparkline = SPARKLINE(COUNT(*), log.`event-time`, 40, ?_tstart, ?_tend)'
    );
    expect(getMatchingMessagesQuery(grouped, 'message', '.*?error.*?')).toContain(
      source + '\n  | WHERE MATCH('
    );
    expect(
      getMatchingMessagesQuery(grouped.replace('40,', '10,'), 'message', 'error')
    ).toBeUndefined();
  });

  it('escapes a dotted field name in the runtime MATCH', () => {
    const grouped = findPatterns('FROM logs', 'log.my-field');
    const [field] = getCategorizeField(grouped);
    expect(getMatchingMessagesQuery(grouped, field, '.*?error.*?')).toContain(
      'WHERE MATCH(TO_TEXT(TO_STRING(log.`my-field`)), "error"'
    );
  });

  it('quotes literal category punctuation and backslashes as ES|QL string values', () => {
    const pattern = String.raw`.*?\[log\\path\.\*\?\].+?@"host".*?`;
    const query = getMatchingMessagesQuery(
      findPatterns('FROM logs', 'message'),
      'message',
      pattern
    );
    expect(query).toContain(
      String.raw`MATCH(TO_TEXT(TO_STRING(message)), "[log\\path.*?] @\"host\""`
    );
    expect(query).toContain(
      String.raw`LIKE TO_LOWER(TOP_SNIPPETS("*[log\\\\path.\\*\\?]*@\"host\"*"`
    );
  });

  it('matches non-null messages for a category without terms', () => {
    expect(getMatchingMessagesQuery(findPatterns('FROM logs', 'message'), 'message', '.*')).toBe(
      'FROM logs\n  | WHERE message IS NOT NULL'
    );
  });

  it('leaves other pattern queries to the existing cell action', () => {
    expect(
      getMatchingMessagesQuery('FROM logs | STATS BY CATEGORIZE(other)', 'other', 'error')
    ).toBeUndefined();
  });
});
