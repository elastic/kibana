/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { join } from 'path';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ConnectorEvents } from '../../emulator/server/event_sender';
import { responseOverridesSchema, toResponseFixtures } from './fixtures';
import { EVENTS, readOptional } from './vendor_api_files';

const requestFields = {
  contentType: lazySchema(() =>
    z.enum(['application/json', 'application/x-www-form-urlencoded', 'text/plain']).optional()
  ),
  headers: lazySchema(() => z.record(z.string(), z.string()).optional()),
  query: lazySchema(() => z.record(z.string(), z.string()).optional()),
  body: lazySchema(() => z.unknown().optional()),
};

const eventFixtureSchema = lazySchema(() =>
  z
    .object({
      ...requestFields,
      description: z.string().optional(),
      /**
       * The webhook of a source's spec that describes the request, which its body must fit and
       * which recording keeps in the source's snapshot.
       */
      webhook: z
        .object({ source: z.string(), name: z.string().min(1) })
        .strict()
        .optional(),
      /** The keys of the event definitions the request emits; empty when the connector ignores it. */
      emits: z.array(z.string()),
      /** Set as runtime fixtures when the event is sent, in fixtures.json's response format. */
      responses: responseOverridesSchema.optional(),
    })
    .strict()
);

/** `vendor_api/events.json`: the events a connector's vendor sends, and its URL handshake. */
export const eventFixturesSchema = lazySchema(() =>
  z
    .object({
      handshake: z
        .object({
          ...requestFields,
          expect: z.object({ status: z.number().int(), body: z.unknown().optional() }).strict(),
        })
        .strict()
        .optional(),
      events: z.record(z.string().regex(/^[\w-]+$/), eventFixtureSchema),
    })
    .strict()
);

export type EventFixtures = z.infer<typeof eventFixturesSchema>;

/** The `events.json` in a connector's `vendor_api` folder, or none when it has no such file. */
export const readEventFixtures = async (directory: string): Promise<EventFixtures | undefined> => {
  const text = await readOptional(join(directory, EVENTS));
  return text ? eventFixturesSchema.parse(JSON.parse(text)) : undefined;
};

/** A connector's event fixtures as the emulator sends them. */
export const toConnectorEvents = (
  connectorTypeId: string,
  { handshake, events }: EventFixtures
): ConnectorEvents => ({
  connectorTypeId,
  ...(handshake === undefined ? {} : { handshake }),
  events: Object.fromEntries(
    Object.entries(events).map(([key, { responses, webhook, ...fixture }]) => [
      key,
      {
        ...fixture,
        ...(responses === undefined ? {} : { responses: toResponseFixtures(responses) }),
      },
    ])
  ),
});

/** The names of the webhooks the event fixtures name, by source. */
export const webhooksBySource = (fixtures: EventFixtures | undefined): Record<string, string[]> => {
  const bySource: Record<string, Set<string>> = {};
  for (const { webhook } of Object.values(fixtures?.events ?? {})) {
    if (webhook) {
      (bySource[webhook.source] ??= new Set()).add(webhook.name);
    }
  }
  return Object.fromEntries(
    Object.entries(bySource).map(([source, names]) => [source, [...names].sort()])
  );
};
