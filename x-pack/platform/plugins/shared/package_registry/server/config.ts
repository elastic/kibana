/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { dirname, join } from 'path';
import { schema, type TypeOf } from '@kbn/config-schema';
import type { PluginConfigDescriptor } from '@kbn/core/server';

export const DEFAULT_REGISTRY_URL = 'https://epr.elastic.co';

// The Elastic GPG key that the Kibana build downloads into the Fleet plugin
// (src/dev/build/tasks/fleet), the default of xpack.fleet.packageVerification.gpgKeyPath.
// Only the file is read: no Fleet code runs. Development builds do not have it.
const DEFAULT_GPG_KEY_PATH = join(
  dirname(require.resolve('@kbn/fleet-plugin/package.json')),
  'target/keys/GPG-KEY-elasticsearch'
);

// Independent of Fleet's settings for now; each mirrors the Fleet setting named in its comment.
const configSchema = schema.object({
  // The kind of registry at registryUrl. Only EPR for now.
  backend: schema.oneOf([schema.literal('epr')], { defaultValue: 'epr' }),
  // xpack.fleet.registryUrl
  registryUrl: schema.uri({ scheme: ['http', 'https'], defaultValue: DEFAULT_REGISTRY_URL }),
  // xpack.fleet.registryProxyUrl. Used by the default reader; a consumer can pass its own.
  proxyUrl: schema.maybe(schema.uri({ scheme: ['http', 'https'] })),
  // xpack.fleet.packageVerification.gpgKeyPath: Elastic's armored OpenPGP public key.
  gpgKeyPath: schema.string({ defaultValue: DEFAULT_GPG_KEY_PATH, maxLength: 4096 }),
  // xpack.fleet.isAirGapped: no request goes to the registry.
  isAirGapped: schema.boolean({ defaultValue: false }),
});

export type PackageRegistryConfig = TypeOf<typeof configSchema>;

export const config: PluginConfigDescriptor<PackageRegistryConfig> = {
  schema: configSchema,
};
