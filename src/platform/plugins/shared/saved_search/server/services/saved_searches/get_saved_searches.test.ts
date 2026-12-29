/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { SavedObject } from '@kbn/core/server';
import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import type { ISearchStartSearchSource } from '@kbn/data-plugin/common';
import type { DiscoverSessionAttributes } from '../../saved_objects';
import { getSavedSearch } from './get_saved_searches';

const createTab = (id: string, columns: string[], query: string) => ({
  id,
  label: `Tab ${id}`,
  attributes: {
    columns,
    sort: [[columns[0], 'asc']],
    kibanaSavedObjectMeta: {
      searchSourceJSON: JSON.stringify({
        query: { query, language: 'kuery' },
        indexRefName: `tab_${id}.kibanaSavedObjectMeta.searchSourceJSON.index`,
      }),
    },
  },
});

const discoverSession = {
  id: 'discover-session-id',
  type: 'search',
  attributes: {
    title: 'Discover session',
    description: 'A session with tabs',
    tabs: [
      createTab('tab-1', ['first'], 'status:200'),
      createTab('tab-2', ['second', 'other'], 'status:500'),
      createTab('tab-3', ['third'], 'status:404'),
    ],
  },
  references: ['tab-1', 'tab-2', 'tab-3'].map((id) => ({
    name: `tab_${id}.kibanaSavedObjectMeta.searchSourceJSON.index`,
    type: 'index-pattern',
    id: `data-view-of-${id}`,
  })),
} as unknown as SavedObject<DiscoverSessionAttributes>;

describe('getSavedSearch', () => {
  const savedObjects = savedObjectsClientMock.create();
  const searchSourceStart = {
    create: jest.fn().mockResolvedValue({}),
  } as unknown as jest.Mocked<ISearchStartSearchSource>;
  const deps = { savedObjects, searchSourceStart };

  beforeEach(() => {
    jest.clearAllMocks();
    savedObjects.get.mockResolvedValue(discoverSession);
  });

  it('loads the first tab by default', async () => {
    const savedSearch = await getSavedSearch('discover-session-id', deps);

    expect(savedSearch.columns).toEqual(['first']);
    expect(searchSourceStart.create).toHaveBeenCalledWith(
      expect.objectContaining({
        index: 'data-view-of-tab-1',
        query: { query: 'status:200', language: 'kuery' },
      })
    );
  });

  it('loads the requested tab, with its own data view', async () => {
    const savedSearch = await getSavedSearch('discover-session-id', deps, { tabId: 'tab-2' });

    expect(savedSearch.columns).toEqual(['second', 'other']);
    expect(savedSearch.sort).toEqual([['second', 'asc']]);
    expect(searchSourceStart.create).toHaveBeenCalledWith(
      expect.objectContaining({
        index: 'data-view-of-tab-2',
        query: { query: 'status:500', language: 'kuery' },
      })
    );
  });

  it.each([
    ['a tab that the session does not have', 'unsaved-tab'],
    ['a new tab', 'new'],
    ['no tab', undefined],
  ])('loads the first tab for %s', async (_description, tabId) => {
    const savedSearch = await getSavedSearch('discover-session-id', deps, { tabId });

    expect(savedSearch.columns).toEqual(['first']);
    expect(searchSourceStart.create).toHaveBeenCalledWith(
      expect.objectContaining({ index: 'data-view-of-tab-1' })
    );
  });

  it('keeps the data of the session, and all of its tabs with the loaded one first', async () => {
    const savedSearch = await getSavedSearch('discover-session-id', deps, { tabId: 'tab-3' });

    expect(savedSearch.title).toBe('Discover session');
    expect(savedSearch.description).toBe('A session with tabs');
    expect(savedSearch.tabs?.map(({ id }) => id)).toEqual(['tab-3', 'tab-1', 'tab-2']);
  });
});
