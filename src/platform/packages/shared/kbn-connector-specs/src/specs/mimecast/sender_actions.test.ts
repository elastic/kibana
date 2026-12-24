/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { answer, API, gatewayFail, httpError, mockClient, run, sent } from './test_helpers';

describe('sender actions', () => {
  it('permitOrBlockSender posts sender, to and action and returns the entry', async () => {
    const entry = { id: 'ms-1', sender: 'bad@example.com', to: 'user@example.com', type: 'block' };
    answer({ data: [entry], fail: [] });
    const result = await run('permitOrBlockSender', {
      sender: 'bad@example.com',
      to: 'user@example.com',
      action: 'block',
    });
    expect(sent()).toEqual({
      method: 'post',
      url: `${API}/api/managedsender/permit-or-block-sender`,
      data: { data: [{ sender: 'bad@example.com', to: 'user@example.com', action: 'block' }] },
    });
    expect(result).toEqual({ data: [entry], fail: [] });
  });

  it('permitOrBlockSender throws the fail[] code of an HTTP 200 answer', async () => {
    answer(gatewayFail('err_validation_invalid_email', 'Invalid sender'));
    await expect(
      run('permitOrBlockSender', { sender: 'x', to: 'user@example.com', action: 'permit' })
    ).rejects.toThrow(
      'Mimecast permitOrBlockSender failed: err_validation_invalid_email: Invalid sender'
    );
  });

  it('removeManagedSender posts the sender to the bulk-delete route of the recipient', async () => {
    answer('');
    const result = await run('removeManagedSender', {
      sender: 'bad@example.com',
      to: 'user@example.com',
    });
    expect(sent()).toEqual({
      method: 'post',
      url: `${API}/email/cloud-gateway/v1/managed-senders/recipients/user%40example.com/bulk-delete`,
      data: { ids: ['bad@example.com'] },
    });
    expect(result).toEqual({ sender: 'bad@example.com', to: 'user@example.com', removed: true });
  });

  it('removeManagedSender throws the error code of an HTTP 404 answer', async () => {
    mockClient.request.mockRejectedValueOnce(
      httpError(404, { errors: [{ code: 'err_not_found', message: 'Not found' }] })
    );
    await expect(
      run('removeManagedSender', { sender: 'bad@example.com', to: 'user@example.com' })
    ).rejects.toThrow('Mimecast removeManagedSender failed (status 404): err_not_found: Not found');
  });

  it('listBlockedSenderPolicies reads one page of blocked-sender policies', async () => {
    const policy = { id: 'pol-1', description: 'Block spammer', option: 'block_sender' };
    answer({ policies: [policy], meta: { nextPage: 'p2' } });
    const result = await run('listBlockedSenderPolicies', { pageSize: 100, pageToken: 'p1' });
    expect(sent()).toEqual({
      method: 'get',
      url: `${API}/policy-management/cloud-gateway/v1/blocked-senders/policies`,
      params: { pageSize: 100, pageToken: 'p1' },
    });
    expect(result).toEqual({ nextPage: 'p2', policies: [policy] });
  });

  it('listBlockedSenderPolicies throws the errors[] code of a 400 answer', async () => {
    mockClient.request.mockRejectedValueOnce(
      httpError(400, {
        errors: [{ code: 'invalid_page_token', message: 'Bad token', field: 'pageToken' }],
      })
    );
    await expect(run('listBlockedSenderPolicies', { pageToken: 'x' })).rejects.toThrow(
      'Mimecast listBlockedSenderPolicies failed (status 400): invalid_page_token: Bad token'
    );
  });
});
