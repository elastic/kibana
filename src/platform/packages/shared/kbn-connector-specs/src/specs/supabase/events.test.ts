/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { ConnectorIngressContext } from '../../connector_spec_events';
import { buildEventId } from '../../event_type_id';
import { SPECS_ALLOWED_EVENTS } from '../../specs_allowed_events';
import { validateEmittedEvents } from '../../validate_emitted_events';
import { supabaseEvents } from './events';
import { Supabase } from './supabase';

const createContext = (rawBody: ConnectorIngressContext['rawBody']): ConnectorIngressContext => ({
  spaceId: 'default',
  log: loggerMock.create(),
  connectorId: 'supabase-connector',
  connectorTypeId: '.supabase',
  config: {},
  rawBody,
  headers: {},
});

const row = { id: 1, email: 'ada@example.com', tags: ['a'], meta: { plan: 'pro' } };
const oldRow = { ...row, email: 'old@example.com' };

const deliveries = [
  {
    key: 'row_inserted',
    body: { type: 'INSERT', schema: 'public', table: 'users', record: row, old_record: null },
  },
  {
    key: 'row_updated',
    body: { type: 'UPDATE', schema: 'public', table: 'users', record: row, old_record: oldRow },
  },
  {
    key: 'row_deleted',
    body: { type: 'DELETE', schema: 'public', table: 'users', record: null, old_record: oldRow },
  },
];

describe('Supabase database webhook events', () => {
  it('registers the row change events on an allowlisted connector', () => {
    expect(Supabase.events).toBe(supabaseEvents);
    expect(SPECS_ALLOWED_EVENTS.has(Supabase.metadata.id)).toBe(true);
    expect(Object.keys(supabaseEvents.definitions)).toEqual(deliveries.map(({ key }) => key));
    for (const [key, definition] of Object.entries(supabaseEvents.definitions)) {
      expect(definition.eventId).toBe(buildEventId(Supabase.metadata.id, key));
    }
  });

  it.each(deliveries)('emits $key for a $body.type webhook', async ({ key, body }) => {
    const result = await supabaseEvents.handleEvents(createContext(body));
    if (result.type !== 'emit') {
      throw new Error('Expected an emitted event');
    }
    expect(result.events).toEqual([
      { eventId: `supabase.${key}`, correlationKey: expect.any(String), payload: body },
    ]);
    expect(validateEmittedEvents(supabaseEvents.definitions, result.events)).toEqual({ ok: true });
  });

  it('drops fields outside the documented webhook body', async () => {
    const result = await supabaseEvents.handleEvents(
      createContext({ ...deliveries[0].body, extra: 'ignored' })
    );
    expect(result).toMatchObject({ type: 'emit', events: [{ payload: deliveries[0].body }] });
  });

  it.each([
    ['a non-object body', 'INSERT'],
    ['an array body', [deliveries[0].body]],
    ['an unknown type', { ...deliveries[0].body, type: 'TRUNCATE' }],
    ['a lowercase type', { ...deliveries[0].body, type: 'insert' }],
    ['a body without a type', { schema: 'public', table: 'users', record: row }],
  ])('emits nothing for %s', async (_, rawBody) => {
    expect(await supabaseEvents.handleEvents(createContext(rawBody))).toEqual({
      type: 'emit',
      events: [],
    });
  });

  it('emits a schema-invalid payload so the hub rejects and logs it', async () => {
    const result = await supabaseEvents.handleEvents(
      createContext({ type: 'DELETE', schema: 'public', table: 'users', record: null })
    );
    if (result.type !== 'emit') {
      throw new Error('Expected an emitted event');
    }
    expect(result.events).toHaveLength(1);
    expect(validateEmittedEvents(supabaseEvents.definitions, result.events).ok).toBe(false);
  });
});
