/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';

export const storageResponseError = (statusCode: number): errors.ResponseError =>
  new errors.ResponseError({
    body: {},
    statusCode,
    headers: {},
    warnings: [],
    meta: {} as never,
  });

export const mockLegacyStorageGet = ({
  get,
  search,
}: {
  get: jest.Mock;
  search: jest.Mock;
}): void => {
  get.mockImplementation(async ({ id }: { id: string }) => {
    const lastSearch = await search.mock.results.at(-1)?.value;
    const hit = lastSearch?.hits.hits.find(({ _id }: { _id: string }) => _id === id);
    if (!hit) {
      throw storageResponseError(404);
    }
    return { ...hit, _seq_no: 0, _primary_term: 1 };
  });
};
