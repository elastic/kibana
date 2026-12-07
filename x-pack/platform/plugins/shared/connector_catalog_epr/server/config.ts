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
  // The registry, its key and its proxy come from xpack.packageRegistry.*.
  packageName: schema.string({ defaultValue: 'kibana_connector_specs', maxLength: 256 }),
  // Bounds the unpacked size of the catalog. Downloads use the actions catalog request limits.
  maxPackageSize: schema.byteSize({ defaultValue: '10mb' }),
  // Also syncs versions with a prerelease tag, such as 2.0.0-beta.1 or a dev build. Off, as in
  // Fleet, where prereleases are opt-in.
  includePrerelease: schema.boolean({ defaultValue: false }),
});

export type ConnectorCatalogEprConfig = TypeOf<typeof configSchema>;

export const config: PluginConfigDescriptor<ConnectorCatalogEprConfig> = {
  schema: configSchema,
};
