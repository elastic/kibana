/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, httpError, mockClient, parse, run } from './test_helpers';

const VPN = `${API}/admin/v2/vpn/userConnections`;
const ZTNA = `${API}/admin/v2/ztna/users`;

describe('VPN and zero trust actions', () => {
  it('disconnectVpnUser sends the disconnect body with the optional filters', async () => {
    mockClient.put.mockResolvedValueOnce({ status: 200, data: { message: 'ok' } });
    const result = await run('disconnectVpnUser', {
      usernames: ['a@example.com'],
      profileName: 'Corp',
      vpnRegion: 'us-east',
    });
    expect(mockClient.put).toHaveBeenCalledWith(VPN, {
      action: 'disconnect',
      usernames: ['a@example.com'],
      profileName: 'Corp',
      region: 'us-east',
    });
    expect(result).toEqual({ message: 'ok', partialFailure: false });
  });

  it('disconnectVpnUser sends no filter keys when none is given', async () => {
    mockClient.put.mockResolvedValueOnce({ status: 200, data: { message: 'ok' } });
    await run('disconnectVpnUser', { usernames: ['a@example.com'] });
    expect(mockClient.put.mock.calls[0][1]).toEqual({
      action: 'disconnect',
      usernames: ['a@example.com'],
    });
  });

  it('disconnectVpnUser returns a 207 with the failed users and partialFailure true', async () => {
    const body = {
      message: 'partial',
      statusCode: '207',
      failed: { usernames: ['b@example.com'] },
    };
    mockClient.put.mockResolvedValueOnce({ status: 207, data: body });
    const result = await run('disconnectVpnUser', {
      usernames: ['a@example.com', 'b@example.com'],
    });
    expect(result).toEqual({ ...body, partialFailure: true });
  });

  it('disconnectVpnUser returns the vendor answer for a user without an active session', async () => {
    const body = {
      message: 'done',
      statusCode: '200',
      failed: { usernames: ['idle@example.com'] },
    };
    mockClient.put.mockResolvedValue({ status: 200, data: body });
    const first = await run('disconnectVpnUser', { usernames: ['idle@example.com'] });
    const repeat = await run('disconnectVpnUser', { usernames: ['idle@example.com'] });
    expect(first).toEqual({ ...body, partialFailure: false });
    expect(repeat).toEqual(first);
  });

  it('disconnectVpnUser throws a full failure with its status', async () => {
    mockClient.put.mockRejectedValueOnce(httpError(403));
    await expect(run('disconnectVpnUser', { usernames: ['a@example.com'] })).rejects.toThrow(
      'status code 403'
    );
    expect(mockClient.put).toHaveBeenCalledTimes(1);
  });

  it('disconnectVpnUser refuses a value that is not an email address', () => {
    expect(
      parse('disconnectVpnUser', { usernames: ['not-an-email'] }).error?.issues[0].path
    ).toEqual(['usernames', 0]);
  });

  it('listVpnSessions sends the user emails as one comma-separated value', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { data: [], total: 0 } });
    const result = await run('listVpnSessions', {
      usernames: ['a@example.com', 'b@example.com'],
      limit: 10,
    });
    expect(mockClient.get).toHaveBeenCalledWith(VPN, {
      params: { limit: 10, offset: 0, usernames: 'a@example.com,b@example.com' },
    });
    expect(result).toEqual({ data: [], total: 0 });
  });

  it('listVpnSessions limits the emails to what fits in a query string', () => {
    const emails = (n: number) => Array.from({ length: n }, (_, i) => `u${i}@example.com`);
    expect(parse('listVpnSessions', { usernames: emails(30) }).success).toBe(true);
    expect(parse('listVpnSessions', { usernames: emails(31) }).error?.issues[0].path).toEqual([
      'usernames',
    ]);
  });

  it('revokeDeviceTrust deletes the device with encoded path segments', async () => {
    mockClient.delete.mockResolvedValueOnce({ status: 204, data: '' });
    const result = await run('revokeDeviceTrust', { userId: 'u/1', deviceId: 'd 2' });
    expect(mockClient.delete.mock.calls[0][0]).toBe(`${ZTNA}/u%2F1/devices/d%202`);
    expect(result).toEqual({ userId: 'u/1', deviceId: 'd 2', revoked: true });
  });

  it('revokeDeviceTrust throws the vendor 404 for a device already removed', async () => {
    mockClient.delete.mockRejectedValueOnce(httpError(404));
    await expect(run('revokeDeviceTrust', { userId: 'u1', deviceId: 'd1' })).rejects.toThrow(
      'status code 404'
    );
  });

  it('revokeDeviceTrust refuses dot segments and blank ids', () => {
    for (const userId of ['..', '.', '   ']) {
      expect(parse('revokeDeviceTrust', { userId, deviceId: 'd1' }).error?.issues[0].path).toEqual([
        'userId',
      ]);
    }
  });

  it("listDeviceCertificates reads the user's devices", async () => {
    const body = { userId: 'u1', devices: [{ deviceId: 'd1', certificates: [] }] };
    mockClient.get.mockResolvedValueOnce({ data: body });
    const result = await run('listDeviceCertificates', { userId: 'u1' });
    expect(mockClient.get.mock.calls[0][0]).toBe(`${ZTNA}/u1/deviceCertificates`);
    expect(result).toEqual(body);
  });
});
