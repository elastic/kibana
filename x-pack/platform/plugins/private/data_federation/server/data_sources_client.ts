/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import type { ElasticsearchClient } from '@kbn/core/server';

import {
  DATA_SOURCE_BY_ID_PATH,
  ES_DATA_SOURCES_PATH,
  resolveByIdPath,
  type DataSource,
} from '../common';
import type { putDataSourceBodySchema } from './routes/data_sources/data_source_schema';

/**
 * Server-side Elasticsearch client for data source management.
 * Pass a scoped cluster client (`asCurrentUser`, `asInternalUser`, etc.) to the request context.
 */

export class DataSourcesClient {
  constructor(private readonly esClient: ElasticsearchClient) {}

  /**
   * Calls Elasticsearch `GET /_query/datasource`.
   */
  public async getAll(): Promise<DataSource[]> {
    return this.esClient.transport.request({
      method: 'GET',
      path: ES_DATA_SOURCES_PATH,
    });
  }

  /**
   * Calls Elasticsearch `GET /_query/datasource/{id}`.
   */
  public async get(id: string): Promise<DataSource> {
    return this.esClient.transport.request({
      method: 'GET',
      path: resolveByIdPath(DATA_SOURCE_BY_ID_PATH, id),
    });
  }

  /**
   * Calls Elasticsearch `PUT /_query/datasource/{id}` (create or update a data source).
   */
  public async put(id: string, body: TypeOf<typeof putDataSourceBodySchema>): Promise<void> {
    return this.esClient.transport.request({
      method: 'PUT',
      path: resolveByIdPath(DATA_SOURCE_BY_ID_PATH, id),
      body,
    });
  }

  /**
   * Calls Elasticsearch `DELETE /_query/datasource/{id}`.
   */
  public async delete(id: string): Promise<void> {
    return this.esClient.transport.request({
      method: 'DELETE',
      path: resolveByIdPath(DATA_SOURCE_BY_ID_PATH, id),
    });
  }
}
