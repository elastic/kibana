/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { answer, API, httpError, mockClient, run, sent } from './test_helpers';

const GROUP_ID = '3f2b8c1e-5d4a-4f6b-9c7e-2a1d0e9b8f7a';
const GROUPS = `${API}/directory/cloud-gateway/v1/groups`;
const MEMBERS = `${GROUPS}/${GROUP_ID}/members`;
const REMOVE_MEMBERS = `${GROUPS}/${GROUP_ID}/remove-members`;

describe('group actions', () => {
  it('findGroups sends source, query and paging as query parameters and returns nextPage', async () => {
    answer({
      groups: [{ id: GROUP_ID, description: 'SOC blocked', source: 'cloud' }],
      meta: { nextPage: 'NDY6bnVsbA==' },
    });
    const result = await run('findGroups', {
      source: 'cloud',
      query: 'SOC',
      pageSize: 50,
      pageToken: 'MTA6bnVsbA==',
    });
    expect(sent()).toEqual({
      method: 'get',
      url: GROUPS,
      params: { source: 'cloud', query: 'SOC', pageSize: 50, pageToken: 'MTA6bnVsbA==' },
    });
    expect(result).toEqual({
      nextPage: 'NDY6bnVsbA==',
      groups: [{ id: GROUP_ID, description: 'SOC blocked', source: 'cloud' }],
    });
  });

  it('findGroups throws the error[] code of a 400 answer', async () => {
    mockClient.request.mockRejectedValueOnce(
      httpError(400, { error: [{ code: 'err_invalid_source', message: 'Invalid source' }] })
    );
    await expect(run('findGroups', {})).rejects.toThrow(
      'Mimecast findGroups failed (status 400): err_invalid_source: Invalid source'
    );
  });

  it('listGroupMembers encodes the group id, sends domain and paging and keeps the member type text', async () => {
    const member = {
      emailAddress: 'a@example.com',
      name: 'A',
      internal: false,
      domain: 'example.com',
      type: 'CREATED_MANUALLY',
      note: '',
    };
    answer({ groupMembers: [member], meta: { nextPage: 'Mjo=' } });
    const result = await run('listGroupMembers', {
      groupId: 'a/b',
      domain: 'example.com',
      pageToken: 'MTo=',
    });
    expect(sent()).toEqual({
      method: 'get',
      url: `${GROUPS}/a%2Fb/members`,
      params: { domain: 'example.com', pageSize: 100, pageToken: 'MTo=' },
    });
    expect(result).toEqual({ nextPage: 'Mjo=', groupMembers: [member] });
  });

  it('addGroupMember posts an address as emailAddress with its note', async () => {
    const body = { results: [{ member: 'bad@example.com', success: true }] };
    answer(body);
    const result = await run('addGroupMember', {
      groupId: GROUP_ID,
      value: 'bad@example.com',
      note: 'SOC case 42',
    });
    expect(sent()).toEqual({
      method: 'post',
      url: MEMBERS,
      data: { groupMembers: [{ emailAddress: 'bad@example.com', note: 'SOC case 42' }] },
    });
    expect(result).toEqual({ ...body, changed: true });
  });

  it('addGroupMember reports changed false for a member that is already in the group', async () => {
    const body = { results: [{ member: 'bad.example', success: false }], meta: {} };
    answer(body);
    await expect(
      run('addGroupMember', { groupId: GROUP_ID, value: 'bad.example' })
    ).resolves.toEqual({ ...body, changed: false });
    expect(sent().data).toEqual({ groupMembers: [{ domain: 'bad.example' }] });
  });

  it('reports changed false when Mimecast sends no member result', async () => {
    answer({ results: [], meta: {} });
    await expect(
      run('addGroupMember', { groupId: GROUP_ID, value: 'bad.example' })
    ).resolves.toEqual({ results: [], meta: {}, changed: false });
    answer({ meta: {} });
    await expect(
      run('removeGroupMember', { groupId: GROUP_ID, value: 'bad.example' })
    ).resolves.toEqual({ meta: {}, changed: false });
  });

  it('addGroupMember throws the error[] code of a 400 answer', async () => {
    mockClient.request.mockRejectedValueOnce(
      httpError(400, { error: [{ code: 'err_group_not_cloud', message: 'Not a cloud group' }] })
    );
    await expect(
      run('addGroupMember', { groupId: GROUP_ID, value: 'bad@example.com' })
    ).rejects.toThrow(
      'Mimecast addGroupMember failed (status 400): err_group_not_cloud: Not a cloud group'
    );
  });

  it('removeGroupMember posts one address to remove-members and never all', async () => {
    const body = { results: [{ member: 'bad@example.com', success: true }] };
    answer(body);
    const result = await run('removeGroupMember', { groupId: GROUP_ID, value: 'bad@example.com' });
    expect(sent()).toEqual({
      method: 'post',
      url: REMOVE_MEMBERS,
      data: { groupMembers: [{ emailAddress: 'bad@example.com' }] },
    });
    expect(sent().data).not.toHaveProperty('all');
    expect(result).toEqual({ ...body, changed: true });
  });

  it('removeGroupMember reports changed false for a member that is not in the group', async () => {
    const body = { results: [{ member: 'bad@example.com', success: false }], meta: {} };
    answer(body);
    await expect(
      run('removeGroupMember', { groupId: GROUP_ID, value: 'bad@example.com' })
    ).resolves.toEqual({ ...body, changed: false });
  });

  it('listGroupMembers throws the error[] code of a 404 answer', async () => {
    mockClient.request.mockRejectedValueOnce(
      httpError(404, { error: [{ code: 'err_group_not_found', message: 'Group not found' }] })
    );
    await expect(run('listGroupMembers', { groupId: GROUP_ID })).rejects.toThrow(
      'Mimecast listGroupMembers failed (status 404): err_group_not_found: Group not found'
    );
  });
});
