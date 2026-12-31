/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { accessActions } from './access_actions';
import { API_URL, HEADERS, NOT_THE_API, PORTAL_PAGE, responding, run } from './test_helpers';

const APPROVAL_ID = '19410f0a5e2c91bd525400b5c5a7';
const ACCOUNT_ID = '18f2b7c1d3e4a5b6525400b5c5a7';

const ACCOUNT = {
  id: ACCOUNT_ID,
  account_name: 'root',
  account_login: 'root',
  domain: 'local',
  device: 'srv-paris',
  application: null,
  description: '',
  domain_password_change: true,
  auto_change_password: true,
  auto_change_ssh_key: false,
  checkout_policy: 'default',
};
const ACCOUNT_FIELDS = [...Object.keys(ACCOUNT), 'credentials'].join();

describe('listApprovals', () => {
  it('lists the requests, newest first', async () => {
    const approval = {
      id: APPROVAL_ID,
      user_name: 'jdoe',
      target_name: 'root@local@srv-paris:SSH',
      status: 'pending',
      begin: '2026-12-29 08:00',
      end: '2026-12-29 12:00',
      ticket: 'CHG-1042',
      comment: 'Kernel update',
      answers: [],
    };
    const request = responding(200, [approval]);
    await expect(run(accessActions.listApprovals, request, {})).resolves.toEqual({
      approvals: [approval],
    });
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'GET',
          url: `${API_URL}/approvals`,
          headers: HEADERS,
          params: { sort: '-begin,id', limit: 50, offset: 0 },
        },
      ],
    ]);
  });

  it('sends the filters and the page', async () => {
    const request = responding(200, []);
    await run(accessActions.listApprovals, request, {
      approvalId: APPROVAL_ID,
      username: 'jdoe',
      status: 'accepted',
      limit: 5,
      offset: 5,
    });
    expect(request.mock.calls[0][0].params).toEqual({
      approval_id: APPROVAL_ID,
      q: 'user_name=jdoe && status=accepted',
      sort: '-begin,id',
      limit: 5,
      offset: 5,
    });
  });
});

describe('rejectApproval and cancelApproval', () => {
  const input = { approvalId: APPROVAL_ID, comment: 'Ask the security team' };

  it.each([
    [200, {}],
    [204, ''],
  ])('reject a request, and never accept it (%s)', async (status, body) => {
    const request = responding(status, body);
    await expect(run(accessActions.rejectApproval, request, input)).resolves.toEqual({
      approvalId: APPROVAL_ID,
      requestedStatus: 'rejected',
    });
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'POST',
          url: `${API_URL}/approvals/assignments`,
          headers: HEADERS,
          data: { id: APPROVAL_ID, approved: false, comment: 'Ask the security team' },
          maxRedirects: 0,
        },
      ],
    ]);
  });

  it.each([
    [200, {}],
    [204, ''],
  ])('cancel an accepted request (%s)', async (status, body) => {
    const request = responding(status, body);
    await expect(run(accessActions.cancelApproval, request, input)).resolves.toEqual({
      approvalId: APPROVAL_ID,
      requestedStatus: 'cancelled',
    });
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'POST',
          url: `${API_URL}/approvals/assignments/cancel`,
          headers: HEADERS,
          data: { id: APPROVAL_ID, comment: 'Ask the security team' },
          maxRedirects: 0,
        },
      ],
    ]);
  });
});

describe('listAccounts', () => {
  it('returns the id and the type of a credential, whatever else the Bastion sends', async () => {
    const request = responding(200, [
      {
        ...ACCOUNT,
        credentials: [
          { id: 'c1', type: 'password', password: 'not-a-real-password' },
          { id: 'c2', type: 'ssh_key', private_key: 'not-a-real-key', public_key: 'ssh-rsa' },
        ],
      },
    ]);
    await expect(run(accessActions.listAccounts, request, {})).resolves.toEqual({
      accounts: [
        {
          ...ACCOUNT,
          credentials: [
            { id: 'c1', type: 'password' },
            { id: 'c2', type: 'ssh_key' },
          ],
        },
      ],
    });
    // The Bastion only shows a secret when the request has passwords=true.
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'GET',
          url: `${API_URL}/accounts`,
          headers: HEADERS,
          params: { fields: ACCOUNT_FIELDS, sort: 'account_name,id', limit: 50, offset: 0 },
        },
      ],
    ]);
  });

  it('returns an account that has no credentials field', async () => {
    await expect(run(accessActions.listAccounts, responding(200, [ACCOUNT]), {})).resolves.toEqual({
      accounts: [ACCOUNT],
    });
  });

  it('fails when the response is not a list', async () => {
    await expect(run(accessActions.listAccounts, responding(200, {}), {})).rejects.toThrow(
      NOT_THE_API
    );
  });

  it('sends the filters and the page', async () => {
    const request = responding(200, []);
    await run(accessActions.listAccounts, request, {
      accountId: ACCOUNT_ID,
      accountName: 'root',
      domain: 'local',
      device: 'srv-paris',
      limit: 5,
      offset: 5,
    });
    expect(request.mock.calls[0][0].params).toEqual({
      q: `id=${ACCOUNT_ID} && account_name=root && domain=local && device=srv-paris`,
      fields: ACCOUNT_FIELDS,
      sort: 'account_name,id',
      limit: 5,
      offset: 5,
    });
  });
});

describe('rotateAccountCredential', () => {
  it.each([
    ['password', 200, {}],
    ['ssh_key', 204, ''],
  ])('asks for a generated %s, with an empty body', async (credentialType, status, body) => {
    const request = responding(status, body);
    await expect(
      run(accessActions.rotateAccountCredential, request, { accountId: ACCOUNT_ID, credentialType })
    ).resolves.toEqual({ accountId: ACCOUNT_ID, credentialType, rotationRequested: true });
    // A body with a value would set that value in place of a generated one.
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'PUT',
          url: `${API_URL}/accountchangepassword/${ACCOUNT_ID}/${credentialType}`,
          headers: HEADERS,
          data: {},
          maxRedirects: 0,
        },
      ],
    ]);
  });

  it('encodes the id in the path', async () => {
    const request = responding(204, '');
    await run(accessActions.rotateAccountCredential, request, {
      accountId: '1/2?x#y',
      credentialType: 'password',
    });
    expect(request.mock.calls[0][0].url).toBe(
      `${API_URL}/accountchangepassword/1%2F2%3Fx%23y/password`
    );
  });
});

describe('a portal that responds in place of the Bastion', () => {
  it.each([
    ['listApprovals', {}],
    ['rejectApproval', { approvalId: APPROVAL_ID, comment: 'No' }],
    ['cancelApproval', { approvalId: APPROVAL_ID, comment: 'No' }],
    ['listAccounts', {}],
    ['rotateAccountCredential', { accountId: ACCOUNT_ID, credentialType: 'password' }],
  ])('makes %s fail', async (name, input) => {
    await expect(run(accessActions[name], responding(200, PORTAL_PAGE), input)).rejects.toThrow(
      NOT_THE_API
    );
  });
});
