/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec, HandleEventsResult } from '@kbn/connector-specs';
import { z } from '@kbn/zod/v4';
import type { ConnectorEvents } from '../../emulator/server/event_sender';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { serializeManifest } from '../../shared/common/manifest';
import { checkConnectorEvents, checkEventFixtures } from './check_event_fixtures';

// A vendor that sends `{ kind, id }` and a `{ challenge }` handshake, and an `x-delivery` header.
const connector = (
  handle?: (body: Record<string, unknown>) => HandleEventsResult
): ConnectorSpec => ({
  metadata: {
    id: '.example',
    displayName: 'Example',
    description: 'Example',
    minimumLicense: 'enterprise',
    supportedFeatureIds: ['workflows'],
  },
  auth: { types: ['none'] },
  test: { enabled: false, handler: async () => ({}) },
  actions: {},
  events: {
    headers: ['x-delivery'],
    definitions: {
      created: {
        eventId: 'example.created',
        title: 'Created',
        description: 'Created',
        eventSchema: z.object({ id: z.string() }),
      },
      deleted: {
        eventId: 'example.deleted',
        title: 'Deleted',
        description: 'Deleted',
        eventSchema: z.object({ id: z.string() }),
      },
    },
    handleEvents: async ({ rawBody, headers, query }) => {
      const body = rawBody as Record<string, unknown>;
      if (handle) {
        return handle(body);
      }
      if (typeof body.challenge === 'string') {
        return { type: 'http', httpResponse: { status: 200, body: { challenge: body.challenge } } };
      }
      if (body.kind !== 'created' && body.kind !== 'deleted') {
        return { type: 'emit', events: [] };
      }
      return {
        type: 'emit',
        events: [
          {
            eventId: `example.${body.kind}`,
            correlationKey: String(headers?.['x-delivery'] ?? query?.delivery ?? 'none'),
            payload: { id: body.id },
          },
        ],
      };
    },
  },
});

const events = (overrides: Partial<ConnectorEvents> = {}): ConnectorEvents => ({
  connectorTypeId: '.example',
  handshake: { body: { challenge: 'abc' }, expect: { status: 200, body: { challenge: 'abc' } } },
  events: {
    created: {
      emits: ['created'],
      headers: { 'X-Delivery': 'd-1' },
      body: { kind: 'created', id: '1' },
    },
    deleted: { emits: ['deleted'], body: { kind: 'deleted', id: '2' } },
    ignored: { emits: [], body: { kind: 'updated', id: '3' } },
  },
  ...overrides,
});

