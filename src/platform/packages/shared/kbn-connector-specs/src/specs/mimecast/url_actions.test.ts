/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  answer,
  API,
  gatewayFail,
  httpError,
  inputOf,
  mockClient,
  run,
  sent,
} from './test_helpers';

describe('managed URL actions', () => {
  it('createManagedUrl posts the entry and returns the created entry', async () => {
    const entry = { id: 'url-1', domain: 'bad.example', action: 'block', matchType: 'domain' };
    answer({ data: [entry], fail: [] });
    const result = await run('createManagedUrl', {
      url: 'bad.example',
      action: 'block',
      matchType: 'domain',
      comment: 'SOC case 42',
      disableLogClick: true,
    });
    expect(sent()).toEqual({
      method: 'post',
      url: `${API}/api/ttp/url/create-managed-url`,
      data: {
        data: [
          {
            url: 'bad.example',
            action: 'block',
            matchType: 'domain',
            comment: 'SOC case 42',
            disableLogClick: true,
          },
        ],
      },
    });
    expect(result).toEqual({ data: [entry], fail: [] });
  });

  it('createManagedUrl throws the fail[] code of an HTTP 200 answer', async () => {
    answer(gatewayFail('err_managed_url_exists', 'Entry already exists'));
    await expect(run('createManagedUrl', { url: 'bad.example', action: 'block' })).rejects.toThrow(
      'Mimecast createManagedUrl failed: err_managed_url_exists: Entry already exists'
    );
  });

  it('listManagedUrls sends the filters and returns the entries', async () => {
    const body = { data: [{ id: 'url-1', domain: 'bad.example', action: 'block' }], fail: [] };
    answer(body);
    const result = await run('listManagedUrls', {
      domainOrUrl: 'bad.example',
      exactMatch: true,
      filterBy: [{ fieldName: 'overridetype', value: 'blocked' }],
    });
    expect(sent()).toEqual({
      method: 'post',
      url: `${API}/api/ttp/url/get-all-managed-urls`,
      data: {
        data: [
          {
            domainOrUrl: 'bad.example',
            exactMatch: true,
            filterBy: [{ fieldName: 'overridetype', value: 'blocked' }],
          },
        ],
      },
    });
    expect(result).toEqual(body);
  });

  it('listManagedUrls sends pageSize and pageToken as meta.pagination', async () => {
    const body = {
      meta: { pagination: { pageSize: 2, next: 'tok-2' } },
      data: [{ id: 'url-1' }, { id: 'url-2' }],
      fail: [],
    };
    answer(body);
    const result = await run('listManagedUrls', {
      domainOrComment: 'example.com',
      pageSize: 2,
      pageToken: 'tok-1',
    });
    expect(sent()).toEqual({
      method: 'post',
      url: `${API}/api/ttp/url/get-all-managed-urls`,
      data: {
        meta: { pagination: { pageSize: 2, pageToken: 'tok-1' } },
        data: [{ domainOrComment: 'example.com' }],
      },
    });
    expect(result).toEqual(body);
  });

  it('deleteManagedUrl posts the id and reports the deletion', async () => {
    answer({ meta: { status: 200 }, data: [], fail: [] });
    const result = await run('deleteManagedUrl', { id: 'url-1' });
    expect(sent()).toEqual({
      method: 'post',
      url: `${API}/api/ttp/url/delete-managed-url`,
      data: { data: [{ id: 'url-1' }] },
    });
    expect(result).toEqual({ id: 'url-1', deleted: true, notFound: false });
  });

  it('deleteManagedUrl reports an unknown id as not found instead of failing', async () => {
    answer(gatewayFail('err_managed_url_not_found', 'Not found'));
    await expect(run('deleteManagedUrl', { id: 'url-x' })).resolves.toEqual({
      id: 'url-x',
      deleted: false,
      notFound: true,
    });
  });

  it('deleteManagedUrl throws any other fail[] code of an HTTP 200 answer', async () => {
    answer(gatewayFail('err_validation_blank_id', 'Blank id'));
    await expect(run('deleteManagedUrl', { id: 'url-x' })).rejects.toThrow(
      'Mimecast deleteManagedUrl failed: err_validation_blank_id: Blank id'
    );
  });

  it('deleteManagedUrl throws a 404 instead of reporting the entry deleted', async () => {
    mockClient.request.mockRejectedValueOnce(httpError(404, ''));
    await expect(run('deleteManagedUrl', { id: 'url-x' })).rejects.toThrow(
      'Request failed with status code 404'
    );
  });

  it('createManagedUrl refuses a URL with a fragment', () => {
    const schema = inputOf('createManagedUrl');
    expect(schema.safeParse({ url: 'https://a.example/#x', action: 'block' }).success).toBe(false);
  });
});
