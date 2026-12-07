/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { join } from 'path';
import { schema, type TypeOf } from '@kbn/config-schema';
import type { PluginConfigDescriptor } from '@kbn/core/server';

export const DEFAULT_REGISTRY_URL = 'https://epr.elastic.co';

// The Elastic GPG key that the Kibana build downloads into this plugin (src/dev/build/tasks),
// the same file as the default of xpack.fleet.packageVerification.gpgKeyPath. Development
// checkouts do not have it.
const DEFAULT_GPG_KEY_PATH = join(__dirname, '../target/keys/GPG-KEY-elasticsearch');

// Independent of Fleet's settings for now; each mirrors the Fleet setting named in its comment.
const configSchema = schema.object(
  {
    // Where packages come from: EPR at registryUrl, or a folder at packagesPath.
    backend: schema.oneOf([schema.literal('epr'), schema.literal('folder')], {
      defaultValue: 'epr',
    }),
    // xpack.fleet.registryUrl
    registryUrl: schema.uri({ scheme: ['http', 'https'], defaultValue: DEFAULT_REGISTRY_URL }),
    // xpack.fleet.registryProxyUrl. Used by the default reader; a consumer can pass its own.
    proxyUrl: schema.maybe(schema.uri({ scheme: ['http', 'https'] })),
    // xpack.fleet.packageVerification.gpgKeyPath: Elastic's armored OpenPGP public key.
    gpgKeyPath: schema.string({ defaultValue: DEFAULT_GPG_KEY_PATH, maxLength: 4096 }),
    // xpack.fleet.isAirGapped: no network request is sent. The folder backend still works.
    isAirGapped: schema.boolean({ defaultValue: false }),
    // For the folder backend: a folder of <name>-<version>.zip files and their .zip.sig signatures.
    packagesPath: schema.maybe(schema.string({ minLength: 1, maxLength: 4096 })),
  },
  {
    validate: ({ backend, packagesPath }) =>
      backend === 'folder' && !packagesPath
        ? 'packagesPath is required when backend is "folder"'
        : undefined,
  }
);

export type PackageRegistryConfig = TypeOf<typeof configSchema>;

export const config: PluginConfigDescriptor<PackageRegistryConfig> = {
  schema: configSchema,
};
