/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { compileCountEvidenceQuery, compileEvidenceQuery } from './compile_known_failure_query';
import { parseEvidenceQuery } from './parse_evidence_query';

const FROM_MS = Date.parse('2026-12-01T10:00:00.000Z');
const TO_MS = Date.parse('2026-12-01T10:30:00.000Z');
const TIME_RANGE =
  'WHERE @timestamp >= "2026-12-01T10:00:00.000Z" AND @timestamp < "2026-12-01T10:30:00.000Z"';

const evidenceOf = (esql: string, cpsEnabled = false) =>
  compileEvidenceQuery({ esql, from: FROM_MS, to: TO_MS, cpsEnabled });

describe('parseEvidenceQuery', () => {
  it('cuts a lines query to its population and returns the fields the indicator chose', () => {
    const query = evidenceOf(
      'FROM logs-* | WHERE MATCH_PHRASE(message, "boom") | KEEP @timestamp, message, host.name'
    );

    expect(parseEvidenceQuery(query)).toEqual({
      population: `FROM logs-* | WHERE MATCH_PHRASE(message, "boom") | ${TIME_RANGE}`,
      settings: {},
      projection: ['KEEP @timestamp, message, host.name'],
      kind: 'lines',
      textFilterField: 'message',
    });
  });

  it.each([
    'a * (b / c) == 0',
    '(NOT a) IS NULL',
    '(a > 1) == true',
    'x == 9007199254740993',
    'message == "💥" AND (a OR b)',
    '((a OR b) AND c)',
  ])('keeps the filter %s as written', (filter) => {
    const lines = parseEvidenceQuery(`FROM logs-* | WHERE ${filter} | ${TIME_RANGE}`);

    expect(lines).toMatchObject({
      population: `FROM logs-* | WHERE ${filter} | ${TIME_RANGE}`,
    });
  });

  it('returns a DROP as the projection too, so a field the indicator hid stays hidden', () => {
    const query = evidenceOf('FROM logs-* | WHERE message LIKE "*boom*" | DROP secret, user.*');

    expect(parseEvidenceQuery(query)).toMatchObject({
      projection: ['DROP secret, user.*'],
      kind: 'lines',
    });
  });

  it('returns no projection and no text column when the indicator has neither', () => {
    const query = evidenceOf('FROM logs-* | WHERE http.response.status_code >= 500');

    const lines = parseEvidenceQuery(query);

    expect(lines).toMatchObject({ projection: [], kind: 'lines' });
    expect(lines).not.toHaveProperty('textFilterField');
  });

  it.each([
    ['a MATCH filter', 'FROM logs-* | WHERE MATCH(error.message, "boom")', 'error.message'],
    ['a match operator', 'FROM logs-* | WHERE error.message : "boom"', 'error.message'],
    [
      'a function whose name is quoted',
      'FROM logs-* | WHERE `MATCH_PHRASE`(error.message, "boom")',
      'error.message',
    ],
    [
      'an RLIKE filter',
      'FROM logs-* | WHERE event.original.keyword RLIKE ".*boom.*"',
      'event.original.keyword',
    ],
    [
      'a text filter among other conditions',
      'FROM logs-* | WHERE service.name == "api" AND MATCH_PHRASE(message, "boom")',
      'message',
    ],
  ])('names the column of %s', (_name, esql, expected) => {
    expect(parseEvidenceQuery(evidenceOf(esql))).toMatchObject({ textFilterField: expected });
  });

  it('reads a series query as the lines it counts, with no projection', () => {
    const query = compileCountEvidenceQuery({
      esql: 'FROM logs-* | WHERE MATCH_PHRASE(message, "boom") | KEEP @timestamp, message',
      from: FROM_MS,
      to: TO_MS,
      cpsEnabled: false,
      bucketMinutes: 1,
    });

    expect(parseEvidenceQuery(query)).toEqual({
      population: `FROM logs-* | WHERE MATCH_PHRASE(message, "boom") | ${TIME_RANGE}`,
      settings: {},
      projection: [],
      kind: 'series',
      textFilterField: 'message',
    });
  });

  it('keeps the project routing out of the population and returns it as a setting', () => {
    const lines = parseEvidenceQuery(
      evidenceOf('FROM logs-* | WHERE MATCH_PHRASE(message, "boom")', true)
    );

    if ('reason' in lines) throw new Error(lines.reason);
    expect(Object.keys(lines.settings)).toEqual(['project_routing']);
    expect(lines.population.startsWith('FROM logs-*')).toBe(true);
  });

  it.each([
    ['does not parse as ES|QL', 'FROM logs-* | WHERE'],
    ['does not start with FROM', 'ROW a = 1'],
    ['sets other_setting', `SET other_setting = "x"; FROM logs-* | ${TIME_RANGE}`],
    ['reads from a subquery', `FROM (FROM logs-* | LIMIT 1) | ${TIME_RANGE}`],
    ['has no time range on @timestamp', 'FROM logs-* | WHERE message LIKE "*boom*"'],
    ['uses EVAL before its time range', `FROM logs-* | EVAL message = "x" | ${TIME_RANGE}`],
    [
      'uses EVAL after its time range, which could change which lines it reads',
      `FROM logs-* | ${TIME_RANGE} | EVAL message = "x"`,
    ],
    [
      'uses LIMIT after its time range, which could change which lines it reads',
      `FROM logs-* | ${TIME_RANGE} | LIMIT 1 | STATS matches = COUNT(*)`,
    ],
  ])('refuses a query that %s', (reason, query) => {
    expect(parseEvidenceQuery(query)).toEqual({ reason: expect.stringContaining(reason) });
  });
});
