/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FilterableField, FilterableSource } from '@kbn/data-source';
import { fillTemplateDatasets, type ResultColumn } from '@kbn/custom-content-renderer';
import { appendEsqlFiltersToESQLQuery } from '@kbn/esql-utils';
import type { UiActionsStart } from '@kbn/ui-actions-plugin/public';
import { ON_APPLY_FILTER } from '@kbn/ui-actions-plugin/common/trigger_ids';
import type { Filter } from '@kbn/es-query';
import type { FilterManager } from '@kbn/data-plugin/public';
import { applyFilterInteraction, buildInteractionFilters } from './apply_filter_interaction';

const createSource = (id: string, fields: FilterableField[]): FilterableSource => ({
  id,
  title: id,
  fields,
  isTimeBased: () => false,
  getFieldByName: (name) => fields.find((field) => field.name === name),
});

const logs = createSource('logs', [
  { name: 'host.name', type: 'string', filterable: true },
  { name: 'bytes', type: 'number', filterable: true },
  { name: 'active', type: 'boolean', filterable: true },
  { name: 'message', type: 'string', filterable: false },
  { name: 'scripted', type: 'string', filterable: true, scripted: true },
]);
const metrics = createSource('metrics', [{ name: 'cpu.id', type: 'string', filterable: true }]);
// What an ES|QL dataset publishes: no data view behind it, only an id and filterable fields.
const esqlDataset: FilterableSource = {
  ...createSource('esql-logs', [{ name: 'host.name', type: 'string', filterable: true }]),
  kind: 'esql',
};

const FROM_LOGS = 'FROM logs';
const FROM_METRICS = 'FROM metrics';
// The query of each source, as the panel resolves them.
const querySources = new Map([
  [FROM_LOGS, logs],
  [FROM_METRICS, metrics],
]);

// A click on a column that `FROM logs` returned, unless the columns say otherwise.
const interaction = (
  field: string,
  value: string,
  negate = false,
  columns: ResultColumn[] = [{ query: FROM_LOGS, type: 'keyword' }]
) => ({ action: 'filter' as const, field, value, negate, columns });

const createFilterManager = (appFilters: Filter[] = []) =>
  ({ getAppFilters: () => appFilters }) as unknown as FilterManager;

