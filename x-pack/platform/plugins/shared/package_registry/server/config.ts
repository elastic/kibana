/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { join } from 'path';
import { offeringBasedSchema, schema, type TypeOf } from '@kbn/config-schema';
import type { PluginConfigDescriptor } from '@kbn/core/server';

export const DEFAULT_REGISTRY_URL = 'https://epr.elastic.co';

// Elastic's public GPG key, committed with this plugin. keys/gpg_key.test.ts checks it is the key
// the Kibana build downloads for Fleet (src/dev/build/tasks/fleet), by its pinned SHA-512.
const DEFAULT_GPG_KEY_PATH = join(__dirname, 'keys/gpg_key_elasticsearch');

// Independent of Fleet's settings for now; each mirrors the Fleet setting named in its comment.
const configSchema = schema.object(
  {
    // Where packages come from: EPR at registryUrl, or a folder at packagesPath. Serverless
    // projects always read EPR: they are never air-gapped and have no folder of their own.
    backend: offeringBasedSchema<'epr' | 'folder'>({
      traditional: schema.oneOf([schema.literal('epr'), schema.literal('folder')]),
      serverless: schema.literal('epr'),
      options: { defaultValue: 'epr' },
    }),
    // xpack.fleet.registryUrl
    registryUrl: schema.uri({ scheme: ['http', 'https'], defaultValue: DEFAULT_REGISTRY_URL }),
    // xpack.fleet.registryProxyUrl. Used by the default reader; a consumer can pass its own.
    proxyUrl: schema.maybe(schema.uri({ scheme: ['http', 'https'] })),
    // TLS for the default reader, as in elasticsearch.ssl. Not in Fleet, which relies on
    // NODE_EXTRA_CA_CERTS. Without `certificateAuthorities`, the Node default trust store applies.
    ssl: schema.object({
      // Paths of PEM files. They replace the default trust store for registry requests.
      certificateAuthorities: schema.maybe(
        schema.oneOf([
          schema.string({ minLength: 1, maxLength: 4096 }),
          schema.arrayOf(schema.string({ minLength: 1, maxLength: 4096 }), {
            minSize: 1,
            maxSize: 100,
          }),
        ])
      ),
      // full: the certificate chain and the host name. certificate: the chain only. none: nothing,
      // which leaves the registry, and the packages it serves, open to interception.
      verificationMode: schema.oneOf(
        [schema.literal('full'), schema.literal('certificate'), schema.literal('none')],
        { defaultValue: 'full' }
      ),
    }),
    // xpack.fleet.packageVerification.gpgKeyPath: Elastic's armored OpenPGP public key.
    gpgKeyPath: schema.string({ defaultValue: DEFAULT_GPG_KEY_PATH, maxLength: 4096 }),
    // xpack.fleet.isAirGapped: no network request is sent. The folder backend still works.
    // Not available on serverless.
    isAirGapped: offeringBasedSchema({
      traditional: schema.boolean(),
      options: { defaultValue: false },
    }),
    // For the folder backend: a folder of <name>-<version>.zip files and their .zip.sig signatures.
    // Not available on serverless.
    packagesPath: offeringBasedSchema({
      traditional: schema.maybe(schema.string({ minLength: 1, maxLength: 4096 })),
    }),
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
