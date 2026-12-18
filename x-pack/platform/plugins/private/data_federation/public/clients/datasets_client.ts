/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';

import type { DataSetWithName } from '../../common';
import {
  DATA_SET_BY_ID_PATH,
  DATA_SETS_LIST_ROUTE_PATH,
  getDataSetByIdApiPath,
  validateIndexNameRules,
} from '../../common';
import type { DatasetRequest } from './dataset_request';
import { buildDatasetRequestBody } from './dataset_request';

interface GetDataSetsResponse {
  data_sets: DataSetWithName[];
}

/**
 * Browser client for data set management HTTP APIs (mirrors {@link SampleDataSetsClient} shape).
 * Uses internal routes that proxy to Elasticsearch.
 */
export class DatasetsClient {
  constructor(private readonly http: HttpStart) {}

  public async get(): Promise<DataSetWithName[]> {
    const body = await this.http.get<GetDataSetsResponse>(DATA_SETS_LIST_ROUTE_PATH);
    return body.data_sets;
  }

  /**
   * Saves a data set. With `create`, the server rejects a name that already exists with a 409
   * instead of replacing that data set.
   */
  public async add(
    dataSet: DataSetWithName,
    { create = false }: { create?: boolean } = {}
  ): Promise<void> {
    const { name } = dataSet;
    const nameTrimmed = name.trim();
    if (!nameTrimmed) {
      throw new Error(
        i18n.translate('xpack.dataFederation.errors.dataSetNameRequired', {
          defaultMessage: 'Name is required.',
        })
      );
    }

    const nameValidation = validateIndexNameRules(nameTrimmed);
    if (nameValidation) {
      throw new Error(nameValidation.message);
    }

    await this.http.put(getDataSetByIdApiPath(nameTrimmed), {
      body: JSON.stringify(buildDatasetRequestBody(dataSet)),
      ...(create ? { query: { create: true } } : {}),
    });
  }

  /** The Elasticsearch request that saving the data set sends, for display. */
  public buildRequest(dataSet: DataSetWithName): DatasetRequest {
    return {
      method: 'PUT',
      path: DATA_SET_BY_ID_PATH.replace('{id}', encodeURIComponent(dataSet.name.trim())),
      body: buildDatasetRequestBody(dataSet),
    };
  }

  /**
   * Deletes each data set whose `name` matches the given name(s).
   * Names are sent as the path id (same convention as {@link DatasetsClient.add}).
   */
  public async delete(names: string | readonly string[]): Promise<void> {
    const list = typeof names === 'string' ? [names] : [...names];
    await Promise.all(list.map((name) => this.http.delete(getDataSetByIdApiPath(name))));
  }
}
