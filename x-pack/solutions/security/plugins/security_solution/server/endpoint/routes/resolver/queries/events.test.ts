/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IScopedClusterClient } from '@kbn/core/server';
import type { AlertsClient } from '@kbn/rule-registry-plugin/server';
import { eventType, isProcessRunning } from '../../../../../common/endpoint/models/event';
import { PaginationBuilder } from '../utils/pagination';
import { EventsQuery } from './events';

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

  describe('a columnar process event, where a single element array is stored as a scalar', () => {
    it('is read as terminated when event.type is the scalar "end"', async () => {
      const [event] = await runSearch('filter', [
        toHit({
          '@timestamp': '2026-12-01T12:00:00.000Z',
          'event.category': 'process',
          'event.type': 'end',
          'process.entity_id': 'p1',
        }),
      ]);

      expect(eventType(event)).toEqual(['end']);
      expect(isProcessRunning(event)).toBe(false);
    });

    it('is read as running when event.type is the scalar "start"', async () => {
      const [event] = await runSearch('filter', [
        toHit({
          '@timestamp': '2026-12-01T12:00:00.000Z',
          'event.category': 'process',
          'event.type': 'start',
          'process.entity_id': 'p1',
        }),
      ]);

      expect(eventType(event)).toEqual(['start']);
      expect(isProcessRunning(event)).toBe(true);
    });
  });

  describe('an alert from a logsdb index, which stores kibana.alert.* as flat keys', () => {
    it('returns kibana.alert.* nested, for the readers that use event.kibana.alert', async () => {
      const [event] = await runSearch('alertDetail', [
        toHit({
          '@timestamp': '2026-12-01T12:00:00.000Z',
          'event.id': 'e1',
          'event.kind': 'signal',
          'kibana.alert.rule.name': 'Rule R',
          'kibana.alert.rule.uuid': 'r1',
          'process.entity_id': 'p1',
        }),
      ]);

      expect(event).toEqual({
        '@timestamp': '2026-12-01T12:00:00.000Z',
        event: { id: 'e1', kind: 'signal' },
        kibana: { alert: { rule: { name: 'Rule R', uuid: 'r1' } } },
        process: { entity_id: 'p1' },
        ...DOC_IDS,
      });
      expect(event).not.toHaveProperty(['kibana.alert.rule.name']);
    });
  });

  it('skips concrete indices the user cannot read, so an unreadable alerts index does not fail the whole search', async () => {
    const client = createClient([]);

    await createQuery().search(
      client,
      { filter: JSON.stringify({ match_all: {} }) },
      createAlertsClient([])
    );

    expect(client.asCurrentUser.search).toHaveBeenCalledWith(
      expect.objectContaining({ ignore_unavailable: true })
    );
  });
});
