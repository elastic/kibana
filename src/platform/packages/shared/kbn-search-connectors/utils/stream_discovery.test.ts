/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorConfiguration } from '../types';
import {
  NO_STREAM_SELECTION,
  buildStreamSelection,
  getDiscoveryRefreshState,
  getRemovedStreams,
  getStreamDisplayName,
  getStreamSelectionRow,
  hasStreamDiscovery,
  parseDiscoveredStreams,
  parseStreamSelection,
  serializeStreamSelection,
} from './stream_discovery';

const configuration = (values: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, { value }])
  ) as unknown as ConnectorConfiguration;

const CATALOG = {
  discovered_at: '2026-12-17T10:00:00+00:00',
  error: null,
  streams: [
    {
      default_cursor_field: 'updated_at',
      fields: [
        { name: 'id', type: 'bigint' },
        { name: 'updated_at', type: 'timestamp with time zone' },
      ],
      name: 'table:public.orders',
      primary_key: ['id'],
      supported_sync_modes: ['full', 'incremental', 'streaming'],
      something_new: { nested: true },
    },
    {
      fields: [{ name: 'id', type: 'integer' }],
      name: 'table:public.audit',
      primary_key: ['id'],
      streaming_unavailable_reason: 'The replica identity does not contain the primary key',
      supported_sync_modes: ['full'],
    },
  ],
  truncated: false,
};

describe('parseDiscoveredStreams', () => {
  it('knows whether the connector discovers streams', () => {
    expect(hasStreamDiscovery(undefined)).toBe(false);
    expect(hasStreamDiscovery(configuration({ host: 'a' }))).toBe(false);
    expect(hasStreamDiscovery(configuration({ discovered_streams: '' }))).toBe(true);
  });

  it('is pending without a value', () => {
    expect(parseDiscoveredStreams(undefined)).toEqual({ state: 'pending' });
    expect(parseDiscoveredStreams(configuration({}))).toEqual({ state: 'pending' });
    expect(parseDiscoveredStreams(configuration({ discovered_streams: '' }))).toEqual({
      state: 'pending',
    });
    expect(parseDiscoveredStreams(configuration({ discovered_streams: null }))).toEqual({
      state: 'pending',
    });
  });

  it('is invalid for a value that is no JSON object', () => {
    expect(parseDiscoveredStreams(configuration({ discovered_streams: '{"streams": [' }))).toEqual({
      state: 'invalid',
    });
    expect(parseDiscoveredStreams(configuration({ discovered_streams: '[1]' }))).toEqual({
      state: 'invalid',
    });
    expect(parseDiscoveredStreams(configuration({ discovered_streams: 5 }))).toEqual({
      state: 'invalid',
    });
  });

  it('reads the catalog and ignores keys it does not know', () => {
    expect(
      parseDiscoveredStreams(configuration({ discovered_streams: JSON.stringify(CATALOG) }))
    ).toEqual({
      catalog: {
        discoveredAt: '2026-12-17T10:00:00+00:00',
        error: undefined,
        streams: [
          {
            defaultCursorField: 'updated_at',
            fields: [
              { name: 'id', type: 'bigint' },
              { name: 'updated_at', type: 'timestamp with time zone' },
            ],
            name: 'table:public.orders',
            primaryKey: ['id'],
            streamingUnavailableReason: undefined,
            supportedSyncModes: ['full', 'incremental', 'streaming'],
            unreadableReason: undefined,
          },
          {
            defaultCursorField: undefined,
            fields: [{ name: 'id', type: 'integer' }],
            name: 'table:public.audit',
            primaryKey: ['id'],
            streamingUnavailableReason: 'The replica identity does not contain the primary key',
            supportedSyncModes: ['full'],
            unreadableReason: undefined,
          },
        ],
        truncated: false,
      },
      state: 'ready',
    });
  });

  it('tolerates missing optional keys and drops entries without a name', () => {
    const result = parseDiscoveredStreams(
      configuration({
        discovered_streams: JSON.stringify({
          error: 'permission denied for schema public',
          streams: [
            { name: 'a' },
            { fields: [] },
            'b',
            null,
            {
              can_stream: false,
              name: 'c',
              streaming: { reason: 'wal_level is replica' },
              supported_sync_modes: ['streaming', 'later'],
              unreadable: { missed_discoveries: 1, reason: 'It cannot be read' },
            },
          ],
          truncated: true,
        }),
      })
    );

    expect(result).toEqual({
      catalog: {
        discoveredAt: undefined,
        error: 'permission denied for schema public',
        streams: [
          {
            defaultCursorField: undefined,
            fields: [],
            name: 'a',
            primaryKey: [],
            streamingUnavailableReason: undefined,
            supportedSyncModes: ['full'],
            unreadableReason: undefined,
          },
          {
            defaultCursorField: undefined,
            fields: [],
            name: 'c',
            primaryKey: [],
            streamingUnavailableReason: 'wal_level is replica',
            supportedSyncModes: ['full'],
            unreadableReason: 'It cannot be read',
          },
        ],
        truncated: true,
      },
      state: 'ready',
    });
  });

  it('accepts a value Elasticsearch returns as an object', () => {
    expect(parseDiscoveredStreams(configuration({ discovered_streams: { streams: [] } }))).toEqual(
      expect.objectContaining({ state: 'ready' })
    );
  });
});

