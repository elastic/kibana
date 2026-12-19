/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { setup } from '../../../../language/autocomplete/__tests__/helpers';
import { getExplicitApproximation, getPatternQueryMode, getRecommendedQueriesTemplates } from '.';

describe('getRecommendedQueriesTemplates', () => {
  it('Load unmapped fields template', () => {
    const withFrom = getRecommendedQueriesTemplates({ fromCommand: 'FROM x' });
    const emptyFrom = getRecommendedQueriesTemplates({ fromCommand: '' });

    const unmappedFieldsTemplate = withFrom.find((q) => q.label === 'Load unmapped fields');
    expect(unmappedFieldsTemplate).toBeDefined();
    expect(unmappedFieldsTemplate?.queryString).toBe(`SET unmapped_fields = "LOAD";\nFROM x`);

    expect(emptyFrom.find((q) => q.label === 'Load unmapped fields')).toBeUndefined();
  });

  describe('Detect change points', () => {
    it('includes WHERE type IS NOT NULL when timeField is present', () => {
      const templates = getRecommendedQueriesTemplates({
        fromCommand: 'FROM x',
        timeField: '@timestamp',
      });
      const changePointTemplate = templates.find((q) => q.label === 'Detect change points');
      expect(changePointTemplate).toBeDefined();
      expect(changePointTemplate?.queryString).toContain('WHERE type IS NOT NULL');
    });

    it('does not include Detect change points when timeField is absent', () => {
      const templates = getRecommendedQueriesTemplates({ fromCommand: 'FROM x' });
      expect(templates.find((q) => q.label === 'Detect change points')).toBeUndefined();
    });
  });

  describe('Identify patterns', () => {
    const licenseFor = (tier: 'basic' | 'platinum' | 'enterprise' | 'trial' | 'inactive') => ({
      isActive: tier !== 'inactive',
      // An inactive license still meets the tier requirement so the test exercises the active check.
      hasAtLeast: (minimum: string) =>
        tier === 'enterprise' || tier === 'trial' || tier === 'inactive' || tier === minimum,
    });

    it.each([
      ['basic', false, undefined],
      ['inactive', false, undefined],
      ['trial', true, 'SET approximation = TRUE;\n'],
      ['platinum', true, undefined],
      ['enterprise', true, 'SET approximation = TRUE;\n'],
    ] as const)('uses the %s license for pattern grouping', (tier, available, header) => {
      const mode = getPatternQueryMode(licenseFor(tier));
      const template = getRecommendedQueriesTemplates({
        fromCommand: 'FROM logs',
        categorizationField: 'message',
        patternMode: mode,
      }).find((q) => q.label === 'Identify patterns');
      expect(Boolean(template)).toBe(available);
      if (available) {
        expect(template?.queryString).toBe(
          (header ?? '') +
            'FROM logs\n  | STATS count = COUNT(*) BY pattern = CATEGORIZE(message)\n  | SORT count DESC'
        );
      }
    });

    it.each([
      ['platinum', 'FROM a /', true],
      ['enterprise', 'FROM a / | LIMIT 10', false],
      ['basic', 'FROM a /', false],
      ['inactive', 'FROM a /', false],
      ['enterprise', 'SET approximation = false; FROM a /', true],
      ['enterprise', 'SET approximation = {"rows":1000}; FROM a /', true],
    ] as const)('offers a pipeline fragment for %s and %s: %s', async (tier, query, available) => {
      const { suggest, callbacks } = await setup();
      const items = await suggest(query, {
        callbacks: {
          ...callbacks,
          getLicense: async () => licenseFor(tier),
        },
      });
      const pattern = items.find(({ label }) => label === 'Identify patterns');
      expect(Boolean(pattern)).toBe(available);
      if (available) {
        expect(pattern?.text.trimStart()).toMatch(/^\| STATS/);
        expect(pattern?.command?.arguments).toEqual([{ queryLabel: 'Identify patterns' }]);
      }
    });

    it.each([
      ['trial', 'FROM a'],
      ['enterprise', 'FROM a'],
      ['enterprise', 'FROM a '],
      ['enterprise', 'SET unmapped_fields = "LOAD";\n// keep this header\nFROM a, b '],
    ] as const)('offers a standalone approximate query for %s after %s', async (tier, source) => {
      const { suggest, callbacks } = await setup('^');
      const items = await suggest(source + '^', {
        callbacks: {
          ...callbacks,
          getSources: async () => [
            { name: 'a', hidden: false },
            { name: 'b', hidden: false },
          ],
          getLicense: async () => licenseFor(tier),
        },
      });
      const pattern = items.find(({ label }) => label === 'Identify patterns');
      expect(pattern?.text).toBe('');
      expect(pattern?.rangeToReplace).toEqual({ start: source.length, end: source.length });
      expect(pattern?.command).toMatchObject({
        id: 'esql.recommendedQuery.accept',
        arguments: [
          {
            queryLabel: 'Identify patterns',
            queryText: expect.stringContaining(
              `SET approximation = true;\n${source.trimEnd()}\n| STATS`
            ),
          },
        ],
      });
    });

    it.each([
      ['false', 'FALSE'],
      ['{"rows":1000}', '{"rows": 1000}'],
    ])('retains the explicit approximation setting %s', (value, formatted) => {
      const source = `SET approximation = ${value}; FROM logs`;
      const template = getRecommendedQueriesTemplates({
        fromCommand: 'FROM logs',
        timeField: '@timestamp',
        categorizationField: 'message',
        patternMode: 'approximate',
        explicitApproximation: getExplicitApproximation(source),
      }).find((q) => q.label === 'Identify patterns');
      expect(getExplicitApproximation(template?.queryString ?? '')).toBe(formatted);
      expect(template?.queryString).toContain(
        'SPARKLINE(COUNT(*), @timestamp, 40, ?_tstart, ?_tend)'
      );
    });
  });

  describe('field names', () => {
    const queryStrings = (params: { timeField?: string; categorizationField?: string }) =>
      getRecommendedQueriesTemplates({ fromCommand: 'FROM x', ...params }).map(
        ({ queryString }) => queryString
      );

    it('keeps @timestamp unquoted', () => {
      const queries = queryStrings({ timeField: '@timestamp' });

      expect(queries.some((query) => query.includes('SORT @timestamp'))).toBe(true);
      expect(queries.some((query) => query.includes('TBUCKET(50)'))).toBe(true);
      expect(queries.some((query) => query.includes('`@timestamp`'))).toBe(false);
    });

    it('quotes a time field that is not a valid unquoted identifier', () => {
      const queries = queryStrings({ timeField: 'event-time' });

      expect(queries.some((query) => query.includes('SORT `event-time`'))).toBe(true);
      expect(queries.some((query) => /BUCKET\(\s*`event-time`, 50/.test(query))).toBe(true);
      expect(queries.filter((query) => /(?<!`)event-time(?!`)/.test(query))).toEqual([]);
    });

    it('quotes a categorization field that is not a valid unquoted identifier', () => {
      const queries = queryStrings({
        timeField: '@timestamp',
        categorizationField: 'error-message',
      });

      expect(queries.some((query) => query.includes('CATEGORIZE(`error-message`)'))).toBe(true);
    });
  });
});
