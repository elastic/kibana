/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import { schema } from '@kbn/config-schema';

export const configSchema = schema.object({
  canvas: schema.object({
    enabled: schema.boolean({ defaultValue: false }),
  }),
  /**
   * Outbound client for streams-config-distributor (`PUT /v1/units/<unit-id>`,
   * `POST /v1/units/validate`, `GET /v1/components` and `POST /v1/components/validate`).
   * A unit write and the component catalogue require `url`. When it is unset, those
   * calls log an error and do not run, the unit is not stored, and the catalogue
   * routes answer 503.
   */
  distributor: schema.object(
    {
      url: schema.maybe(schema.uri({ scheme: ['http', 'https'] })),
      ssl: schema.object(
        {
          certificate: schema.maybe(schema.string({ maxLength: 4096 })),
          key: schema.maybe(schema.string({ maxLength: 4096 })),
          certificateAuthorities: schema.maybe(schema.string({ maxLength: 4096 })),
        },
        { defaultValue: {} }
      ),
    },
    { defaultValue: { ssl: {} } }
  ),
  /**
   * Outbound client for streams-pipeline-preview (`POST /v1/units/<unit-id>/preview/sample` and
   * `POST /v1/units/<unit-id>/preview/simulate`). It presents the client certificate of
   * `distributor.ssl`, so it has no `ssl` of its own. When `url` is unset, the preview routes
   * answer 503.
   */
  preview: schema.object(
    {
      url: schema.maybe(schema.uri({ scheme: ['http', 'https'] })),
    },
    { defaultValue: {} }
  ),
  /**
   * Workload Identity Issuer that unit collectors get tokens from for S3 role ARN destinations.
   * Server only: the trust route builds the issuer URL from it and the cloud organization ID.
   */
  wii: schema.object(
    {
      issuerBaseUrl: schema.maybe(
        schema.uri({
          scheme: ['https'],
          validate: (value) => {
            const { username, password, search, hash } = new URL(value);
            // URL drops an empty query, fragment or user info, so the string is checked too.
            if (username || password || search || hash || /[@?#]/.test(value)) {
              return 'must not contain user info, a query or a fragment';
            }
          },
        })
      ),
    },
    { defaultValue: {} }
  ),
  /** Mount directory of the project-controller `streams-encryption-key` Secret. */
  encryptionKey: schema.object(
    {
      path: schema.maybe(schema.string({ maxLength: 4096 })),
    },
    { defaultValue: {} }
  ),
  preconfigured: schema.object({
    enabled: schema.boolean({ defaultValue: true }),
    stream_definitions: schema.arrayOf(schema.any(), { defaultValue: [] }),
  }),
  workers: schema.object({
    patternExtraction: schema.object({
      enabled: schema.boolean({ defaultValue: true }),
      minThreads: schema.number({ defaultValue: 0, min: 0 }),
      maxThreads: schema.number({ defaultValue: 2, min: 1 }),
      maxQueue: schema.number({ defaultValue: 10, min: 1 }),
      idleTimeout: schema.duration({ defaultValue: '30s' }),
      taskTimeout: schema.duration({ defaultValue: '30s' }),
    }),
  }),
});

export type StreamsConfig = TypeOf<typeof configSchema>;

export type PatternExtractionWorkerConfig = StreamsConfig['workers']['patternExtraction'];

/**
 * The following map is passed to the server plugin setup under the
 * exposeToBrowser: option, and controls which of the above config
 * keys are allow-listed to be available in the browser config.
 *
 * NOTE: anything exposed here will be visible in the UI dev tools,
 * and therefore MUST NOT be anything that is sensitive information!
 */
export const exposeToBrowserConfig = {} as const;

// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface StreamsPublicConfig {}