// A value the connectors service wrote for a PostgreSQL connector.
const SERVICE_CATALOG =
  '{"discovered_at": "2026-12-17T20:58:08.479190+00:00", "error": null, "truncated": false, "streams": [{"supported_sync_modes": ["full", "incremental", "streaming"], "name": "table:public.customers", "default_cursor_field": "updated_at", "fields": [{"name": "id", "type": "bigint"}, {"name": "name", "type": "text"}, {"name": "email", "type": "text"}, {"name": "updated_at", "type": "timestamp with time zone"}], "primary_key": ["id"]}, {"supported_sync_modes": ["full", "incremental", "streaming"], "name": "table:public.orders", "default_cursor_field": "updated_at", "fields": [{"name": "id", "type": "bigint"}, {"name": "customer_id", "type": "bigint"}, {"name": "status", "type": "text"}, {"name": "amount", "type": "numeric(10,2)"}, {"name": "note", "type": "text"}, {"name": "updated_at", "type": "timestamp with time zone"}], "primary_key": ["id"]}]}';

// A value the connectors service accepts for that catalog.
const SERVICE_SELECTION =
  '[{"name":"table:public.orders","sync_mode":"streaming","cursor_field":null},{"name":"table:public.customers","sync_mode":"full","cursor_field":null}]';

describe('the values of the connectors service', () => {
  const result = parseDiscoveredStreams(configuration({ discovered_streams: SERVICE_CATALOG }));
  const streams = result.state === 'ready' ? result.catalog.streams : [];

  it('reads its catalog', () => {
    expect(result).toEqual(
      expect.objectContaining({
        catalog: expect.objectContaining({
          discoveredAt: '2026-12-17T20:58:08.479190+00:00',
          error: undefined,
          truncated: false,
        }),
        state: 'ready',
      })
    );
    expect(streams.map(({ name }) => name)).toEqual([
      'table:public.customers',
      'table:public.orders',
    ]);
    expect(streams[1]).toEqual({
      defaultCursorField: 'updated_at',
      fields: [
        { name: 'id', type: 'bigint' },
        { name: 'customer_id', type: 'bigint' },
        { name: 'status', type: 'text' },
        { name: 'amount', type: 'numeric(10,2)' },
        { name: 'note', type: 'text' },
        { name: 'updated_at', type: 'timestamp with time zone' },
      ],
      name: 'table:public.orders',
      primaryKey: ['id'],
      streamingUnavailableReason: undefined,
      supportedSyncModes: ['full', 'incremental', 'streaming'],
      unreadableReason: undefined,
    });
  });

  it('reads its selection and writes the same value back', () => {
    const selection = parseStreamSelection(configuration({ stream_selection: SERVICE_SELECTION }));

    expect(selection).toEqual({
      selection: [
        { cursor_field: null, name: 'table:public.orders', sync_mode: 'streaming' },
        { cursor_field: null, name: 'table:public.customers', sync_mode: 'full' },
      ],
      state: 'selected',
    });
    expect(
      serializeStreamSelection(selection.state === 'selected' ? selection.selection : [])
    ).toEqual(SERVICE_SELECTION);
  });

  it('builds that value from the rows of the Streams tab', () => {
    const [customers, orders] = streams;
    const rows = [
      {
        name: orders.name,
        selection: {
          ...getStreamSelectionRow(orders, []),
          selected: true,
          syncMode: 'streaming' as const,
        },
      },
      {
        name: customers.name,
        selection: { ...getStreamSelectionRow(customers, []), selected: true },
      },
    ];

    expect(serializeStreamSelection(buildStreamSelection(rows))).toEqual(SERVICE_SELECTION);
  });
});

