/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginConfigDescriptor } from '@kbn/core/server';
import { schema, type TypeOf } from '@kbn/config-schema';

export const DEFAULT_ELASTIC_DOCS_URL = 'https://www.elastic.co/docs';

export const configSchema = schema.object({
  enabled: schema.boolean({ defaultValue: true }),
  /**
   * The built-in Elastic documentation tools read the public docs at www.elastic.co.
   * Set `enabled: false` on deployments that must not call out to the internet.
   */
  elasticDocs: schema.object({
    enabled: schema.boolean({ defaultValue: true }),
    url: schema.uri({ defaultValue: DEFAULT_ELASTIC_DOCS_URL, scheme: ['https', 'http'] }),
  }),
});

export type PluginConfig = TypeOf<typeof configSchema>;
export type ElasticDocsConfig = PluginConfig['elasticDocs'];

export const config: PluginConfigDescriptor<PluginConfig> = {
  schema: configSchema,
};
