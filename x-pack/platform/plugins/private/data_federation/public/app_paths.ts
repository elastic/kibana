/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const DATASETS_PATH = '/datasets' as const;
export const CREATE_DATASET_PATH = '/datasets/create' as const;
export const EDIT_DATASET_PATH = '/datasets/edit/:datasetName' as const;
export const CLONE_DATASET_PATH = '/datasets/clone/:datasetName' as const;
export const DATA_SOURCES_PATH = '/data_sources' as const;
export const USAGE_PATH = '/usage' as const;

/** Query param on `DATASETS_PATH` that pre-filters the datasets table to one data source. */
export const DATASETS_DATA_SOURCE_PARAM = 'dataSource' as const;

export const getDatasetsPathForDataSource = (dataSourceName: string): string =>
  `${DATASETS_PATH}?${new URLSearchParams({ [DATASETS_DATA_SOURCE_PARAM]: dataSourceName })}`;

export const getEditDatasetPath = (datasetName: string): string =>
  `/datasets/edit/${encodeURIComponent(datasetName)}`;

export const getCloneDatasetPath = (datasetName: string): string =>
  `/datasets/clone/${encodeURIComponent(datasetName)}`;

/**
 * Finds the dataset a `:datasetName` route param refers to. The `history` package runs `decodeURI` on
 * pathnames, so the param is partially decoded and can't be safely decoded again (e.g. `logs%`).
 * Comparing against each name encoded the same way avoids the second decode.
 */
export const findDatasetByRouteParam = <T extends { name: string }>(
  dataSets: readonly T[],
  datasetNameParam: string
): T | undefined =>
  dataSets.find(({ name }) => decodeURI(encodeURIComponent(name)) === datasetNameParam);

export const isDatasetWizardPath = (pathname: string): boolean =>
  pathname === CREATE_DATASET_PATH ||
  pathname.startsWith(`${DATASETS_PATH}/edit/`) ||
  pathname.startsWith(`${DATASETS_PATH}/clone/`);
