/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { HEADERS, httpError, mockClient, ORIGIN, parses, run, signIn } from './test_helpers';

const POLICY_ID = 'v5rFB_3hzD8yWTKNIPIT_g';
const POLICIES = `${ORIGIN}/mgmt/tm/asm/policies`;
const EXCEPTIONS = `${POLICIES}/${POLICY_ID}/whitelist-ips`;
const exception = {
  id: 'Xb3kq9',
  ipAddress: '198.51.100.9',
  ipMask: '255.255.255.255',
  blockRequests: 'never',
  neverLogRequests: false,
};

describe('ASM actions', () => {
  describe('input', () => {
    it.each([
      ['listAsmPolicies', { filter: "name eq 'my_policy'" }],
      ['addAsmIpException', { policyId: POLICY_ID, ipAddress: '2001:db8::5' }],
      [
        'addAsmIpException',
        { policyId: POLICY_ID, ipAddress: '0000:0000:0000:0000:0000:ffff:255.255.255.255' },
      ],
      [
        'addAsmIpException',
        { policyId: POLICY_ID, ipAddress: '198.51.100.9', blockRequests: 'always' },
      ],
      ['listAsmIpExceptions', { policyId: POLICY_ID, top: 1000 }],
    ])('%s accepts %j', (name, input) => {
      expect(parses(name, input)).toBe(true);
    });

    it.each([
      ['addAsmIpException', { ipAddress: '198.51.100.9' }],
      ['addAsmIpException', { policyId: '../x', ipAddress: '198.51.100.9' }],
      ['addAsmIpException', { policyId: POLICY_ID, ipAddress: '198.51.100.0/24' }],
      ['addAsmIpException', { policyId: POLICY_ID, ipAddress: '198.51.100.9', ipMask: '32' }],
      [
        'addAsmIpException',
        { policyId: POLICY_ID, ipAddress: '198.51.100.9', blockRequests: 'sometimes' },
      ],
      ['listAsmIpExceptions', { policyId: 'x'.repeat(65) }],
      ['listAsmPolicies', { filter: 'x'.repeat(501) }],
    ])('%s rejects %j', (name, input) => {
      expect(parses(name, input)).toBe(false);
    });
  });

  it('listAsmPolicies selects the policy fields and passes the filter', async () => {
    signIn();
    mockClient.get.mockResolvedValueOnce({ data: { items: [{ id: POLICY_ID }], totalItems: 1 } });
    await run('listAsmPolicies', { filter: "name eq 'my_policy'", top: 2 });
    expect(mockClient.get).toHaveBeenCalledWith(POLICIES, {
      ...HEADERS,
      params: {
        $select: 'id,name,fullPath,active,enforcementMode,type,virtualServers',
        $filter: "name eq 'my_policy'",
        $top: 2,
        $skip: undefined,
      },
    });
  });

  it('addAsmIpException sends only the given fields and does not apply the policy by default', async () => {
    signIn().mockResolvedValueOnce({ data: exception });
    const result = await run('addAsmIpException', {
      policyId: POLICY_ID,
      ipAddress: '198.51.100.9',
      blockRequests: 'never',
    });
    expect(mockClient.post).toHaveBeenCalledTimes(2);
    expect(mockClient.post).toHaveBeenLastCalledWith(
      EXCEPTIONS,
      { ipAddress: '198.51.100.9', blockRequests: 'never' },
      HEADERS
    );
    expect(result).toEqual({
      id: 'Xb3kq9',
      ipAddress: '198.51.100.9',
      ipMask: '255.255.255.255',
      blockRequests: 'never',
      description: undefined,
      applyTask: null,
      applyError: null,
    });
  });

  it('addAsmIpException with applyPolicy starts the apply task and returns it without waiting', async () => {
    signIn()
      .mockResolvedValueOnce({ data: exception })
      .mockResolvedValueOnce({ data: { id: 'task-1', status: 'NEW' } });
    const result = await run('addAsmIpException', {
      policyId: POLICY_ID,
      ipAddress: '198.51.100.9',
      ipMask: '255.255.255.255',
      description: 'scanner',
      applyPolicy: true,
    });
    expect(mockClient.post.mock.calls[1][1]).toEqual({
      ipAddress: '198.51.100.9',
      ipMask: '255.255.255.255',
      blockRequests: 'policy-default',
      description: 'scanner',
    });
    expect(mockClient.post).toHaveBeenLastCalledWith(
      `${ORIGIN}/mgmt/tm/asm/tasks/apply-policy`,
      { policyReference: { link: `https://localhost/mgmt/tm/asm/policies/${POLICY_ID}` } },
      HEADERS
    );
    expect(mockClient.get).not.toHaveBeenCalled();
    expect(result).toMatchObject({ applyTask: { id: 'task-1', status: 'NEW' }, applyError: null });
  });

  it('addAsmIpException returns the added exception and the apply error when the apply task fails', async () => {
    signIn()
      .mockResolvedValueOnce({ data: exception })
      .mockRejectedValueOnce(httpError(403, { message: 'Access denied for user soc-user' }));
    const result = await run('addAsmIpException', {
      policyId: POLICY_ID,
      ipAddress: '198.51.100.9',
      applyPolicy: true,
    });
    expect(mockClient.post).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({
      id: 'Xb3kq9',
      ipAddress: '198.51.100.9',
      applyTask: null,
      applyError:
        'Applying the policy failed: Request failed with status code 403: Access denied for user soc-user',
    });
    expect(mockClient.delete).toHaveBeenCalledTimes(1);
  });

  it('addAsmIpException surfaces the 400 of a duplicate IP', async () => {
    signIn().mockRejectedValueOnce(
      httpError(400, {
        message:
          "Allowlist IP Address '198.51.100.9/255.255.255.255' already exists in this policy.",
      })
    );
    await expect(
      run('addAsmIpException', {
        policyId: POLICY_ID,
        ipAddress: '198.51.100.9',
        applyPolicy: true,
      })
    ).rejects.toThrow('status code 400: Allowlist IP Address');
    expect(mockClient.post).toHaveBeenCalledTimes(2);
  });

  it('listAsmIpExceptions reads the exceptions of the policy', async () => {
    signIn();
    mockClient.get.mockResolvedValueOnce({ data: { items: [exception], totalItems: 1 } });
    const result = await run('listAsmIpExceptions', { policyId: POLICY_ID });
    expect(mockClient.get.mock.calls[0][0]).toBe(EXCEPTIONS);
    expect(result).toEqual({ items: [exception], totalItems: 1, nextLink: null });
  });
});
