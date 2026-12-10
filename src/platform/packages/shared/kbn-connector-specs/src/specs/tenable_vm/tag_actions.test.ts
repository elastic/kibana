/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, ASSET_ID, TAG_ID, httpError, mockClient, parses, run, sent } from './test_helpers';

describe('listTagValues', () => {
  it('sends the filter as f with the paging inputs', async () => {
    mockClient.request.mockResolvedValue({ data: { values: [], pagination: { total: 0 } } });
    await run('listTagValues', { filter: 'category_name:eq:soar_test', limit: 10, offset: 10 });
    expect(sent()).toEqual({
      method: 'GET',
      url: `${API}/tags/values`,
      params: { f: 'category_name:eq:soar_test', limit: 10, offset: 10, sort: undefined },
    });
  });

  it('sends a default limit of 50 and rejects a limit above 200', async () => {
    mockClient.request.mockResolvedValue({ data: { values: [], pagination: { total: 0 } } });
    await run('listTagValues', {});
    expect(sent().params).toEqual(expect.objectContaining({ limit: 50 }));
    expect(parses('listTagValues', { limit: 201 })).toBe(false);
    expect(parses('listTagValues', { limit: 200 })).toBe(true);
  });
});

describe('listAssetTags', () => {
  it('reads the tag assignments of one asset', async () => {
    mockClient.request.mockResolvedValue({ data: { tags: [{ value_uuid: TAG_ID }] } });
    expect(await run('listAssetTags', { assetUuid: ASSET_ID })).toEqual({
      tags: [{ value_uuid: TAG_ID }],
    });
    expect(sent()).toEqual({ method: 'GET', url: `${API}/tags/assets/${ASSET_ID}/assignments` });
  });

  it('rejects an asset UUID that is not a UUID', () => {
    expect(parses('listAssetTags', { assetUuid: '..' })).toBe(false);
  });
});

describe('tagAssets and untagAssets', () => {
  it('tagAssets sends action add and returns the job uuid', async () => {
    mockClient.request.mockResolvedValue({ data: { job_uuid: 'job-1' } });
    expect(await run('tagAssets', { assets: [ASSET_ID], tags: [TAG_ID] })).toEqual({
      job_uuid: 'job-1',
    });
    expect(sent()).toEqual({
      method: 'POST',
      url: `${API}/tags/assets/assignments`,
      data: { action: 'add', assets: [ASSET_ID], tags: [TAG_ID] },
    });
  });

  it('untagAssets sends action remove', async () => {
    mockClient.request.mockResolvedValue({ data: { job_uuid: 'job-2' } });
    await run('untagAssets', { assets: [ASSET_ID], tags: [TAG_ID] });
    expect(sent().data).toEqual({ action: 'remove', assets: [ASSET_ID], tags: [TAG_ID] });
  });

  it('does not accept the action as an input and needs both lists', () => {
    expect(parses('tagAssets', { assets: [ASSET_ID], tags: [TAG_ID], action: 'remove' })).toBe(
      false
    );
    expect(parses('untagAssets', { assets: [ASSET_ID], tags: [] })).toBe(false);
    expect(parses('tagAssets', { assets: ['not-a-uuid'], tags: [TAG_ID] })).toBe(false);
  });

  it('throws HTTP 400 for an unknown asset', async () => {
    mockClient.request.mockRejectedValue(httpError(400, { message: 'Asset not found' }));
    await expect(run('tagAssets', { assets: [ASSET_ID], tags: [TAG_ID] })).rejects.toThrow(
      'tagAssets failed (HTTP 400): Asset not found'
    );
  });

  it('untagAssets throws HTTP 400 for an unknown asset', async () => {
    mockClient.request.mockRejectedValue(httpError(400, { message: 'Asset not found' }));
    await expect(run('untagAssets', { assets: [ASSET_ID], tags: [TAG_ID] })).rejects.toThrow(
      'untagAssets failed (HTTP 400): Asset not found'
    );
  });
});