describe('stream selection', () => {
  const [orders, audit] = (
    parseDiscoveredStreams(configuration({ discovered_streams: JSON.stringify(CATALOG) })) as {
      catalog: { streams: Array<Parameters<typeof getStreamSelectionRow>[0]> };
    }
  ).catalog.streams;

  it('has no selection for an empty value', () => {
    expect(parseStreamSelection(undefined)).toEqual({ state: 'none' });
    expect(parseStreamSelection(configuration({ stream_selection: '' }))).toEqual({
      state: 'none',
    });
    expect(parseStreamSelection(configuration({ stream_selection: ' ' }))).toEqual({
      state: 'none',
    });
    expect(parseStreamSelection(configuration({ stream_selection: 'null' }))).toEqual({
      state: 'none',
    });
  });

  it('is invalid for a value that is no selection', () => {
    expect(parseStreamSelection(configuration({ stream_selection: '[{' }))).toEqual({
      state: 'invalid',
    });
    expect(parseStreamSelection(configuration({ stream_selection: '{"a": 1}' }))).toEqual({
      state: 'invalid',
    });
  });

  it('reads a selection and falls back to a full sync for a mode it does not know', () => {
    expect(
      parseStreamSelection(
        configuration({
          stream_selection: JSON.stringify([
            { cursor_field: 'updated_at', name: 'table:public.orders', sync_mode: 'incremental' },
            { name: 'table:public.audit', sync_mode: 'later' },
            { sync_mode: 'full' },
          ]),
        })
      )
    ).toEqual({
      selection: [
        { cursor_field: 'updated_at', name: 'table:public.orders', sync_mode: 'incremental' },
        { cursor_field: null, name: 'table:public.audit', sync_mode: 'full' },
      ],
      state: 'selected',
    });
  });

  it('tells a selection of nothing from no selection', () => {
    expect(parseStreamSelection(configuration({ stream_selection: '[]' }))).toEqual({
      selection: [],
      state: 'selected',
    });
    expect(serializeStreamSelection(buildStreamSelection([]))).toEqual('[]');
    expect(NO_STREAM_SELECTION).toEqual('');
  });

  it('builds the rows of the table from the saved selection', () => {
    expect(
      getStreamSelectionRow(orders, [
        { cursor_field: null, name: 'table:public.orders', sync_mode: 'streaming' },
      ])
    ).toEqual({ cursorField: 'updated_at', selected: true, syncMode: 'streaming' });
    expect(getStreamSelectionRow(orders, [])).toEqual({
      cursorField: 'updated_at',
      selected: false,
      syncMode: 'full',
    });
  });

  it('falls back to a supported mode when the saved mode is not offered anymore', () => {
    expect(
      getStreamSelectionRow(audit, [
        { cursor_field: null, name: 'table:public.audit', sync_mode: 'streaming' },
      ])
    ).toEqual({ cursorField: undefined, selected: true, syncMode: 'full' });
  });

  it('only writes a cursor column for incremental syncs', () => {
    expect(
      buildStreamSelection([
        {
          name: 'a',
          selection: { cursorField: 'changed', selected: true, syncMode: 'incremental' },
        },
        { name: 'b', selection: { cursorField: 'changed', selected: true, syncMode: 'streaming' } },
        { name: 'c', selection: { selected: false, syncMode: 'full' } },
      ])
    ).toEqual([
      { cursor_field: 'changed', name: 'a', sync_mode: 'incremental' },
      { cursor_field: null, name: 'b', sync_mode: 'streaming' },
    ]);
  });

  it('shows table streams without their prefix', () => {
    expect(getStreamDisplayName('table:public.orders')).toEqual('public.orders');
    expect(getStreamDisplayName('shop.orders')).toEqual('shop.orders');
  });

  it('lists the streams a new selection removes from the index', () => {
    const selected = (name: string) => ({ cursor_field: null, name, sync_mode: 'full' as const });

    expect(
      getRemovedStreams(
        [selected(orders.name), selected(audit.name)],
        [selected(audit.name)],
        [orders, audit]
      )
    ).toEqual([orders.name]);
    expect(getRemovedStreams([selected(orders.name)], [selected(orders.name)], [orders])).toEqual(
      []
    );
    expect(getRemovedStreams(undefined, [selected(audit.name)], [orders, audit])).toEqual([
      orders.name,
    ]);
    expect(getRemovedStreams([selected(orders.name)], [], [orders, audit])).toEqual([orders.name]);
  });
});

describe('getDiscoveryRefreshState', () => {
  const requestedAt = '2026-12-17T10:00:00.000Z';
  const now = Date.parse(requestedAt);

  it('is idle without a request', () => {
    expect(getDiscoveryRefreshState({ now })).toEqual('idle');
    expect(getDiscoveryRefreshState({ now, requestedAt: 'yesterday' })).toEqual('idle');
  });

  it('is refreshing until the catalog is as new as the request', () => {
    expect(getDiscoveryRefreshState({ now: now + 1000, requestedAt })).toEqual('refreshing');
    expect(
      getDiscoveryRefreshState({
        discoveredAt: '2026-12-17T09:59:59+00:00',
        now: now + 1000,
        requestedAt,
      })
    ).toEqual('refreshing');
    expect(
      getDiscoveryRefreshState({
        discoveredAt: '2026-12-17T10:00:03.290006+00:00',
        now: now + 5000,
        requestedAt,
      })
    ).toEqual('idle');
  });

  it('times out after a minute', () => {
    expect(getDiscoveryRefreshState({ now: now + 60_000, requestedAt })).toEqual('refreshing');
    expect(getDiscoveryRefreshState({ now: now + 60_001, requestedAt })).toEqual('timed_out');
    expect(
      getDiscoveryRefreshState({
        discoveredAt: '2026-12-17T10:02:00Z',
        now: now + 600_000,
        requestedAt,
      })
    ).toEqual('idle');
  });
});