describe('buildInteractionFilters', () => {
  const build = (
    value: ReturnType<typeof interaction>,
    sources: ReadonlyMap<string, FilterableSource> = querySources,
    appFilters: Filter[] = []
  ) => buildInteractionFilters(value, sources, createFilterManager(appFilters));

  it('builds a phrase filter bound to the dataset of the query that returned the column', () => {
    const [filter] = build(
      interaction('cpu.id', '3', false, [{ query: FROM_METRICS, type: 'keyword' }])
    );
    expect(filter).toMatchObject({
      meta: { index: 'metrics', negate: false },
      query: { match_phrase: { 'cpu.id': '3' } },
    });
  });

  it('negates for is_not', () => {
    const [filter] = build(interaction('host.name', 'a', true));
    expect(filter.meta.negate).toBe(true);
  });

  it('flips a filter that is already on the dashboard instead of adding a contradicting one', () => {
    const [existing] = build(interaction('host.name', 'a'));
    const [result] = build(interaction('host.name', 'a', true), querySources, [existing]);
    expect(result).toBe(existing);
    expect(existing.meta.negate).toBe(true);
  });

  it('sends numbers as numbers and drops a non-numeric value for a number field', () => {
    expect(build(interaction('bytes', '10'))[0].query).toEqual({
      match_phrase: { bytes: 10 },
    });
    expect(build(interaction('bytes', 'ten'))).toEqual([]);
  });

  it.each([' ', '0x10', '1e', '1e999'])(
    'does not coerce %p into a number for a number field',
    (value) => {
      expect(build(interaction('bytes', value))).toEqual([]);
    }
  );

  it.each([
    ['1e-7', 1e-7],
    ['-1.2e+21', -1.2e21],
    ['12.5', 12.5],
  ])('accepts the number %s as Liquid prints it', (value, expected) => {
    expect(build(interaction('bytes', value))[0].query).toEqual({
      match_phrase: { bytes: expected },
    });
  });

  it('filters on a number that a template renders as scientific notation', async () => {
    // The path of a click: a cell goes through Liquid into the attribute, and the host reads it back.
    const html = await fillTemplateDatasets(
      '<button data-cc-value="{{ rows[0].bytes.value }}"></button>',
      [{ columns: [{ name: 'bytes', type: 'double' }], rows: [[0.0000001]] }]
    );
    const rendered = new DOMParser()
      .parseFromString(html, 'text/html')
      .querySelector('button')
      ?.getAttribute('data-cc-value');
    expect(rendered).toBe('1e-7');
    expect(build(interaction('bytes', rendered!))[0].query).toEqual({
      match_phrase: { bytes: 1e-7 },
    });
  });

  it('uses the first query that can take the value when several returned the column', () => {
    const sources = new Map([
      [
        'FROM numbers',
        createSource('numbers', [{ name: 'status', type: 'number', filterable: true }]),
      ],
      [
        'FROM keywords',
        createSource('keywords', [{ name: 'status', type: 'string', filterable: true }]),
      ],
    ]);
    const status = (value: string) =>
      interaction('status', value, false, [
        { query: 'FROM numbers', type: 'long' },
        { query: 'FROM keywords', type: 'keyword' },
      ]);
    expect(build(status('ok'), sources)[0].meta.index).toBe('keywords');
    expect(build(status('5'), sources)[0].meta.index).toBe('numbers');
  });

  it.each([
    ['true', true],
    ['false', false],
  ])('sends %s as the boolean a click on a chart would use', (value, expected) => {
    expect(build(interaction('active', value))[0].query).toEqual({
      match_phrase: { active: expected },
    });
  });

  it('drops text that is not a boolean instead of failing', () => {
    expect(build(interaction('active', 'maybe'))).toEqual([]);
  });

  it('flips a boolean filter that is already on the dashboard', () => {
    const [existing] = build(interaction('active', 'true'));
    const [result] = build(interaction('active', 'true', true), querySources, [existing]);
    expect(result).toBe(existing);
    expect(existing.meta.negate).toBe(true);
  });

  it.each(['message', 'scripted', 'missing'])('refuses %s', (field) => {
    expect(build(interaction(field, 'a'))).toEqual([]);
  });

  it('builds a filter on an ES|QL dataset, bound to the dataset id', () => {
    const [filter] = build(interaction('host.name', 'a'), new Map([[FROM_LOGS, esqlDataset]]));
    expect(filter).toMatchObject({
      meta: { index: 'esql-logs' },
      query: { match_phrase: { 'host.name': 'a' } },
    });
  });

  it('refuses a column of a query whose dataset is not resolved, such as a ROW', () => {
    expect(build(interaction('host.name', 'a'), new Map())).toEqual([]);
  });

  describe('a column that the query renames', () => {
    it.each([
      'FROM logs | STATS n = COUNT(*) BY `Host Name` = host.name',
      'FROM logs | RENAME host.name AS `Host Name`',
      'FROM logs | EVAL `Host Name` = host.name | DROP host.name',
    ])('filters on the field it renames, for the whole dashboard: %s', (query) => {
      const [filter] = build(
        interaction('Host Name', 'a', true, [{ query, type: 'keyword' }]),
        new Map([[query, logs]])
      );
      expect(filter).toMatchObject({
        meta: { index: 'logs', negate: true },
        query: { match_phrase: { 'host.name': 'a' } },
      });
      expect(filter.meta.kind).toBeUndefined();
    });
  });

  describe('a column that the query computes', () => {
    const SIZE_QUERY =
      'FROM logs | EVAL size = CASE(bytes > 1000, "big", "small") | STATS n = COUNT(*) BY size | SORT n DESC';
    const size = (value: string, negate = false) =>
      build(
        interaction('size', value, negate, [{ query: SIZE_QUERY, type: 'keyword' }]),
        new Map([[SIZE_QUERY, logs]])
      );

    it('builds an ES|QL filter on the column, bound to the dataset of its query', () => {
      const [filter] = size('big');
      expect(filter.meta).toMatchObject({
        kind: 'esql',
        key: 'size',
        index: 'logs',
        negate: false,
      });
      expect(size('big', true)[0].meta.negate).toBe(true);
    });

    it('builds a filter that the query it came from applies at its end', async () => {
      expect(await appendEsqlFiltersToESQLQuery(SIZE_QUERY, size('big'))).toBe(
        'FROM logs | EVAL size = CASE(bytes > 1000, "big", "small") | STATS n = COUNT(*) BY size\n| WHERE `size` == "big" | SORT n DESC'
      );
    });

    it('converts the value to the type of the column, and drops one that is not of it', () => {
      const query = 'FROM logs | STATS n = COUNT(*) BY kb = ROUND(bytes / 1000)';
      const kb = (value: string) =>
        build(interaction('kb', value, false, [{ query, type: 'long' }]), new Map([[query, logs]]));
      expect(kb('3')[0].meta.params).toEqual({ query: 3 });
      expect(kb('three')).toEqual([]);
    });

    it('filters a column computed under the name of a field on that field, for the whole dashboard', () => {
      const query = 'FROM logs | EVAL bytes = bytes * 2 | STATS n = COUNT(*) BY bytes';
      const [filter] = build(
        interaction('bytes', '20', false, [{ query, type: 'long' }]),
        new Map([[query, logs]])
      );
      expect(filter).toMatchObject({
        meta: { index: 'logs' },
        query: { match_phrase: { bytes: 20 } },
      });
      expect(filter.meta.kind).toBeUndefined();
    });

    it('falls back to an ES|QL pill when the field of that name cannot take the value', () => {
      const query =
        'FROM logs | EVAL bytes = CONCAT(TO_STRING(bytes), " B") | STATS n = COUNT(*) BY bytes';
      const [filter] = build(
        interaction('bytes', '20 B', false, [{ query, type: 'keyword' }]),
        new Map([[query, logs]])
      );
      expect(filter.meta).toMatchObject({ kind: 'esql', key: 'bytes', params: { query: '20 B' } });
    });
  });

  describe('a column that one query computes and another returns as a field of its dataset', () => {
    // `metrics` has no `status` field, so only the order of the queries decides between its ES|QL
    // pill and the field filter of `logs`.
    const COMPUTED = 'FROM metrics | EVAL status = TO_STRING(code) | STATS c = COUNT(*) BY status';
    const FIELD = 'FROM logs | KEEP status';
    const statusLogs = createSource('logs', [{ name: 'status', type: 'string', filterable: true }]);
    const sources = new Map([
      [COMPUTED, metrics],
      [FIELD, statusLogs],
    ]);

    it.each([
      ['the computing query comes first', [COMPUTED, FIELD]],
      ['the field comes first', [FIELD, COMPUTED]],
    ])('filters on the field, for the whole dashboard, when %s', (_, queries) => {
      const columns = queries.map((query) => ({ query, type: 'keyword' }));
      const [filter] = build(interaction('status', '200', false, columns), sources);
      expect(filter).toMatchObject({
        meta: { index: 'logs' },
        query: { match_phrase: { status: '200' } },
      });
      expect(filter.meta.kind).toBeUndefined();
    });
  });
});

