/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createMemoryHistory } from 'history';
import { matchPath } from 'react-router-dom';

import {
  CLONE_DATASET_PATH,
  DATASETS_DATA_SOURCE_PARAM,
  DATASETS_PATH,
  findDatasetByRouteParam,
  getCloneDatasetPath,
  getDatasetsPathForDataSource,
} from './app_paths';

const getRouteParam = (datasetName: string): string => {
  const history = createMemoryHistory({ initialEntries: [getCloneDatasetPath(datasetName)] });
  const match = matchPath<{ datasetName: string }>(history.location.pathname, {
    path: CLONE_DATASET_PATH,
    exact: true,
  });
  if (!match) {
    throw new Error(`Clone path did not match for ${datasetName}`);
  }
  return match.params.datasetName;
};

describe('findDatasetByRouteParam', () => {
  it.each(['logs', 'logs%', 'logs%2', 'a@b', 'a&b=c+d$e;f', '日本'])(
    'finds the dataset named %p from its route param',
    (name) => {
      const dataSets = [{ name: 'other' }, { name }];

      expect(findDatasetByRouteParam(dataSets, getRouteParam(name))).toEqual({ name });
    }
  );

  it('returns undefined when no dataset matches', () => {
    expect(findDatasetByRouteParam([{ name: 'logs' }], getRouteParam('missing'))).toBeUndefined();
  });
});

describe('getDatasetsPathForDataSource', () => {
  it.each(['ds1', 'my source', 'a&b=c', 'x/y?z#w', '日本'])(
    'round-trips the data source name %p through the query string',
    (name) => {
      const history = createMemoryHistory({ initialEntries: [getDatasetsPathForDataSource(name)] });

      expect(history.location.pathname).toBe(DATASETS_PATH);
      expect(new URLSearchParams(history.location.search).get(DATASETS_DATA_SOURCE_PARAM)).toBe(
        name
      );
    }
  );
});
