/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Opencti } from './opencti';
import {
  connection,
  GRAPHQL_URL,
  gqlError,
  INDICATOR_ID,
  LABEL_ID,
  MARKING_ID,
  ok,
  post,
  resetMocksAroundEachTest,
  run,
  sent,
} from './test_helpers';

const PATTERN = "[ipv4-addr:value = '203.0.113.7']";
const indicator = {
  id: INDICATOR_ID,
  standard_id: 'indicator--130dccf8-76ab-52f6-b07d-388f6d26ba13',
  name: '203.0.113.7',
  pattern: PATTERN,
  pattern_type: 'stix',
  x_opencti_main_observable_type: 'IPv4-Addr',
  x_opencti_score: 80,
  confidence: 50,
  objectLabel: [{ id: LABEL_ID, value: 'kibana-test' }],
  objectMarking: [{ id: MARKING_ID, definition: 'TLP:GREEN' }],
};

describe('OpenCTI indicator actions', () => {
  resetMocksAroundEachTest();

  describe('createIndicator', () => {
    it('sends every input under its IndicatorAddInput name and returns the indicator', async () => {
      post.mockResolvedValueOnce(ok({ indicatorAdd: indicator }));
      await expect(
        run('createIndicator', {
          name: '203.0.113.7',
          pattern: PATTERN,
          patternType: 'stix',
          mainObservableType: 'IPv4-Addr',
          description: 'Seen in alert 42',
          score: 80,
          confidence: 50,
          validFrom: '2026-12-16T10:00:00+01:00',
          indicatorTypes: ['malicious-activity'],
          labelIds: [LABEL_ID],
          markingIds: [`marking-definition--${MARKING_ID}`],
          createdBy: 'identity--0d6bd7f8-36c1-5a1f-8d0e-6e3a4b2c1d0e',
        })
      ).resolves.toEqual(indicator);
      expect(post).toHaveBeenCalledTimes(1);
      expect(sent(0).url).toBe(GRAPHQL_URL);
      expect(sent(0).query).toContain('indicatorAdd(input: $input)');
      expect(sent(0).query).toContain('$input: IndicatorAddInput!');
      expect(sent(0).variables).toEqual({
        input: {
          name: '203.0.113.7',
          pattern: PATTERN,
          pattern_type: 'stix',
          x_opencti_main_observable_type: 'IPv4-Addr',
          description: 'Seen in alert 42',
          x_opencti_score: 80,
          confidence: 50,
          valid_from: '2026-12-16T10:00:00+01:00',
          indicator_types: ['malicious-activity'],
          objectLabel: [LABEL_ID],
          objectMarking: [`marking-definition--${MARKING_ID}`],
          createdBy: 'identity--0d6bd7f8-36c1-5a1f-8d0e-6e3a4b2c1d0e',
        },
      });
    });

    it('never sends update or upsertOperations, which would merge other indicators', async () => {
      post.mockResolvedValueOnce(ok({ indicatorAdd: indicator }));
      await run('createIndicator', {
        name: 'x1',
        pattern: PATTERN,
        patternType: 'stix',
        score: 50,
      });
      expect(Object.keys(sent(0).variables.input)).not.toContain('update');
      expect(Object.keys(sent(0).variables.input)).not.toContain('upsertOperations');
    });

    it('surfaces an invalid pattern refused by OpenCTI with its code', async () => {
      post.mockResolvedValueOnce(
        gqlError('Indicator of type stix is not correctly formatted.', 'FUNCTIONAL_ERROR')
      );
      await expect(
        run('createIndicator', { name: 'bad', pattern: '[nope', patternType: 'stix', score: 50 })
      ).rejects.toThrow(
        'createIndicator failed (FUNCTIONAL_ERROR): Indicator of type stix is not correctly formatted.'
      );
    });

    it.each([
      ['a label given by text', { labelIds: ['kibana-test'] }],
      ['a marking given by name', { markingIds: ['TLP:GREEN'] }],
      ['a label id of another type', { labelIds: [`indicator--${LABEL_ID}`] }],
      ['a one-character name', { name: 'x' }],
      ['a blank name', { name: '   ' }],
      ['a score above 100', { score: 101 }],
      ['no score, which OpenCTI would set to 50 on an existing indicator', { score: undefined }],
      ['a pattern type OpenCTI does not know', { patternType: 'regex' }],
      ['a date without a time zone', { validFrom: '2026-12-16T10:00:00' }],
      ['more than 50 labels', { labelIds: Array.from({ length: 51 }, () => LABEL_ID) }],
    ])('refuses %s before any request', (_title, override) => {
      const result = Opencti.actions.createIndicator.input.safeParse({
        name: 'Probe',
        pattern: PATTERN,
        patternType: 'stix',
        score: 50,
        ...override,
      });
      expect(result.success).toBe(false);
    });
  });

  describe('getIndicators', () => {
    it('asks for 25 items with no filter group when no filter is set', async () => {
      post.mockResolvedValueOnce(
        ok({
          indicators: connection([indicator], {
            hasNextPage: true,
            endCursor: 'WyJjMiJd',
            globalCount: 31,
          }),
        })
      );
      await expect(run('getIndicators', {})).resolves.toEqual({
        indicators: [indicator],
        nextCursor: 'WyJjMiJd',
        total: 31,
      });
      expect(sent(0).query).toContain('indicators(first: $first, after: $after');
      expect(sent(0).query).toContain('pattern @include(if: $includePattern)');
      expect(sent(0).variables).toEqual({ first: 25, includePattern: true });
    });

    it('compiles every typed filter into one and-group and passes paging and sorting', async () => {
      post.mockResolvedValueOnce(
        ok({ indicators: connection([], { hasNextPage: false, endCursor: '', globalCount: 0 }) })
      );
      await expect(
        run('getIndicators', {
          search: '203.0.113.7',
          ids: [INDICATOR_ID],
          name: '203.0.113.7',
          pattern: PATTERN,
          patternType: 'stix',
          mainObservableType: 'IPv4-Addr',
          minScore: 70,
          maxScore: 90,
          revoked: false,
          labels: ['kibana-test', LABEL_ID],
          createdAfter: '2026-12-01T00:00:00Z',
          orderBy: 'x_opencti_score',
          orderMode: 'desc',
          includePattern: false,
          first: 50,
          after: 'WyJjMiJd',
        })
      ).resolves.toEqual({ indicators: [], nextCursor: null, total: 0 });
      expect(sent(0).variables).toEqual({
        first: 50,
        includePattern: false,
        after: 'WyJjMiJd',
        search: '203.0.113.7',
        orderBy: 'x_opencti_score',
        orderMode: 'desc',
        filters: {
          mode: 'and',
          filterGroups: [],
          filters: [
            { key: ['ids'], values: [INDICATOR_ID], operator: 'eq', mode: 'or' },
            { key: ['name'], values: ['203.0.113.7'], operator: 'eq', mode: 'or' },
            { key: ['pattern'], values: [PATTERN], operator: 'eq', mode: 'or' },
            { key: ['pattern_type'], values: ['stix'], operator: 'eq', mode: 'or' },
            {
              key: ['x_opencti_main_observable_type'],
              values: ['IPv4-Addr'],
              operator: 'eq',
              mode: 'or',
            },
            { key: ['x_opencti_score'], values: [70], operator: 'gte', mode: 'or' },
            { key: ['x_opencti_score'], values: [90], operator: 'lte', mode: 'or' },
            { key: ['revoked'], values: [false], operator: 'eq', mode: 'or' },
            {
              key: ['objectLabel'],
              values: ['kibana-test', LABEL_ID],
              operator: 'eq',
              mode: 'or',
            },
            {
              key: ['created_at'],
              values: ['2026-12-01T00:00:00Z'],
              operator: 'gte',
              mode: 'or',
            },
          ],
        },
      });
    });

    it.each([
      ['a page size above 50', { first: 51 }],
      ['a page size of 0', { first: 0 }],
      ['more than 50 ids', { ids: Array.from({ length: 51 }, () => INDICATOR_ID) }],
      ['an id that is not an OpenCTI id', { ids: ['203.0.113.7'] }],
      ['a sort field the connector does not offer', { orderBy: 'pattern' }],
    ])('refuses %s before any request', (_title, input) => {
      expect(Opencti.actions.getIndicators.input.safeParse(input).success).toBe(false);
    });
  });

  describe('updateIndicator', () => {
    it('sends one EditInput per field that is set, with numbers and booleans as they are', async () => {
      const patched = { id: INDICATOR_ID, x_opencti_score: 40, revoked: true };
      post.mockResolvedValueOnce(ok({ indicatorFieldPatch: patched }));
      await expect(
        run('updateIndicator', { id: INDICATOR_ID, score: 40, revoked: true })
      ).resolves.toEqual(patched);
      expect(sent(0).query).toContain('indicatorFieldPatch(id: $id, input: $input)');
      expect(sent(0).variables).toEqual({
        id: INDICATOR_ID,
        input: [
          { key: 'x_opencti_score', value: [40] },
          { key: 'revoked', value: [true] },
        ],
      });
    });

    it('maps every field to its OpenCTI key', async () => {
      post.mockResolvedValueOnce(ok({ indicatorFieldPatch: { id: INDICATOR_ID } }));
      await run('updateIndicator', {
        id: INDICATOR_ID,
        score: 10,
        confidence: 20,
        description: 'benign after review',
        revoked: false,
      });
      expect(sent(0).variables.input).toEqual([
        { key: 'x_opencti_score', value: [10] },
        { key: 'confidence', value: [20] },
        { key: 'description', value: ['benign after review'] },
        { key: 'revoked', value: [false] },
      ]);
    });

    it('surfaces the refusal for an indicator above the account confidence', async () => {
      post.mockResolvedValueOnce(
        gqlError(
          'User effective max confidence level is insufficient to update this element',
          'FUNCTIONAL_ERROR'
        )
      );
      await expect(run('updateIndicator', { id: INDICATOR_ID, score: 1 })).rejects.toThrow(
        'updateIndicator failed (FUNCTIONAL_ERROR): User effective max confidence level is insufficient'
      );
    });

    it('refuses an update with no field to change', () => {
      expect(Opencti.actions.updateIndicator.input.safeParse({ id: INDICATOR_ID }).success).toBe(
        false
      );
    });
  });
});
