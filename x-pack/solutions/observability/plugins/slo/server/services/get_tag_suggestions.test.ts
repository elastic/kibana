/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import { getTagSuggestions } from './get_tag_suggestions';

describe('getTagSuggestions', () => {
  let soClient: jest.Mocked<SavedObjectsClientContract>;

  beforeEach(() => {
    soClient = savedObjectsClientMock.create();
  });

  it('aggregates the tags of the given saved object type', async () => {
    soClient.find.mockResolvedValueOnce({ saved_objects: [], total: 0, per_page: 0, page: 1 });

    await getTagSuggestions(soClient, 'my-type', 500);

    expect(soClient.find).toHaveBeenCalledWith({
      type: 'my-type',
      perPage: 0,
      aggs: { tagsAggs: { terms: { field: 'my-type.attributes.tags', size: 500 } } },
    });
  });

  it('maps the tag buckets to suggestions', async () => {
    soClient.find.mockResolvedValueOnce({
      saved_objects: [],
      total: 0,
      per_page: 0,
      page: 1,
      aggregations: {
        tagsAggs: {
          buckets: [
            { key: 'production', doc_count: 3 },
            { key: 'team-a', doc_count: 1 },
          ],
        },
      },
    });

    await expect(getTagSuggestions(soClient, 'my-type', 500)).resolves.toEqual({
      tags: [
        { label: 'production', value: 'production', count: 3 },
        { label: 'team-a', value: 'team-a', count: 1 },
      ],
    });
  });

  it('returns no tags when the aggregation is missing', async () => {
    soClient.find.mockResolvedValueOnce({ saved_objects: [], total: 0, per_page: 0, page: 1 });

    await expect(getTagSuggestions(soClient, 'my-type', 500)).resolves.toEqual({ tags: [] });
  });
});
