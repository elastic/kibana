/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import { INVENTORY_DEFINITION_FIXTURES, k8sDeploymentFixture } from '../__fixtures__/definitions';
import { probeAllAs } from '../__fixtures__/source_probes';
import {
  buildAttributeValuesQuery,
  generateAttributeValuesQueries,
} from './attribute_values_query';
import { buildColumns } from './columns';
import { resolveIdentityPlan } from './identity';
import { assertParses } from './parse_guard';
import { planSources } from './source_plans';
import type { QueryPlan, TimeWindow } from './types';

jest.mock('./parse_guard', () => {
  const actual = jest.requireActual('./parse_guard');
  return { ...actual, assertParses: jest.fn(actual.assertParses) };
});

const window: TimeWindow = { from: '2026-10-19T10:00:00.000Z', to: '2026-10-19T11:00:00.000Z' };
const LIMIT = 100;
const WINDOW_PREDICATE = '`@timestamp` >= ?from AND `@timestamp` < ?to';

// Plan 0 is `TS` and plan 1 is `FROM` over the first source, which declares `cluster`; plans 2 and
// 3 are `TS` and `FROM` over the second, which declares `cluster` and `paused` and has a filter.
const plans = planSources(k8sDeploymentFixture, probeAllAs(k8sDeploymentFixture, true));
const identity = resolveIdentityPlan(k8sDeploymentFixture);
const columns = buildColumns(k8sDeploymentFixture, plans, identity);

const build = (planIndex: number, attribute: string, selections = {}, search?: string) =>
  buildAttributeValuesQuery({
    plan: plans[planIndex],
    identity,
    columns,
    attribute,
    selections,
    window,
    limit: LIMIT,
    search,
  });

const cases = INVENTORY_DEFINITION_FIXTURES.map(
  (definition) => [definition.type, definition] as const
);

