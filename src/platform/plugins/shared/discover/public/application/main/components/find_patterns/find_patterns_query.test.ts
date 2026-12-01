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
  it('filters the original pipeline by the ordered category regex', () => {
    const source = 'FROM logs-* | LIMIT 10 // selected sample';
    const grouped = findPatterns(source, 'log text');
    expect(getMatchingMessagesQuery(grouped, 'log text', '.*?payment.+?failed.*?')).toBe(
      source + '\n  | WHERE `log text` RLIKE ".*payment.+failed.*"'
    );
  });

  it('removes the generated sparkline when drilling back into the original pipeline', () => {
    const source = 'FROM logs-* | WHERE message IS NOT NULL | LIMIT 20';
    const grouped = findPatterns(source, 'message', 'log.event-time');
    expect(grouped).toContain(
      'sparkline = SPARKLINE(COUNT(*), log.`event-time`, 40, ?_tstart, ?_tend)'
    );
    expect(getMatchingMessagesQuery(grouped, 'message', '.*?error.*?')).toBe(
      source + '\n  | WHERE message RLIKE ".*error.*"'
    );
    expect(
      getMatchingMessagesQuery(grouped.replace('40,', '10,'), 'message', 'error')
    ).toBeUndefined();
  });

  it('drills into the generated grouping for a dotted field with a quoted segment', () => {
    const source = 'FROM logs | LIMIT 10';
    const grouped = findPatterns(source, 'log.my-field');
    const [field] = getCategorizeField(grouped);
    expect(getMatchingMessagesQuery(grouped, field, '.*?error.*?')).toBe(
      source + '\n  | WHERE log.`my-field` RLIKE ".*error.*"'
    );
  });

  it('preserves literal regex characters and escapes Lucene and ES|QL special characters', () => {
    const source = 'FROM logs';
    const grouped = findPatterns(source, 'message');
    const pattern = String.raw`.*?service\.name.+?@"host".*?`;
    expect(getMatchingMessagesQuery(grouped, 'message', pattern)).toBe(
      source + '\n' + String.raw`  | WHERE message RLIKE ".*service\\.name.+\\@\\\"host\\\".*"`
    );
  });

  it('preserves literal brackets, backslashes, and wildcard punctuation within a token', () => {
    const source = 'FROM logs';
    const grouped = findPatterns(source, 'message');
    const pattern = String.raw`.*?\[log\\path\.\*\?\].+?failed.*?`;
    expect(getMatchingMessagesQuery(grouped, 'message', pattern)).toBe(
      source + '\n' + String.raw`  | WHERE message RLIKE ".*\\[log\\\\path\\.\\*\\?\\].+failed.*"`
    );
  });

  it('leaves other pattern queries to the existing cell action', () => {
    expect(
      getMatchingMessagesQuery('FROM logs | STATS BY CATEGORIZE(other)', 'other', 'error')
    ).toBeUndefined();
  });
});
