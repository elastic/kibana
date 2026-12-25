/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { isNotFoundError } from '@kbn/es-errors';

import {
  DATA_SET_BY_ID_PATH,
  ES_DATA_SETS_PATH,
  resolveByIdPath,
  type DataSetWithName,
  type Dataset,
} from '../common';

/**
 * Server-side Elasticsearch client for data set management.
 * Pass a scoped cluster client to the request context.
 */
export class DataSetsClient {
  constructor(private readonly esClient: ElasticsearchClient) {}

  /**
   * Calls Elasticsearch `GET /_query/data_set`.
   */
  public async getAll(): Promise<DataSetWithName[]> {
    return this.esClient.transport.request({
      method: 'GET',
      path: ES_DATA_SETS_PATH,
    });
  }

  /**
   * Calls Elasticsearch `GET /_query/data_set/{id}`.
   */
  public async get(id: string): Promise<DataSetWithName> {
    return this.esClient.transport.request({
      method: 'GET',
      path: resolveByIdPath(DATA_SET_BY_ID_PATH, id),
    });
  }

  /**
   * Whether a data set named `id` exists, based on Elasticsearch `GET /_query/data_set/{id}`.
   */
  public async exists(id: string): Promise<boolean> {
    try {
      await this.get(id);
      return true;
    } catch (error) {
      if (isNotFoundError(error)) {
        return false;
      }
      throw error;
    }
  }

  /**
   * Calls Elasticsearch `PUT /_query/data_set/{id}`, which creates or replaces the data set.
   */
  public async put(id: string, body: Dataset): Promise<void> {
    return this.esClient.transport.request({
      method: 'PUT',
      path: resolveByIdPath(DATA_SET_BY_ID_PATH, id),
      body,
    });
  }

  /**
   * Calls Elasticsearch `DELETE /_query/data_set/{id}`.
   */
  public async delete(id: string): Promise<void> {
    return this.esClient.transport.request({
      method: 'DELETE',
      path: resolveByIdPath(DATA_SET_BY_ID_PATH, id),
    });
  }
}
