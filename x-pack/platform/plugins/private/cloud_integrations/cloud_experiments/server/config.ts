/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import { schema } from '@kbn/config-schema';
import type { PluginConfigDescriptor } from '@kbn/core/server';

const launchDarklySchema = schema.object({
  sdk_key: schema.string({ minLength: 1 }),
  // The browser no longer uses a LaunchDarkly client. Existing configs may still set this.
  client_id: schema.maybe(schema.string({ minLength: 1 })),
  client_log_level: schema.oneOf(
    [
      schema.literal('none'),
      schema.literal('error'),
      schema.literal('warn'),
      schema.literal('info'),
      schema.literal('debug'),
    ],
    { defaultValue: 'none' }
  ),
});

const configSchema = schema.object({
  enabled: schema.boolean({ defaultValue: false }),
  launch_darkly: schema.maybe(launchDarklySchema),
  config_cat: schema.maybe(
    schema.object({
      sdk_key: schema.string({ minLength: 1 }),
      poll_interval: schema.duration({ defaultValue: '5m', min: '10s' }),
    })
  ),

  confidence: schema.maybe(
    schema.object({
      sdk_key: schema.string({ minLength: 1 }),
      // Confidence requires a hex-encoded AES-256 key.
      encryption_key: schema.string({
        validate: (value) =>
          /^[0-9a-fA-F]{64}$/.test(value)
            ? undefined
            : 'must contain exactly 64 hexadecimal characters',
      }),
      poll_interval: schema.duration({ defaultValue: '10s', min: '10s' }),
    })
  ),

  metadata_refresh_interval: schema.duration({ defaultValue: '1h' }),
});

export type CloudExperimentsConfigType = TypeOf<typeof configSchema>;

export const config: PluginConfigDescriptor<CloudExperimentsConfigType> = {
  schema: configSchema,
};
