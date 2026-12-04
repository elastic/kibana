/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart } from '@kbn/core/public';
import { getESQLQueryColumnsRaw } from '@kbn/esql-utils';
import { i18n } from '@kbn/i18n';
import type { ISearchGeneric } from '@kbn/search-types';

import type { DataSetWithName, DatasetField, ResourceStateAction } from '../common';
import {
  DATA_SETS_LIST_ROUTE_PATH,
  getDataSetByIdApiPath,
  getDataSetStateApiPath,
  validateIndexNameRules,
} from '../common';
import { getDatasetEsqlQuery } from './get_dataset_esql_query';
import { buildDatasetRequestBody } from './dataset_request';

interface GetDataSetsResponse {
  data_sets: DataSetWithName[];
}

/**
 * Browser client for data set management HTTP APIs (mirrors {@link SampleDataSetsClient} shape).
 * Uses internal routes that proxy to Elasticsearch.
 */
export class DatasetsClient {
  constructor(
    private readonly http: HttpStart,
    private readonly search: ISearchGeneric
  ) {}

  public async get(): Promise<DataSetWithName[]> {
    const body = await this.http.get<GetDataSetsResponse>(DATA_SETS_LIST_ROUTE_PATH);
    return body.data_sets;
  }

  public async add(dataSet: DataSetWithName): Promise<void> {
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
    });
  }

  /**
   * Deletes each data set whose `name` matches the given name(s).
   * Names are sent as the path id (same convention as {@link DatasetsClient.add}).
   */
  public async delete(names: string | readonly string[]): Promise<void> {
    const list = typeof names === 'string' ? [names] : [...names];
    await Promise.all(list.map((name) => this.http.delete(getDataSetByIdApiPath(name))));
  }

  /** Lists the data set's fields with the ES|QL query `FROM {name} | LIMIT 0`, run by the data plugin's search. */
  public async getFields(name: string, signal?: AbortSignal): Promise<DatasetField[]> {
    const columns = await getESQLQueryColumnsRaw({
      esqlQuery: getDatasetEsqlQuery(name),
      search: this.search,
      signal,
    });
    return columns.map(({ name: fieldName, type }) => ({ name: fieldName, type }));
  }

  /** Opens (`open`) or closes (`close`) each data set whose `name` matches the given name(s). */
  public async setState(
    names: string | readonly string[],
    action: ResourceStateAction
  ): Promise<void> {
    const list = typeof names === 'string' ? [names] : [...names];
    await Promise.all(list.map((name) => this.http.post(getDataSetStateApiPath(name, action))));
  }
}
