/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEntitySourceApiKeyIds } from './get_entity_source_api_key_ids';
import { watchlistEntitySourceTypeName } from './entity_source_type';

const source = (apiKeyId?: string | null) => ({ attributes: { apiKeyId } });

const createRepository = (pages: Array<Array<ReturnType<typeof source>>>) => {
  const close = jest.fn().mockResolvedValue(undefined);
  const createPointInTimeFinder = jest.fn().mockReturnValue({
    find: async function* find() {
      for (const saved_objects of pages) {
        yield { saved_objects };
      }
    },
    close,
  });
  return { repository: { createPointInTimeFinder } as never, createPointInTimeFinder, close };
};

describe('getEntitySourceApiKeyIds', () => {
  it('collects the key ids from every page', async () => {
    const { repository } = createRepository([[source('a'), source('b')], [source('c')]]);

    await expect(getEntitySourceApiKeyIds(repository)).resolves.toEqual(
      new Set(['a', 'b', 'c'])
    );
  });

  it('ignores entity sources without a key', async () => {
    const { repository } = createRepository([[source('a'), source(null), source(undefined)]]);

    await expect(getEntitySourceApiKeyIds(repository)).resolves.toEqual(new Set(['a']));
  });

  it('reads the Watchlist entity source type in all spaces', async () => {
    const { repository, createPointInTimeFinder } = createRepository([[]]);

    await getEntitySourceApiKeyIds(repository);

    expect(createPointInTimeFinder).toHaveBeenCalledWith(
      expect.objectContaining({
        type: watchlistEntitySourceTypeName,
        namespaces: ['*'],
        fields: ['apiKeyId'],
      })
    );
  });

  it('closes the finder when it is done', async () => {
    const { repository, close } = createRepository([[source('a')]]);

    await getEntitySourceApiKeyIds(repository);

    expect(close).toHaveBeenCalledTimes(1);
  });
});
