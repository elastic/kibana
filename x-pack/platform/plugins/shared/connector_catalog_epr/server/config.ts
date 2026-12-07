/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { dirname, join } from 'path';
import { schema, type TypeOf } from '@kbn/config-schema';
import type { PluginConfigDescriptor } from '@kbn/core/server';

// The Elastic GPG key that the Kibana build downloads into the Fleet plugin
// (src/dev/build/tasks/fleet), the default of xpack.fleet.packageVerification.gpgKeyPath.
// Only the file is read: no Fleet code runs. Development builds do not have it.
const DEFAULT_GPG_KEY_PATH = join(
  dirname(require.resolve('@kbn/fleet-plugin/package.json')),
  'target/keys/GPG-KEY-elasticsearch'
);

const configSchema = schema.object({
  enabled: schema.boolean({ defaultValue: false }),
  // Own setting. It does not read xpack.fleet.registryUrl.
  registryUrl: schema.uri({ scheme: ['http', 'https'], defaultValue: 'https://epr.elastic.co' }),
  packageName: schema.string({ defaultValue: 'kibana_connector_specs', maxLength: 256 }),
  // Armored OpenPGP public key that checks the EPR package signature, the trust root of the
  // catalog. Same key as Fleet by default.
  gpgKeyPath: schema.string({ defaultValue: DEFAULT_GPG_KEY_PATH, maxLength: 4096 }),
  // Bounds the unpacked size of the catalog. Downloads use the actions catalog request limits.
  maxPackageSize: schema.byteSize({ defaultValue: '10mb' }),
});

export type ConnectorCatalogEprConfig = TypeOf<typeof configSchema>;

export const config: PluginConfigDescriptor<ConnectorCatalogEprConfig> = {
  schema: configSchema,
};