describe('checkEventFixtures', () => {
  it('accepts fixtures that emit what they name, with every event covered and the handshake acked', async () => {
    expect(await checkEventFixtures(connector(), events())).toEqual([]);
  });

  it('reports events other than those a fixture names, and events no fixture emits', async () => {
    const problems = await checkEventFixtures(
      connector(),
      events({
        events: {
          created: { emits: ['deleted'], body: { kind: 'created', id: '1' } },
          unknown: { emits: ['renamed'], body: {} },
        },
      })
    );

    expect(problems).toEqual([
      'created: emits ["example.created"], where the fixture names ["example.deleted"]',
      'unknown: the connector declares no event renamed',
      'No event fixture emits created',
    ]);
  });

  it('reports a payload its event schema rejects, a result Kibana rejects, and a handler that throws', async () => {
    const run = (handle: (body: Record<string, unknown>) => HandleEventsResult) =>
      checkEventFixtures(
        connector(handle),
        events({ handshake: undefined, events: { created: { emits: ['created'], body: {} } } })
      );

    const [invalidPayload] = await run(() => ({
      type: 'emit',
      events: [{ eventId: 'example.created', correlationKey: 'k', payload: { id: 1 } }],
    }));
    const [invalidResult] = await run(() => ({ type: 'emit' }) as unknown as HandleEventsResult);
    const [threw] = await run(() => {
      throw new Error('boom');
    });

    expect(invalidPayload).toMatch(
      /^created: \{"type":"invalid_payload","eventId":"example.created"/
    );
    expect(invalidResult).toMatch(/^created: events: /);
    expect(threw).toBe('created: handleEvents threw: boom');
  });

  it('reports a handshake the connector answers wrongly', async () => {
    const problems = await checkEventFixtures(
      connector(),
      events({ handshake: { body: { challenge: 'abc' }, expect: { status: 200, body: 'abc' } } })
    );

    expect(problems).toEqual([
      'handshake: the connector answers {"type":"http","httpResponse":{"status":200,"body":{"challenge":"abc"}}}, where the vendor needs 200 "abc"',
    ]);
  });

  it('passes the connector only the headers it lists, and the query without the token', async () => {
    const seen: unknown[] = [];
    const spec = connector();
    const { events: declared } = spec;
    if (declared === undefined) {
      throw new Error('The example connector declares events');
    }
    const listening: ConnectorSpec = {
      ...spec,
      events: {
        ...declared,
        handleEvents: async (ctx) => {
          seen.push({ headers: ctx.headers, query: ctx.query, rawBody: ctx.rawBody });
          return { type: 'emit', events: [] };
        },
      },
    };

    await checkEventFixtures(
      listening,
      events({
        handshake: undefined,
        events: {
          form: {
            emits: [],
            contentType: 'application/x-www-form-urlencoded',
            headers: { 'X-Delivery': 'd-1', Authorization: 'Bearer secret' },
            query: { token: 'secret', delivery: 'd-1' },
            body: { kind: 'created' },
          },
        },
      })
    );

    expect(seen).toEqual([
      {
        headers: { 'x-delivery': 'd-1' },
        query: { delivery: 'd-1' },
        rawBody: { kind: 'created' },
      },
    ]);
  });
});

describe('checkConnectorEvents with webhooks', () => {
  let directory: string;

  // An OpenAPI 3.0 snapshot whose webhook body requires `kind`, and `id` unless `idOptional`.
  const record = async ({ idOptional = false } = {}) => {
    await fs.mkdir(path.join(directory, 'snapshots'), { recursive: true });
    await fs.writeFile(
      path.join(directory, 'manifest.json'),
      serializeManifest({
        sources: {
          main: {
            format: 'openapi',
            url: 'https://specs.example.com/openapi.json',
            fetchedAt: '2026-12-12T00:00:00.000Z',
          },
        },
        operations: {},
      })
    );
    await fs.writeFile(
      path.join(directory, 'snapshots', 'main.openapi.json'),
      JSON.stringify({
        openapi: '3.0.3',
        info: { title: 'Example' },
        paths: {},
        'x-webhooks': {
          'item-created': {
            post: {
              requestBody: {
                content: {
                  'application/json': { schema: { $ref: '#/components/schemas/Created' } },
                },
              },
              responses: {},
            },
          },
        },
        components: {
          schemas: {
            Created: {
              type: 'object',
              required: idOptional ? ['kind'] : ['kind', 'id'],
              properties: {
                kind: { type: 'string', enum: ['created'] },
                id: { type: 'string' },
                note: { type: 'string', nullable: true },
              },
            },
          },
        },
      })
    );
  };

  const writeEvents = (body: unknown, name = 'item-created') =>
    fs.writeFile(
      path.join(directory, 'events.json'),
      JSON.stringify({
        handshake: {
          body: { challenge: 'abc' },
          expect: { status: 200, body: { challenge: 'abc' } },
        },
        events: {
          created: { emits: ['created'], webhook: { source: 'main', name }, body },
          deleted: { emits: ['deleted'], body: { kind: 'deleted', id: '2' } },
        },
      })
    );

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'event-fixtures-'));
  });

  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true });
  });

  it('accepts a body that fits its webhook, and bodies sampled from it handled the same way', async () => {
    await record();
    await writeEvents({ kind: 'created', id: '1', note: null });

    expect(await checkConnectorEvents({ connector: connector(), directory })).toEqual([]);
  });

  it("reports a body the webhook's schema rejects", async () => {
    await record();
    await writeEvents({ kind: 'created', id: '1', note: 5 });

    expect(await checkConnectorEvents({ connector: connector(), directory })).toEqual([
      'created: The body of webhook item-created at /note: Instance type "number" is invalid. Expected "string", "null".',
    ]);
  });

  it('reports a field the connector needs that the vendor does not promise', async () => {
    await record({ idOptional: true });
    await writeEvents({ kind: 'created', id: '1' });

    const problems = await checkConnectorEvents({ connector: connector(), directory });

    expect(problems).toEqual([
      expect.stringMatching(
        /^created: on a required-fields-only body of webhook item-created: \{"type":"invalid_payload"/
      ),
    ]);
  });

  it('reports a webhook the snapshot lacks, and webhooks of a connector with no recorded vendor API', async () => {
    await writeEvents({ kind: 'created', id: '1' }, 'item-renamed');
    expect(await checkConnectorEvents({ connector: connector(), directory })).toEqual([
      "created: needs the vendor's spec, but the connector has no recorded vendor API",
    ]);

    await record();
    expect(await checkConnectorEvents({ connector: connector(), directory })).toEqual([
      'created: main describes no body of webhook item-renamed',
    ]);
  });
});
