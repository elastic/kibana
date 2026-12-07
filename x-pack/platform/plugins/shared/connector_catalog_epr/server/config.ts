/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema, type TypeOf } from '@kbn/config-schema';
import type { PluginConfigDescriptor } from '@kbn/core/server';

const configSchema = schema.object({
  enabled: schema.boolean({ defaultValue: false }),
  // Own setting. It does not read xpack.fleet.registryUrl.
  registryUrl: schema.uri({ scheme: ['http', 'https'], defaultValue: 'https://epr.elastic.co' }),
  packageName: schema.string({ defaultValue: 'kibana_connector_specs', maxLength: 256 }),
  // Armored OpenPGP public key of the EPR package signature. Optional: the actions plugin checks
  // the signed catalog manifest in any case.
  publicKeyPath: schema.maybe(schema.string({ maxLength: 4096 })),
  requestTimeout: schema.duration({ defaultValue: '30s' }),
  // Bounds each download and the unpacked size of the package.
  maxPackageSize: schema.byteSize({ defaultValue: '10mb' }),
});

export type ConnectorCatalogEprConfig = TypeOf<typeof configSchema>;

export const config: PluginConfigDescriptor<ConnectorCatalogEprConfig> = {
  schema: configSchema,
};
