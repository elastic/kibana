/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IScopedClusterClient } from '@kbn/core/server';
import type { AlertsClient } from '@kbn/rule-registry-plugin/server';
import { expandDottedObject } from '../../../../../common/utils/expand_dotted';
import { PaginationBuilder } from '../utils/pagination';
import { EventsQuery } from './events';

jest.mock('../../../../../common/utils/expand_dotted', () => {
  const actual = jest.requireActual('../../../../../common/utils/expand_dotted');
  return { ...actual, expandDottedObject: jest.fn(actual.expandDottedObject) };
});

const expandDottedObjectMock = jest.mocked(expandDottedObject);

type Source = Record<string, unknown>;

const DOC_IDS = { _id: 'doc-1', _index: 'index-1' };

interface TestHit {
  _id: string;
  _index: string;
  _source?: Source;
}

const toHit = (source: Source): TestHit => ({ ...DOC_IDS, _source: source });

const createQuery = () =>
  new EventsQuery({
    indexPatterns: ['logs-*'],
    timeRange: { from: '2026-12-01T00:00:00.000Z', to: '2026-12-02T00:00:00.000Z' },
    pagination: PaginationBuilder.createBuilder(10),
  });

const createClient = (hits: TestHit[]) =>
  ({
    asCurrentUser: { search: jest.fn().mockResolvedValue({ hits: { hits } }) },
  }) as unknown as IScopedClusterClient;

const createAlertsClient = (hits: TestHit[]) =>
  ({ find: jest.fn().mockResolvedValue({ hits: { hits } }) }) as unknown as AlertsClient;

type Branch = 'filter' | 'alertDetail' | 'alertsForProcess';

const BRANCHES: Branch[] = ['filter', 'alertDetail', 'alertsForProcess'];

const runSearch = async (branch: Branch, hits: TestHit[]) => {
  const client = createClient(branch === 'filter' ? hits : []);
  const alertsClient = createAlertsClient(branch === 'filter' ? [] : hits);
  const query = createQuery();
  if (branch === 'filter') {
    return query.search(client, { filter: JSON.stringify({ match_all: {} }) }, alertsClient);
  }
  return query.search(
    client,
    {
      eventID: 'event-1',
      entityType: branch === 'alertDetail' ? 'alertDetail' : 'process',
    },
    alertsClient
  );
};

