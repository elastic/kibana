/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Zscaler } from './zscaler';
import { API, httpError, mockClient, run } from './test_helpers';

const category = { id: 'CUSTOM_01', configuredName: 'Blocked sites', urls: ['a.com'] };

describe('URL category actions', () => {
  it('listUrlCategories lists only custom categories by default', async () => {
    mockClient.get.mockResolvedValueOnce({ data: [category] });
    expect(await run('listUrlCategories', {})).toEqual([category]);
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/urlCategories`, {
      params: { customOnly: true, includeOnlyUrlKeywordCounts: undefined },
    });
  });

  it('listUrlCategories lists every category when customOnly is false', async () => {
    mockClient.get.mockResolvedValueOnce({ data: [] });
    await run('listUrlCategories', { customOnly: false });
    expect(mockClient.get.mock.calls[0][1]).toEqual({
      params: { customOnly: false, includeOnlyUrlKeywordCounts: undefined },
    });
  });

  it('listUrlCategories passes includeOnlyUrlKeywordCounts', async () => {
    mockClient.get.mockResolvedValueOnce({ data: [] });
    await run('listUrlCategories', { includeOnlyUrlKeywordCounts: false });
    expect(mockClient.get.mock.calls[0][1]).toEqual({
      params: { customOnly: true, includeOnlyUrlKeywordCounts: false },
    });
  });

  it('getUrlCategory reads one category and throws on an unknown id', async () => {
    mockClient.get.mockResolvedValueOnce({ data: category });
    expect(await run('getUrlCategory', { categoryId: 'CUSTOM_01' })).toEqual(category);
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/urlCategories/CUSTOM_01`);
    mockClient.get.mockRejectedValueOnce(httpError(404));
    await expect(run('getUrlCategory', { categoryId: 'CUSTOM_99' })).rejects.toThrow(
      'status code 404'
    );
  });

  it.each([
    ['addUrlToCategory', 'ADD_TO_LIST'],
    ['removeUrlFromCategory', 'REMOVE_FROM_LIST'],
  ])('%s always sends action %s with id, configuredName and urls', async (name, action) => {
    mockClient.put.mockResolvedValueOnce({ data: category });
    const result = await run(name, {
      categoryId: 'CUSTOM_01',
      configuredName: 'Blocked sites',
      urls: ['b.com'],
    });
    expect(mockClient.put).toHaveBeenCalledWith(
      `${API}/urlCategories/CUSTOM_01`,
      { id: 'CUSTOM_01', configuredName: 'Blocked sites', urls: ['b.com'] },
      { params: { action } }
    );
    expect(result).toEqual(category);
  });

  it('category edits accept only custom ids and getUrlCategory only safe ids', () => {
    const edit = Zscaler.actions.addUrlToCategory.input;
    const base = { configuredName: 'x', urls: ['a.com'] };
    expect(edit.safeParse({ ...base, categoryId: 'CUSTOM_256' }).success).toBe(true);
    expect(edit.safeParse({ ...base, categoryId: 'OTHER_ADULT_MATERIAL' }).success).toBe(false);
    for (const categoryId of ['CUSTOM_1', 'CUSTOM_000', 'CUSTOM_257']) {
      expect(edit.safeParse({ ...base, categoryId }).success).toBe(false);
    }
    const get = Zscaler.actions.getUrlCategory.input;
    for (const categoryId of ['..', 'CUSTOM_01/x', 'custom_01', '%2e%2e', '']) {
      expect(get.safeParse({ categoryId }).success).toBe(false);
    }
  });
});
