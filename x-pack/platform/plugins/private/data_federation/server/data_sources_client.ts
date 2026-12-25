/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import type { ElasticsearchClient } from '@kbn/core/server';

import { DATA_SOURCE_BY_ID_PATH, ES_DATA_SOURCES_PATH, type DataSource } from '../common';
import { EsQueryResourceClient } from './es_query_resource_client';
import type { putDataSourceBodySchema } from './routes/data_sources/data_source_schema';

/** Server-side Elasticsearch client for data source management (`/_query/data_source`). */
export class DataSourcesClient extends EsQueryResourceClient<
  DataSource,
  DataSource[],
  TypeOf<typeof putDataSourceBodySchema>
> {
  constructor(esClient: ElasticsearchClient) {
    super(esClient, ES_DATA_SOURCES_PATH, DATA_SOURCE_BY_ID_PATH);
  }
}