describe('EventsQuery.search', () => {
  beforeEach(() => {
    expandDottedObjectMock.mockClear();
  });

  describe.each(BRANCHES)('%s branch', (branch) => {
    it('returns a flat hit in the nested shape with _id and _index', async () => {
      const [event] = await runSearch(branch, [
        toHit({
          '@timestamp': '2026-12-01T12:00:00.000Z',
          'event.id': 'e1',
          'event.type': 'start',
          'process.entity_id': 'p1',
          'process.parent.entity_id': 'p0',
        }),
      ]);

      expect(event).toEqual({
        '@timestamp': '2026-12-01T12:00:00.000Z',
        event: { id: 'e1', type: 'start' },
        process: { entity_id: 'p1', parent: { entity_id: 'p0' } },
        _id: 'doc-1',
        _index: 'index-1',
      });
    });

    it('returns the same object references for a nested hit', async () => {
      const eventField = { id: 'e1', type: ['start'] };
      const processField = { entity_id: 'p1' };
      const [event] = await runSearch(branch, [
        toHit({
          '@timestamp': '2026-12-01T12:00:00.000Z',
          event: eventField,
          process: processField,
        }),
      ]);

      expect(event).toEqual({
        '@timestamp': '2026-12-01T12:00:00.000Z',
        event: { id: 'e1', type: ['start'] },
        process: { entity_id: 'p1' },
        _id: 'doc-1',
        _index: 'index-1',
      });
      expect((event as Source).event).toBe(eventField);
      expect((event as Source).process).toBe(processField);
    });
  });

  it('returns a _source with no dotted key unchanged, including a key with brackets', async () => {
    const [event] = await runSearch('filter', [toHit({ 'labels[0]': 'a', process: { pid: 4 } })]);

    expect(event).toEqual({ 'labels[0]': 'a', process: { pid: 4 }, ...DOC_IDS });
  });

  it('returns only _id and _index for a hit with no _source', async () => {
    const [event] = await runSearch('filter', [{ ...DOC_IDS }]);

    expect(event).toEqual(DOC_IDS);
  });

  it('does not read a field through a __proto__ segment', async () => {
    const [event] = await runSearch('filter', [
      toHit({ 'event.__proto__.id': 'evil', 'event.kind': 'event' }),
    ]);

    expect((event as { event: { id?: unknown } }).event.id).toBeUndefined();
  });

  describe('alert document, with a nested object and a flat key under the same root', () => {
    const createAlertSource = (): Source => ({
      '@timestamp': '2026-12-01T12:00:00.000Z',
      event: { id: 'e1', category: ['process'] },
      process: { entity_id: 'p1', parent: { entity_id: 'p0' } },
      'event.kind': 'signal',
      'process.parent.name': 'cmd.exe',
      'kibana.alert.rule.name': 'Rule R',
    });

    it('expands it in the single pass, without the helper', async () => {
      const [event] = await runSearch('filter', [toHit(createAlertSource())]);

      expect(event).toEqual({
        '@timestamp': '2026-12-01T12:00:00.000Z',
        event: { id: 'e1', category: ['process'], kind: 'signal' },
        process: { entity_id: 'p1', parent: { entity_id: 'p0', name: 'cmd.exe' } },
        kibana: { alert: { rule: { name: 'Rule R' } } },
        ...DOC_IDS,
      });
      expect(expandDottedObjectMock).not.toHaveBeenCalled();
    });

    it('does not change the hit it was given', async () => {
      const source = createAlertSource();

      await runSearch('filter', [toHit(source)]);

      expect(source).toEqual(createAlertSource());
    });
  });

  describe('a key longer than the expansion limit', () => {
    const longKey = Array.from({ length: 200 }, () => 'a').join('.');

    it('is kept as it is while the other keys are expanded', async () => {
      const [event] = await runSearch('filter', [toHit({ [longKey]: 1, 'event.id': 'e1' })]);

      expect(event).toEqual({ [longKey]: 1, event: { id: 'e1' }, ...DOC_IDS });
      expect(expandDottedObjectMock).not.toHaveBeenCalled();
    });

    it('is kept as it is when the document goes through the helper', async () => {
      const [event] = await runSearch('filter', [
        toHit({ [longKey]: 1, 'labels[0]': 'a', 'event.id': 'e1' }),
      ]);

      expect(event).toEqual({
        [longKey]: 1,
        labels: { 0: 'a' },
        event: { id: 'e1' },
        ...DOC_IDS,
      });
      expect(expandDottedObjectMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('parity with expandDottedObject', () => {
    const fixtures: Record<string, Source> = {
      'flat document': { '@timestamp': 't', 'event.id': 'e1', 'process.pid': 4, 'a.b.c.d': 'x' },
      'nested document': { '@timestamp': 't', event: { id: 'e1' }, process: { pid: 4 } },
      'mixed shapes under one root, flat first': { 'process.pid': 4, process: { name: 'a' } },
      'mixed shapes under one root, nested first': { process: { name: 'a' }, 'process.pid': 4 },
      'same leaf in both shapes, flat first': { 'a.b': 1, a: { b: 2 } },
      'same leaf in both shapes, nested first': { a: { b: 2 }, 'a.b': 1 },
      'scalar against object, scalar first': { a: 1, 'a.b': 2 },
      'scalar against object, object first': { 'a.b': 2, a: 1 },
      'scalar against a deeper object': { 'a.b': 1, 'a.b.c': 2 },
      'same leaf as arrays in both shapes': { 'a.b': [1], a: { b: [2, 3] } },
      'null leaf': { 'a.b': null, 'c.d': 'x' },
      'null against a deeper object': { 'a.b': null, 'a.b.c': 1 },
      'nested object then a deeper flat key': { a: { b: { c: 1 } }, 'a.b.d': 2, 'a.e': 3 },
      'nested array then a flat key into it': { a: [{ b: 1 }], 'a.0.c': 2 },
      'two flat keys into the same nested object': { a: { b: 1 }, 'a.c': 2, 'a.d.e': 3 },
      'bracket key': { 'a[0].b': 1, 'c.d': 2 },
      'array of objects as a leaf': { 'a.b': [{ c: 1 }, { c: 2 }] },
      'single element array where a scalar is usual': { 'event.category': ['process'], 'a.b': 1 },
      'scalar where an array is usual': { 'event.category': 'process', 'event.type': 'start' },
      'numeric segment': { 'a.0.b': 1 },
      'empty segment': { 'a..b': 1 },
      'proto segment': { '__proto__.polluted': true, 'a.b': 1 },
      'constructor segment': { 'constructor.prototype.polluted': true, 'a.b': 1 },
    };

    it.each(Object.keys(fixtures))('matches the helper for %s', async (name) => {
      const source = fixtures[name];
      const expected = { ...expandDottedObject(JSON.parse(JSON.stringify(source))), ...DOC_IDS };

      const [event] = await runSearch('filter', [toHit(JSON.parse(JSON.stringify(source)))]);

      expect(event).toEqual(expected);
    });

    it('does not write to an object prototype', async () => {
      await runSearch('filter', [
        toHit({ '__proto__.polluted': true, 'constructor.prototype.polluted': true }),
      ]);

      expect(({} as Source).polluted).toBeUndefined();
      expect(Object.prototype).not.toHaveProperty('polluted');
    });

    it('does not change the hit it was given', async () => {
      const source = { 'process.pid': 4, process: { name: 'a' }, 'a.b': [1] };
      const copy = JSON.parse(JSON.stringify(source));

      await runSearch('filter', [toHit(source)]);

      expect(source).toEqual(copy);
    });
  });
});
