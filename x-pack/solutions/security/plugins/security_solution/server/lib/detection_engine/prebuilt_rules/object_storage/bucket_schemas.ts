/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';

const MAX_EVENTS = 200_000;
const MAX_SEGMENTS = 10_000;
const MAX_PACKS = 10_000;
const MAX_HISTORY_VERSIONS = 100_000;

const sha256Ref = () => z.string().length(71);

const stackRange = () =>
  z.looseObject({
    min: z.string().max(64).nullable(),
    max: z.string().max(64).nullable(),
  });

export const eventSchema = lazySchema(() =>
  z.looseObject({
    seq: z.number(),
    op: z.enum(['publish', 'deprecate', 'revoke']),
    content_type: z.string().max(128),
    item_id: z.string().max(256),
    version: z.number(),
    stack: stackRange().optional(),
    hash: sha256Ref(),
    size: z.number(),
    history: z.looseObject({ hash: sha256Ref(), count: z.number() }).optional(),
  })
);

export const historySchema = lazySchema(() =>
  z.looseObject({
    content_type: z.string().max(128),
    item_id: z.string().max(256),
    versions: z
      .array(
        z.looseObject({
          version: z.number(),
          hash: sha256Ref(),
          status: z.enum(['active', 'deprecated', 'revoked']),
          stack: stackRange().optional(),
        })
      )
      .max(MAX_HISTORY_VERSIONS),
  })
);

export const headSchema = lazySchema(() =>
  z.looseObject({
    spec: z.literal(1),
    channel: z.string().max(64),
    seq: z.number(),
    published_at: z.string().max(64),
    expires_at: z.string().max(64),
    snapshot: z
      .looseObject({ seq: z.number(), manifest: sha256Ref(), size: z.number() })
      .nullable(),
    log: z
      .array(
        z.looseObject({
          first_seq: z.number(),
          last_seq: z.number(),
          hash: sha256Ref(),
          size: z.number(),
        })
      )
      .max(MAX_SEGMENTS),
  })
);

export const segmentSchema = lazySchema(() =>
  z.looseObject({
    spec: z.literal(1),
    channel: z.string().max(64),
    prev: sha256Ref().nullable(),
    events: z.array(eventSchema).max(MAX_EVENTS),
  })
);

export const manifestSchema = lazySchema(() =>
  z.looseObject({
    spec: z.literal(1),
    channel: z.string().max(64),
    seq: z.number(),
    packs: z
      .array(
        z.looseObject({
          name: z.string().max(256),
          hash: sha256Ref(),
          size: z.number(),
          count: z.number(),
        })
      )
      .max(MAX_PACKS),
  })
);

export const objectBodySchema = lazySchema(() =>
  z.looseObject({
    id: z.string().max(512),
    type: z.string().max(128),
    attributes: z.looseObject({ rule_id: z.string().max(256), version: z.number() }),
  })
);

export const packEntrySchema = lazySchema(() =>
  z.object({ event: eventSchema, body: objectBodySchema })
);

export type BucketEvent = z.infer<typeof eventSchema>;
export type BucketHistory = z.infer<typeof historySchema>;
export type BucketHead = z.infer<typeof headSchema>;
export type BucketSegment = z.infer<typeof segmentSchema>;
export type BucketManifest = z.infer<typeof manifestSchema>;
export type BucketObjectBody = z.infer<typeof objectBodySchema>;
export type BucketPackEntry = z.infer<typeof packEntrySchema>;
