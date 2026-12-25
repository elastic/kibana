/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import type { KbnClient } from '@kbn/scout';
import { getDataSetByIdApiPath, getDataSourceByIdApiPath } from '../../../common';

export const S3_ACCESS_KEY = 'AKIAIOSFODNN7EXAMPLE';
export const S3_SECRET_KEY = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';

export interface DataSetRequestBody {
  readonly data_source: string;
  readonly resource: string;
  readonly description?: string;
  readonly settings?: Readonly<Record<string, unknown>>;
}

/** A name with a random suffix, so concurrent runs don't collide. */
export const getUniqueName = (prefix: string): string => `${prefix}-${randomUUID().slice(0, 8)}`;

/** Creates an S3 data source with example access keys through the Kibana API. */
export const createS3DataSource = async (
  kbnClient: KbnClient,
  name: string,
  description: string
): Promise<void> => {
  await kbnClient.request({
    method: 'PUT',
    path: getDataSourceByIdApiPath(name),
    body: {
      type: 's3',
      description,
      settings: { access_key: S3_ACCESS_KEY, secret_key: S3_SECRET_KEY },
    },
  });
};

/** Creates or replaces a dataset through the Kibana API. */
export const putDataSet = async (
  kbnClient: KbnClient,
  name: string,
  body: DataSetRequestBody
): Promise<void> => {
  await kbnClient.request({ method: 'PUT', path: getDataSetByIdApiPath(name), body });
};

/** Reads a dataset through the Kibana API. */
export const getDataSet = async <DataSet>(kbnClient: KbnClient, name: string): Promise<DataSet> => {
  const { data } = await kbnClient.request<{ datasets: DataSet[] }>({
    method: 'GET',
    path: getDataSetByIdApiPath(name),
  });
  const [dataSet] = data.datasets;
  return dataSet;
};

/**
 * Deletes the named datasets, then the named data sources. Names left `undefined` by a test that
 * stopped early are skipped, and failures are ignored so the rest is still removed.
 */
export const deleteDataFederationResources = async (
  kbnClient: KbnClient,
  {
    dataSetNames = [],
    dataSourceNames = [],
  }: {
    dataSetNames?: ReadonlyArray<string | undefined>;
    dataSourceNames?: ReadonlyArray<string | undefined>;
  }
): Promise<void> => {
  const isName = (name: string | undefined): name is string => name !== undefined;
  const paths = [
    ...dataSetNames.filter(isName).map(getDataSetByIdApiPath),
    ...dataSourceNames.filter(isName).map(getDataSourceByIdApiPath),
  ];
  for (const path of paths) {
    try {
      await kbnClient.request({ method: 'DELETE', path });
    } catch {
      // Cleanup is best effort.
    }
  }
};
