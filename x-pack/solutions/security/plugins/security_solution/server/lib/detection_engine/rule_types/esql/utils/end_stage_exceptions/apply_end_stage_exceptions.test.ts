/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import type { EntriesArray, ExceptionListItemSchema } from '@kbn/securitysolution-io-ts-list-types';
import { getExceptionListItemSchemaMock } from '@kbn/lists-plugin/common/schemas/response/exception_list_item_schema.mock';

import { ruleExecutionLogMock } from '../../../../rule_monitoring/mocks';
import { applyEndStageExceptions } from './apply_end_stage_exceptions';
import { countLeftParentheses } from './build_end_stage_clause';
import { ExceptionsInspectionFailedError } from './exceptions_inspection_failed_error';
import { EndStageLimitExceededError } from './end_stage_limit_exceeded_error';
import { InvalidExceptionValuesError } from './invalid_exception_values_error';

const item = (id: string, field: string, value: string): ExceptionListItemSchema =>
  getExceptionListItemSchemaMock({
    item_id: id,
    name: id,
    entries: [{ field, operator: 'included', type: 'match', value }] as EntriesArray,
  });

const computedItem = item('computed', 'risk', 'low');
const textItem = item('text', 'msg', 'to good.com');
const ghostItem = getExceptionListItemSchemaMock({
  item_id: 'ghost',
  name: 'ghost',
  entries: [
    { field: 'risk', operator: 'included', type: 'match', value: 'low' },
    {
      field: 'process.name',
      operator: 'included',
      type: 'match',
      value: 'ping',
    },
  ] as EntriesArray,
});
const osItem = getExceptionListItemSchemaMock({
  item_id: 'os',
  name: 'os',
  os_types: ['windows'],
  entries: [{ field: 'risk', operator: 'included', type: 'match', value: 'low' }] as EntriesArray,
});

