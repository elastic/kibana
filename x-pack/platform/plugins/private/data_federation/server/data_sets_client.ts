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
  type DataSetWithName,
  type Dataset,
} from '../common';
import { EsQueryResourceClient } from './es_query_resource_client';

/** Server-side Elasticsearch client for data set management (`/_query/dataset`). */
export class DataSetsClient extends EsQueryResourceClient<
  DataSetWithName,
  DataSetWithName[],
  Dataset
> {
  constructor(esClient: ElasticsearchClient) {
    super(esClient, ES_DATA_SETS_PATH, DATA_SET_BY_ID_PATH);
  }

  /** Whether a data set named `id` exists, based on Elasticsearch `GET /_query/dataset/{id}`. */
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
}
