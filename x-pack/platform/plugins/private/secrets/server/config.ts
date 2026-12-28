/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { TypeOf } from '@kbn/config-schema';
import type { PluginConfigDescriptor } from '@kbn/core/server';

const verificationModeSchema = schema.oneOf(
  [schema.literal('none'), schema.literal('certificate'), schema.literal('full')],
  { defaultValue: 'full' }
);

const PROXY_HOSTS_CONFLICT_MESSAGE =
  'proxyBypassHosts and proxyOnlyHosts cannot be used at the same time';

/** The network settings of secret providers, named as the ones of connectors (`xpack.actions`). */
const providersConfigSchema = schema.object(
  {
    /** The proxy the requests of secret providers go through. Without it they connect directly. */
    proxyUrl: schema.maybe(schema.uri({ scheme: ['http', 'https'] })),
    proxyHeaders: schema.maybe(schema.recordOf(schema.string(), schema.string())),
    /** The hosts that are reached directly even though a proxy is set. */
    proxyBypassHosts: schema.maybe(schema.arrayOf(schema.string({ hostname: true }))),
    /** The only hosts that are reached through the proxy. */
    proxyOnlyHosts: schema.maybe(schema.arrayOf(schema.string({ hostname: true }))),
    ssl: schema.object({
      /** How the certificate of a secret provider is verified. */
      verificationMode: verificationModeSchema,
      /** How the certificate of the proxy is verified. */
      proxyVerificationMode: verificationModeSchema,
    }),
    responseTimeout: schema.duration({ min: '1ms', defaultValue: '60s' }),
    maxResponseContentLength: schema.byteSize({ min: '1b', defaultValue: '1mb' }),
  },
  {
    validate: ({ proxyBypassHosts, proxyOnlyHosts }) =>
      proxyBypassHosts && proxyOnlyHosts ? PROXY_HOSTS_CONFLICT_MESSAGE : undefined,
  }
);

export type SecretProvidersConfig = TypeOf<typeof providersConfigSchema>;

const configSchema = schema.object({
  /** Off by default while secrets are in development. */
  enabled: schema.boolean({ defaultValue: false }),
  providers: providersConfigSchema,
});

export type SecretsConfig = TypeOf<typeof configSchema>;

export const config: PluginConfigDescriptor<SecretsConfig> = {
  schema: configSchema,
};