describe('applyEndStageExceptions', () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const ruleExecutionLogger = ruleExecutionLogMock.forExecutors.create();
  const query = 'FROM logs-* | STATS event_count = COUNT(*) BY user.name | EVAL risk = "low"';

  const applyFull = (
    items: ExceptionListItemSchema[],
    ruleQuery: string = query,
    probeFilter?: Parameters<typeof applyEndStageExceptions>[0]['probeFilter']
  ) =>
    applyEndStageExceptions({
      esClient,
      ruleExecutionLogger,
      query: ruleQuery,
      items,
      probeFilter,
    });
  const apply = async (
    items: ExceptionListItemSchema[],
    ruleQuery: string = query,
    probeFilter?: Parameters<typeof applyEndStageExceptions>[0]['probeFilter']
  ): Promise<string> => (await applyFull(items, ruleQuery, probeFilter)).query;

  beforeEach(() => {
    jest.clearAllMocks();
    (esClient.esql.query as unknown as jest.Mock).mockResolvedValue({
      columns: [
        { name: 'event_count', type: 'long' },
        { name: 'user.name', type: 'keyword' },
        { name: 'risk', type: 'keyword' },
        { name: 'msg', type: 'text' },
        { name: 'score', type: 'double' },
        { name: 'location', type: 'geo_point' },
      ],
      values: [],
    });
  });

  it('does nothing, and sends no request, when there are no exception items', async () => {
    const result = await apply([]);

    expect(result).toBe(query);
    expect(esClient.esql.query).not.toHaveBeenCalled();
    expect(ruleExecutionLogger.trace).not.toHaveBeenCalled();
  });

  it('does not ask _field_caps, because the items say what they apply to', async () => {
    await apply([computedItem]);

    expect(esClient.fieldCaps).not.toHaveBeenCalled();
  });

  it('probes the output columns of the rule query with LIMIT 0', async () => {
    await apply([computedItem]);

    expect(esClient.esql.query).toHaveBeenCalledTimes(1);
    expect(esClient.esql.query).toHaveBeenCalledWith({ query: `${query}\n| LIMIT 0` });
  });

  it('appends the items to the query as one WHERE stage on a new line, so a comment at the end of the rule query does not swallow it', async () => {
    const commentedQuery = 'FROM logs-* | EVAL risk = "low" // the last line has a comment';

    const result = await apply([computedItem], commentedQuery);

    expect(result).toBe(`${commentedQuery}\n| WHERE NOT (MV_CONTAINS(risk, "low"))`);
    expect(esClient.esql.query).toHaveBeenCalledWith({ query: `${commentedQuery}\n| LIMIT 0` });
  });

  it('sends the filter of the real request with the probe, so that it resolves the same indices', async () => {
    const probeFilter = { bool: { filter: [{ range: { '@timestamp': { gte: 'now-1h' } } }] } };

    await apply([computedItem], query, probeFilter);

    expect(esClient.esql.query).toHaveBeenCalledWith({
      query: `${query}\n| LIMIT 0`,
      filter: probeFilter,
    });
  });

  it('writes the items of a text column as the items of a keyword column, and joins several items in one stage', async () => {
    const textQuery =
      'FROM logs-* | EVAL risk = "low", msg = message | STATS n = COUNT(*) BY risk, msg | LIMIT 10';

    const result = await apply([computedItem, textItem], textQuery);

    expect(esClient.esql.query).toHaveBeenCalledTimes(1);
    expect(result).toBe(
      `${textQuery}\n| WHERE (NOT (MV_CONTAINS(risk, "low"))) AND (NOT (MV_CONTAINS(msg, "to good.com")))`
    );
    expect(ruleExecutionLogger.warn).not.toHaveBeenCalled();
  });

  it('writes one trace message with the entries by value of the items that are applied, and none for an item that is not applied', async () => {
    await apply([computedItem, osItem]);

    expect(ruleExecutionLogger.trace).toHaveBeenCalledTimes(1);
    expect(ruleExecutionLogger.trace).toHaveBeenCalledWith(
      `Exception items on rule result fields\n- computed (${computedItem.list_id}): risk is "low"`
    );
    expect(ruleExecutionLogger.info).not.toHaveBeenCalled();
    expect(ruleExecutionLogger.warn).not.toHaveBeenCalled();
  });

  it('writes no trace message when no item is applied', async () => {
    await apply([osItem]);

    expect(ruleExecutionLogger.trace).not.toHaveBeenCalled();
  });

  describe('items on a column that the query does not output', () => {
    const entryItem = (id: string, field: string, operator: 'included' | 'excluded' = 'included') =>
      getExceptionListItemSchemaMock({
        item_id: id,
        name: id,
        entries: [{ field, operator, type: 'match', value: 'ping' }] as EntriesArray,
      });

    it('skips an item with an inclusive entry on it, warns, and does not fail the rule', async () => {
      const { query: finalQuery, warnings } = await applyFull([computedItem, ghostItem]);

      expect(finalQuery).toBe(`${query}\n| WHERE NOT (MV_CONTAINS(risk, "low"))`);
      expect(warnings).toEqual([
        [
          'The rule did not apply 1 exception item. It has an entry on a column that the query does not output, which means that the item can never match:',
          expect.stringContaining('"ghost" (ghost) in list'),
        ].join('\n'),
      ]);
      expect(ruleExecutionLogger.trace).toHaveBeenCalledWith(
        `Exception items on rule result fields\n- computed (${computedItem.list_id}): risk is "low"`
      );
    });

    it('writes WHERE false for an item whose entries all have an exclusive operator on it, and warns', async () => {
      const { query: finalQuery, warnings } = await applyFull([
        entryItem('only-exclusive', 'ghost', 'excluded'),
      ]);

      expect(finalQuery).toBe(`${query}\n| WHERE false`);
      expect(warnings).toEqual([
        expect.stringContaining(
          'The rule creates no alerts because 1 exception item excludes every row.'
        ),
      ]);
      expect(ruleExecutionLogger.trace).toHaveBeenCalledWith(
        expect.stringContaining('- only-exclusive (')
      );
      expect(ruleExecutionLogger.trace).toHaveBeenCalledWith(
        expect.stringContaining('excludes every row')
      );
    });

    it('leaves out an exclusive entry on it, applies the other entries of the item, and warns', async () => {
      const mixed = getExceptionListItemSchemaMock({
        item_id: 'mixed',
        name: 'mixed',
        entries: [
          { field: 'risk', operator: 'included', type: 'match', value: 'low' },
          { field: 'ghost', operator: 'excluded', type: 'match', value: 'ping' },
        ] as EntriesArray,
      });

      const { query: finalQuery, warnings } = await applyFull([mixed]);

      expect(finalQuery).toBe(`${query}\n| WHERE NOT (MV_CONTAINS(risk, "low"))`);
      expect(warnings).toEqual([
        expect.stringContaining('The rule left out entries of 1 exception item because'),
      ]);
    });

    it('treats a column that the query outputs with the type null as a column that it does not output', async () => {
      (esClient.esql.query as unknown as jest.Mock).mockResolvedValue({
        columns: [{ name: 'risk', type: 'null' }],
        values: [],
      });

      const { query: finalQuery, warnings } = await applyFull([computedItem]);

      expect(finalQuery).toBe(query);
      expect(warnings).toEqual([
        expect.stringContaining('The rule did not apply 1 exception item.'),
      ]);
    });

    it('returns no warning for items on columns that the query outputs', async () => {
      const { warnings } = await applyFull([computedItem]);

      expect(warnings).toEqual([]);
    });
  });

  describe('items that cannot be written for the columns that the query outputs', () => {
    it('throws for an item with no entries', async () => {
      const noEntries = getExceptionListItemSchemaMock({
        item_id: 'no-entries',
        name: 'no-entries',
        entries: [],
      });

      await expect(apply([noEntries])).rejects.toThrow(InvalidExceptionValuesError);
      await expect(apply([noEntries])).rejects.toThrow(
        '- the exception item has no entries\n  - "no-entries" (no-entries) in list'
      );
    });

    it('writes each reason once, with the items from several lists that have it', async () => {
      const bogus = (id: string, listId: string) =>
        getExceptionListItemSchemaMock({
          item_id: id,
          name: id,
          list_id: listId,
          entries: [
            { field: 'event_count', operator: 'included', type: 'match', value: 'many' },
          ] as EntriesArray,
        });

      await expect(
        apply([bogus('first', 'list_one'), bogus('second', 'list_two')])
      ).rejects.toThrow(
        [
          'The rule did not run because these exception items cannot be used at the end of the query:',
          '- value "many" cannot be written for a column of type long at the end of the query, in the field "event_count"',
          '  - "first" (first) in list list_one',
          '  - "second" (second) in list list_two',
          'Fix or delete these exception items.',
        ].join('\n')
      );
    });

    it('fails the whole rule execution when one item cannot be written, and writes nothing to the log', async () => {
      const noEntries = getExceptionListItemSchemaMock({
        item_id: 'no-entries',
        name: 'no-entries',
        entries: [],
      });

      await expect(apply([computedItem, noEntries])).rejects.toThrow(InvalidExceptionValuesError);
      expect(ruleExecutionLogger.trace).not.toHaveBeenCalled();
    });
  });

  describe('columns that the query outputs with a type that the item cannot be written for', () => {
    it('writes the same value for the type that the query outputs for each column', async () => {
      const result = await apply([
        item('as-text', 'risk', '25'),
        item('as-number', 'event_count', '25'),
      ]);

      expect(result).toContain('MV_CONTAINS(risk, "25")');
      expect(result).toContain('MV_CONTAINS(event_count, TO_LONG("25"))');
    });

    it('throws before the query runs when an operator is not supported on the type that the query outputs', async () => {
      const onDouble = item('on-double', 'score', '1.5');

      await expect(apply([onDouble])).rejects.toThrow(InvalidExceptionValuesError);
      await expect(apply([onDouble])).rejects.toThrow(
        /the exception item "on-double" \(exception list ".*", exception item "on-double"\): "is" is not supported on a double column/
      );
    });

    it('throws before the query runs when the query outputs a type that is not supported at the end of the query', async () => {
      const onGeoPoint = item('on-geo', 'location', '1,2');

      await expect(apply([onGeoPoint])).rejects.toThrow(InvalidExceptionValuesError);
      await expect(apply([onGeoPoint])).rejects.toThrow(
        /the column "location" is output with the type "geo_point", which is not supported at the end of the query, in the field "location"/
      );
    });

    it('does not report it as an inspection failure', async () => {
      await expect(apply([item('on-double', 'score', '1.5')])).rejects.not.toThrow(
        ExceptionsInspectionFailedError
      );
    });
  });

  describe('values that cannot be written for the type of the column', () => {
    const invalidItem = item('invalid', 'event_count', 'many');

    it('throws before the query runs', async () => {
      await expect(apply([invalidItem])).rejects.toThrow(InvalidExceptionValuesError);
      await expect(apply([invalidItem])).rejects.toThrow(
        /the exception item "invalid" \(exception list ".*", exception item "invalid"\): value "many" cannot be written for a column of type long at the end of the query, in the field "event_count"/
      );
    });

    it('does not report it as an inspection failure or as an applied exception', async () => {
      await expect(apply([invalidItem])).rejects.not.toThrow(ExceptionsInspectionFailedError);
      expect(ruleExecutionLogger.trace).not.toHaveBeenCalled();
    });

    it('names every item with an invalid value', async () => {
      const other = item('other', 'event_count', 'few');

      const error = await apply([invalidItem, computedItem, other]).catch((e) => e);

      expect(error).toBeInstanceOf(InvalidExceptionValuesError);
      expect(error.invalidItems).toHaveLength(2);
    });
  });

  it('fails the rule, and names the limit, when the items would make the query longer than ES|QL accepts', async () => {
    const longValues = (n: number) =>
      Array.from({ length: 250 }, (_, i) => `${'v'.repeat(1800)}${n}-${i}`);
    const longItem = (id: string, n: number) =>
      getExceptionListItemSchemaMock({
        item_id: id,
        name: id,
        entries: [
          {
            field: 'risk',
            operator: 'included',
            type: 'match_any',
            value: longValues(n),
          },
        ] as EntriesArray,
      });
    const items = [longItem('first', 1), longItem('second', 2), longItem('third', 3)];

    await expect(apply(items)).rejects.toThrow(EndStageLimitExceededError);
    await expect(apply(items)).rejects.toThrow(
      /the query would be longer than 1000000 characters when the exception item "third"/
    );
  });

  it('fails the rule, and says how to reduce the exceptions, when they need more comparisons than allowed', async () => {
    const wideItem = getExceptionListItemSchemaMock({
      item_id: 'wide',
      name: 'wide',
      entries: [
        {
          field: 'risk',
          operator: 'included',
          type: 'match_any',
          value: Array.from({ length: 10 }, (_, i) => `v${i}`),
        },
        ...Array.from({ length: 205 }, (_, i) => ({
          field: 'risk',
          operator: 'included',
          type: 'match',
          value: `w${i}`,
        })),
      ] as EntriesArray,
    });

    await expect(apply([wideItem])).rejects.toThrow(EndStageLimitExceededError);
    await expect(apply([wideItem])).rejects.toThrow(
      /need 206 comparisons, and at most 200 are allowed.*the exception item "wide" \(exception list ".*", exception item "wide"\) has 206\. Remove values from those exception items, or remove the exception items that this rule does not need\. Splitting an exception item into several exception items does not help/
    );
  });

  it('writes the items as several WHERE stages, in their order, when one stage would pass 500 left parentheses', async () => {
    const items = Array.from({ length: 200 }, (_, i) => item(`item-${i}`, 'risk', `value-${i}`));

    const result = await apply(items);

    const stages = result.split('\n| WHERE ').slice(1);
    expect(stages).toHaveLength(2);
    stages.forEach((stage) => expect(countLeftParentheses(stage)).toBeLessThanOrEqual(500));
    expect(stages[0]).toContain('"value-0"');
    expect(stages[0]).not.toContain('"value-199"');
    expect(stages[1]).toContain('"value-199"');
  });

  it('fails the rule, and names the item, when one item alone needs more than 500 left parentheses', async () => {
    const bigItem = getExceptionListItemSchemaMock({
      item_id: 'big',
      name: 'big',
      entries: Array.from({ length: 170 }, (_, i) => ({
        field: 'risk',
        operator: 'excluded',
        type: 'wildcard',
        value: `w${i}*`,
      })) as EntriesArray,
    });

    await expect(apply([bigItem])).rejects.toThrow(EndStageLimitExceededError);
    await expect(apply([bigItem])).rejects.toThrow(
      /the exception item "big" \(exception list ".*", exception item "big"\) needs \d+ left parentheses in one stage of the query, and at most 500 are allowed.*Remove entries or values from that exception item\./
    );
  });

  describe('when the output columns cannot be read', () => {
    it('throws before the query runs, and names the reason', async () => {
      (esClient.esql.query as unknown as jest.Mock).mockRejectedValue(new Error('no access'));

      await expect(apply([computedItem])).rejects.toThrow(ExceptionsInspectionFailedError);
      await expect(apply([computedItem])).rejects.toThrow(
        'The rule did not run because the output columns of its query could not be read to apply its exceptions on them: no access'
      );
    });

    it('does not write to the rule execution log', async () => {
      (esClient.esql.query as unknown as jest.Mock).mockRejectedValue(new Error('no access'));

      await apply([computedItem]).catch(() => undefined);

      expect(ruleExecutionLogger.trace).not.toHaveBeenCalled();
    });
  });

  describe('the functions that the stages call', () => {
    it('returns them with the item and the entry that need them', async () => {
      const { usages } = await applyFull([computedItem]);

      expect(usages).toEqual([
        {
          function: 'MV_CONTAINS',
          field: 'risk',
          entryType: 'match',
          excluded: false,
          itemName: 'computed',
          itemId: 'computed',
          listId: computedItem.list_id,
        },
      ]);
    });

    it('returns none when there are no items', async () => {
      const { usages } = await applyFull([]);

      expect(usages).toEqual([]);
    });

    it('does not return the functions of an item that is not applied', async () => {
      const { usages } = await applyFull([osItem]);

      expect(usages).toEqual([]);
    });
  });
});
