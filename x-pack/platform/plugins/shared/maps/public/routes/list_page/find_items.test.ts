/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mapsLibraryClient } from '../../library';
import { findItems } from './find_items';

jest.mock('../../library', () => ({
  mapsLibraryClient: { search: jest.fn() },
}));

const search = mapsLibraryClient.search as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  search.mockResolvedValue({ data: [], meta: { total: 0, page: 1, per_page: 10 } });
});

describe('findItems', () => {
  it('forwards tag references to the server so they apply before the limit', async () => {
    await findItems('', {
      listingLimit: 10,
      references: [{ type: 'tag', id: 'tag-1' }],
      referencesToExclude: [{ type: 'tag', id: 'tag-2' }],
    });

    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({ tags: ['tag-1'], excluded_tags: ['tag-2'] })
    );
  });

  it('leaves tag params undefined when no tag filter is active', async () => {
    await findItems('', { listingLimit: 10 });

    const [params] = search.mock.calls[0];
    expect(params.tags).toBeUndefined();
    expect(params.excluded_tags).toBeUndefined();
  });

  it('passes the search term and listing limit through', async () => {
    await findItems('roads', { listingLimit: 25 });

    expect(search).toHaveBeenCalledWith(expect.objectContaining({ query: 'roads*', per_page: 25 }));
  });

  it('clamps the listing limit to the route maximum', async () => {
    await findItems('', { listingLimit: 5000 });

    expect(search).toHaveBeenCalledWith(expect.objectContaining({ per_page: 1000 }));
  });

  it('maps search results to content list items', async () => {
    search.mockResolvedValue({
      data: [
        {
          id: 'map-1',
          data: { title: 'Roads', description: 'all roads', tags: ['tag-1'] },
          meta: { updated_at: '2026-01-01T00:00:00.000Z', managed: true },
        },
      ],
      meta: { total: 1, page: 1, per_page: 10 },
    });

    await expect(findItems('', { listingLimit: 10 })).resolves.toEqual({
      total: 1,
      hits: [
        {
          id: 'map-1',
          type: 'map',
          updatedAt: '2026-01-01T00:00:00.000Z',
          managed: true,
          references: [{ type: 'tag', id: 'tag-1', name: 'tag-ref-tag-1' }],
          attributes: { title: 'Roads', description: 'all roads' },
        },
      ],
    });
  });

  it('returns an empty result when the search fails', async () => {
    search.mockRejectedValue(new Error('boom'));

    await expect(findItems('', { listingLimit: 10 })).resolves.toEqual({ total: 0, hits: [] });
  });
});
