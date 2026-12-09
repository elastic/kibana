/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getFindItemsFromContentClient } from './get_find_items_from_content_client';

describe('getFindItemsFromContentClient', () => {
  const hits = [{ id: '1', type: 'search', attributes: { title: 'foo' }, references: [] }];
  const mSearch = jest.fn();

  beforeEach(() => {
    mSearch.mockReset().mockResolvedValue({ hits, pagination: { total: 1 } });
  });

  it('maps find params to an mSearch request and returns the hits', async () => {
    const findItems = getFindItemsFromContentClient({ mSearch } as never);

    const result = await findItems({
      types: ['search', 'vis'],
      search: 'abc*',
      tags: { included: ['tag1'] },
      limit: 10,
    });

    expect(mSearch).toHaveBeenCalledWith({
      contentTypes: [{ contentTypeId: 'search' }, { contentTypeId: 'vis' }],
      query: { text: 'abc*', tags: { included: ['tag1'] }, limit: 10 },
    });
    expect(result).toEqual({ hits });
  });

  it('omits tags when none are provided', async () => {
    const findItems = getFindItemsFromContentClient({ mSearch } as never);

    await findItems({ types: ['search'], limit: 10 });

    expect(mSearch).toHaveBeenCalledWith({
      contentTypes: [{ contentTypeId: 'search' }],
      query: { text: undefined, limit: 10 },
    });
  });
});