describe('applyFilterInteraction', () => {
  const embeddable = { uuid: 'panel' };
  const createHost = (sources: ReadonlyMap<string, FilterableSource> | undefined) => {
    const executeTriggerActions = jest.fn();
    const uiActions = { executeTriggerActions } as unknown as UiActionsStart;
    return {
      executeTriggerActions,
      host: { querySources: sources, filterManager: createFilterManager(), uiActions, embeddable },
    };
  };

  it('executes the apply filter trigger with the panel as the source', async () => {
    const { executeTriggerActions, host } = createHost(querySources);
    await applyFilterInteraction(interaction('host.name', 'a'), host);
    expect(executeTriggerActions).toHaveBeenCalledWith(ON_APPLY_FILTER, {
      filters: [
        expect.objectContaining({
          meta: expect.objectContaining({ index: 'logs' }),
          query: { match_phrase: { 'host.name': 'a' } },
        }),
      ],
      embeddable,
    });
  });

  it('does nothing when no filter can be built', async () => {
    const { executeTriggerActions, host } = createHost(querySources);
    await applyFilterInteraction(interaction('missing', 'a'), host);
    expect(executeTriggerActions).not.toHaveBeenCalled();
  });

  it('does nothing while the data sources are not resolved yet', async () => {
    const { executeTriggerActions, host } = createHost(undefined);
    await applyFilterInteraction(interaction('host.name', 'a'), host);
    expect(executeTriggerActions).not.toHaveBeenCalled();
  });
});