describe('buildAttributeValuesQuery', () => {
  beforeEach(() => {
    jest.mocked(assertParses).mockClear();
  });

  describe.each(cases)('%s with time-series indices', (_type, definition) => {
    const fixturePlans = planSources(definition, probeAllAs(definition, true));
    const fixtureIdentity = resolveIdentityPlan(definition);
    const fixtureColumns = buildColumns(definition, fixturePlans, fixtureIdentity);
    const attribute = fixtureColumns.find(({ kind }) => kind === 'attribute')?.name ?? '';

    it.each(fixturePlans.map((plan) => [plan.index, plan.engine, plan] as const))(
      'builds the values query of plan %i under %s',
      (_index, _engine, plan) => {
        const query = buildAttributeValuesQuery({
          plan,
          identity: fixtureIdentity,
          columns: fixtureColumns,
          attribute,
          selections: {},
          window,
          limit: LIMIT,
        });

        expect(query).toMatchSnapshot();
        expect(Parser.parse(query?.esql ?? '').errors).toEqual([]);
        expect(assertParses).toHaveBeenCalledTimes(1);
        expect(assertParses).toHaveBeenCalledWith(query?.esql);
      }
    );
  });

  it('lists the distinct values of the attribute under the time-series engine', () => {
    const query = build(0, 'cluster');

    expect(query?.esql.split('\n')).toEqual([
      'SET unmapped_fields="nullify";',
      `TS ${plans[0].indexPattern}`,
      `| WHERE ${WINDOW_PREDICATE}`,
      `    AND ${identity.presenceFilter}`,
      '| STATS `last_seen` = MAX(`@timestamp`) BY `value` = TO_STRING(`orchestrator.cluster.name`)',
      '| WHERE `value` IS NOT NULL AND LENGTH(`value`) > 0 AND LENGTH(`value`) <= 256',
      '| KEEP `value`, `last_seen`',
      '| SORT `value` ASC',
      `| LIMIT ${LIMIT}`,
    ]);
    expect(query?.params).toEqual([{ from: window.from }, { to: window.to }]);
  });

  it('skips the time-series indices under the other engine', () => {
    const lines = build(1, 'cluster')?.esql.split('\n');

    expect(lines?.slice(1, 4)).toEqual([
      `FROM ${plans[1].indexPattern} METADATA _index_mode`,
      '| WHERE `_index_mode` != "time_series"',
      `    AND ${WINDOW_PREDICATE}`,
    ]);
  });

  it("applies the source's own filter", () => {
    const esql = build(3, 'cluster')?.esql;

    expect(esql).toContain(`    AND (${plans[3].filter})`);
  });

  describe('with metrics', () => {
    const buildWithMetrics = (metrics: QueryPlan['metrics']) =>
      buildAttributeValuesQuery({
        plan: { ...plans[0], metrics },
        identity,
        columns,
        attribute: 'cluster',
        selections: {},
        window,
        limit: LIMIT,
      });

    it('adds no metric rule to a plan without metrics', () => {
      expect(buildWithMetrics([])?.esql).toEqual(build(0, 'cluster')?.esql);
    });

    it('keeps the entities the list shows, which need a metric, as the list does', () => {
      const esql = buildWithMetrics([{ name: 'cpu', field: 'k8s.cpu.usage', agg: 'last' }])?.esql;

      expect(esql?.split('\n').slice(2, 5)).toEqual([
        `| WHERE ${WINDOW_PREDICATE}`,
        `    AND ${identity.presenceFilter}`,
        '    AND `k8s.cpu.usage` IS NOT NULL',
      ]);
    });

    it('accepts any of several metrics, and ignores the counts when a metric has a value', () => {
      const esql = buildWithMetrics([
        { name: 'cpu', field: 'k8s.cpu.usage', agg: 'last' },
        { name: 'memory', field: 'k8s.memory.usage', agg: 'avg' },
        { name: 'pods', field: 'k8s.pod.name', agg: 'count' },
      ])?.esql;

      expect(esql).toContain(
        '    AND (`k8s.cpu.usage` IS NOT NULL OR `k8s.memory.usage` IS NOT NULL)'
      );
      expect(esql).not.toContain('`k8s.pod.name` IS NOT NULL');
    });

    it('applies together with the other selections and produces a query that parses', () => {
      const esql = buildAttributeValuesQuery({
        plan: {
          ...plans[3],
          metrics: [{ name: 'cpu', field: 'k8s.cpu.usage', agg: 'last' }],
        },
        identity,
        columns,
        attribute: 'cluster',
        selections: { paused: ['true'] },
        window,
        limit: LIMIT,
      })?.esql;

      expect(esql).toContain('    AND `k8s.cpu.usage` IS NOT NULL');
      expect(esql).toContain('MV_CONTAINS(TO_STRING(`kubernetes.deployment.paused`), ?a0v0)');
      expect(Parser.parse(esql ?? '').errors).toEqual([]);
    });
  });

  it('reads the attribute from the field of the plan source', () => {
    expect(build(3, 'paused')?.esql).toContain(
      'BY `value` = TO_STRING(`kubernetes.deployment.paused`)'
    );
  });

  it('lists the values of an identity column from its own field', () => {
    expect(build(1, 'kubernetes.namespace')?.esql).toContain(
      'BY `value` = TO_STRING(`kubernetes.namespace`)'
    );
  });

  it('adds the other selections and their parameters', () => {
    const query = build(3, 'cluster', { paused: ['true'] });

    expect(query?.esql).toContain(
      '    AND MV_CONTAINS(TO_STRING(`kubernetes.deployment.paused`), ?a0v0)'
    );
    expect(query?.params).toEqual([{ from: window.from }, { to: window.to }, { a0v0: 'true' }]);
  });

  describe('with a search', () => {
    const VALUE_FILTER =
      '| WHERE `value` IS NOT NULL AND LENGTH(`value`) > 0 AND LENGTH(`value`) <= 256';

    it('keeps the values that contain the text, ignoring case, and sends the text as a parameter', () => {
      const query = build(0, 'cluster', {}, 'Prod');

      expect(query?.esql.split('\n')).toContain(
        `${VALUE_FILTER} AND CONTAINS(TO_LOWER(\`value\`), ?search)`
      );
      expect(query?.params).toEqual([{ from: window.from }, { to: window.to }, { search: 'prod' }]);
      expect(query?.esql).not.toContain('prod');
    });

    it('sends the text as it is, as the match is literal', () => {
      const query = build(0, 'cluster', {}, 'a*b?c\\d');

      expect(query?.params).toContainEqual({ search: 'a*b?c\\d' });
    });

    it('trims the text, as the client does, so every caller searches the same way', () => {
      const query = build(0, 'cluster', {}, '  Prod ');

      expect(query?.params).toContainEqual({ search: 'prod' });
    });

    it.each([undefined, '', '   '])('adds nothing for the search %p', (search) => {
      const query = build(0, 'cluster', {}, search);

      expect(query?.esql).not.toContain('?search');
      expect(query?.params).toEqual([{ from: window.from }, { to: window.to }]);
    });

    it('applies after the labels, so the text is searched in what the dropdown shows', () => {
      const labelledPlan = {
        ...plans[0],
        attributes: plans[0].attributes.map((attribute) =>
          attribute.name === 'cluster' ? { ...attribute, valueLabels: { eu: 'Europe' } } : attribute
        ),
      };

      const lines = buildAttributeValuesQuery({
        plan: labelledPlan,
        identity,
        columns,
        attribute: 'cluster',
        selections: {},
        window,
        limit: LIMIT,
        search: 'euro',
      })?.esql.split('\n');

      const filterIndex = lines?.findIndex((line) => line.includes('CONTAINS(TO_LOWER')) ?? -1;
      const regroupIndex = lines?.findIndex((line) => line.includes('MAX(`last_seen`)')) ?? -1;
      expect(regroupIndex).toBeGreaterThan(-1);
      expect(filterIndex).toBeGreaterThan(regroupIndex);
    });

    it('works together with the other selections', () => {
      const query = build(3, 'cluster', { paused: ['true'] }, 'eu');

      expect(query?.params).toEqual([
        { from: window.from },
        { to: window.to },
        { a0v0: 'true' },
        { search: 'eu' },
      ]);
    });

    it('produces a query that parses', () => {
      plans.forEach(({ index }) => {
        const query = build(index, 'cluster', {}, 'a*b?c\\d');
        if (query) {
          expect(Parser.parse(query.esql).errors).toEqual([]);
        }
      });
    });
  });

  describe('with value labels', () => {
    const labelled = (labels: Record<string, string>) => ({
      ...plans[0],
      attributes: plans[0].attributes.map((attribute) =>
        attribute.name === 'cluster' ? { ...attribute, valueLabels: labels } : attribute
      ),
    });
    const buildLabelled = (labels: Record<string, string>) =>
      buildAttributeValuesQuery({
        plan: labelled(labels),
        identity,
        columns,
        attribute: 'cluster',
        selections: {},
        window,
        limit: LIMIT,
      });

    it('maps the grouped values to their labels and groups again, before the sort and the limit', () => {
      const query = buildLabelled({ aarch64: 'arm64', arm: 'arm64' });

      expect(query?.esql.split('\n').slice(4, 8)).toEqual([
        '| STATS `last_seen` = MAX(`@timestamp`) BY `value` = TO_STRING(`orchestrator.cluster.name`)',
        '| EVAL `value` = CASE(`value` == ?lk0, ?lv0, `value` == ?lk1, ?lv1, `value`)',
        '| STATS `last_seen` = MAX(`last_seen`) BY `value`',
        '| WHERE `value` IS NOT NULL AND LENGTH(`value`) > 0 AND LENGTH(`value`) <= 256',
      ]);
      expect(query?.params).toEqual([
        { from: window.from },
        { to: window.to },
        { lk0: 'aarch64' },
        { lv0: 'arm64' },
        { lk1: 'arm' },
        { lv1: 'arm64' },
      ]);
    });

    it('sends the labels as parameters, never as text', () => {
      expect(buildLabelled({ 'a"b': "c'd" })?.esql).not.toContain("c'd");
    });

    it('keeps the plain grouping for an attribute with no labels', () => {
      expect(buildLabelled({})?.esql).toContain(
        'BY `value` = TO_STRING(`orchestrator.cluster.name`)\n'
      );
    });

    it('produces a query that parses', () => {
      expect(() => buildLabelled({ eu: 'Europe' })).not.toThrow();
    });
  });

  it('produces a query that parses', () => {
    plans.forEach(({ index }) => {
      const query = build(index, 'cluster', { paused: ['true'] });
      if (query) {
        expect(Parser.parse(query.esql).errors).toEqual([]);
      }
    });
  });

  it('returns nothing for a plan whose source declares no field for the attribute', () => {
    expect(build(0, 'paused')).toBeUndefined();
    expect(build(0, 'unknown')).toBeUndefined();
  });

  it('returns nothing for a plan that cannot match the selections', () => {
    expect(build(0, 'cluster', { paused: ['true'] })).toBeUndefined();
  });

  it.each([0, -1, 1.5])('rejects the limit %s', (limit) => {
    expect(() =>
      buildAttributeValuesQuery({
        plan: plans[0],
        identity,
        columns,
        attribute: 'cluster',
        selections: {},
        window,
        limit,
      })
    ).toThrow(RangeError);
  });
});

describe('generateAttributeValuesQueries', () => {
  it('builds one entry per plan, in plan order, empty where a plan cannot contribute', () => {
    const queries = generateAttributeValuesQueries(k8sDeploymentFixture, plans, {
      attribute: 'paused',
      selections: {},
      window,
      limit: LIMIT,
    });

    expect(queries).toHaveLength(plans.length);
    expect(queries.map((query) => query !== undefined)).toEqual([false, false, true, true]);
  });

  it('sends the search to every query', () => {
    const queries = generateAttributeValuesQueries(k8sDeploymentFixture, plans, {
      attribute: 'paused',
      selections: {},
      window,
      limit: LIMIT,
      search: 'tru',
    });

    queries.forEach((query) => {
      if (query) {
        expect(query.params).toContainEqual({ search: 'tru' });
      }
    });
  });
});
