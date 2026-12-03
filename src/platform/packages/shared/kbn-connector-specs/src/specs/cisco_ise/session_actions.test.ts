/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  MNT,
  expectInputs,
  mntError,
  mockCtx,
  runAction,
  sentRequests,
  xmlResponse,
} from './test_helpers';

const MAC = '00:00:5E:00:53:11';
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const SESSION_FIELDS =
  '<user_name>jdoe</user_name><calling_station_id>00:00:5E:00:53:11</calling_station_id>' +
  '<nas_ip_address>192.0.2.1</nas_ip_address><acs_server>ise-psn-1</acs_server>' +
  '<framed_ip_address>192.0.2.10</framed_ip_address>';
const SESSION_XML = `${XML_HEAD}<sessionParameters>${SESSION_FIELDS}</sessionParameters>`;
const SESSION = {
  user_name: 'jdoe',
  calling_station_id: MAC,
  nas_ip_address: '192.0.2.1',
  acs_server: 'ise-psn-1',
  framed_ip_address: '192.0.2.10',
};
const coa = (type: string, results: string) =>
  xmlResponse(
    `${XML_HEAD}<remoteCoA requestType="${type}"><results>${results}</results></remoteCoA>`
  );
const NO_SESSION =
  'Error in generating XML output. Error message = Session data is not available for 192.0.2.10.';

describe('Cisco ISE session actions', () => {
  describe('getSession', () => {
    it('reads the session behind an IP address and parses the XML record', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(xmlResponse(SESSION_XML)) });
      const result = await runAction('getSession', ctx, { ip: '192.0.2.10' });

      expect(sentRequests(ctx)).toEqual([
        {
          method: 'GET',
          url: `${MNT}/Session/EndPointIPAddress/192.0.2.10`,
          headers: { Accept: 'application/xml' },
        },
      ]);
      expect(result).toEqual({ found: true, session: SESSION });
    });

    it('reads the session behind a MAC address on the MAC route', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(xmlResponse(SESSION_XML)) });
      await runAction('getSession', ctx, { macAddress: MAC });
      expect(sentRequests(ctx)[0].url).toBe(`${MNT}/Session/MACAddress/${MAC}`);
    });

    it('answers found false when ISE says session data is not available', async () => {
      const ctx = mockCtx({ request: jest.fn().mockRejectedValue(mntError(NO_SESSION)) });
      expect(await runAction('getSession', ctx, { ip: '192.0.2.10' })).toEqual({
        found: false,
        session: null,
      });
    });

    it('reports the internal error information, not the generic description, on another failure', async () => {
      const ctx = mockCtx({
        request: jest.fn().mockRejectedValue(mntError('Monitoring database is not reachable')),
      });
      await expect(runAction('getSession', ctx, { ip: '192.0.2.10' })).rejects.toMatchObject({
        message:
          'Cisco ISE getSession failed with status code 500: Monitoring database is not reachable',
        response: { status: 500 },
      });
    });

    it('needs exactly one of ip and macAddress', () => {
      expectInputs('getSession', [
        [{ ip: '192.0.2.10' }, true],
        [{ ip: '2001:db8::1' }, true],
        [{ ip: '192.0.2.10', macAddress: MAC }, false],
        [{}, false],
        [{ ip: '../Session' }, false],
      ]);
    });
  });

  describe('listActiveSessions', () => {
    const list = (count: number) =>
      xmlResponse(
        `${XML_HEAD}<activeList noOfActiveSession="${count}">` +
          Array.from(
            { length: count },
            () => `<activeSession>${SESSION_FIELDS}</activeSession>`
          ).join('') +
          '</activeList>'
      );

    it('returns the sessions up to maxItems and says the list was cut', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(list(3)) });
      const result = await runAction('listActiveSessions', ctx, { maxItems: 2 });

      expect(sentRequests(ctx)[0].url).toBe(`${MNT}/Session/ActiveList`);
      expect(result).toEqual({ count: 3, sessions: [SESSION, SESSION], truncated: true });
    });

    it('returns a single session as a list', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(list(1)) });
      expect(await runAction('listActiveSessions', ctx)).toEqual({
        count: 1,
        sessions: [SESSION],
        truncated: false,
      });
    });

    it('reads an empty list from the count attribute', async () => {
      const ctx = mockCtx({
        request: jest
          .fn()
          .mockResolvedValue(xmlResponse(`${XML_HEAD}<activeList noOfActiveSession="0"/>`)),
      });
      expect(await runAction('listActiveSessions', ctx)).toEqual({
        count: 0,
        sessions: [],
        truncated: false,
      });
    });

    it('caps maxItems at 1000', () => {
      expectInputs('listActiveSessions', [
        [{ maxItems: 1000 }, true],
        [{ maxItems: 1001 }, false],
        [{ maxItems: 0 }, false],
      ]);
    });
  });

  describe('terminateSession', () => {
    it('reads the missing path parts from the session, then sends the disconnect', async () => {
      const request = jest
        .fn()
        .mockResolvedValueOnce(xmlResponse(SESSION_XML))
        .mockResolvedValueOnce(coa('disconnect', 'true'));
      const ctx = mockCtx({ request });
      const result = await runAction('terminateSession', ctx, { macAddress: MAC, portOption: 1 });

      expect(sentRequests(ctx).map((r) => r.url)).toEqual([
        `${MNT}/Session/MACAddress/${MAC}`,
        `${MNT}/CoA/Disconnect/ise-psn-1/${MAC}/1/192.0.2.1/192.0.2.10`,
      ]);
      expect(result).toEqual({
        requestType: 'disconnect',
        macAddress: MAC,
        psnHostname: 'ise-psn-1',
        portOption: 1,
        nasIp: '192.0.2.1',
        destinationIp: '192.0.2.10',
      });
    });

    it('sends no session lookup when every path part is given', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(coa('disconnect', 'true')) });
      const result = await runAction('terminateSession', ctx, {
        macAddress: MAC,
        psnHostname: 'ise-psn-2',
        nasIp: '10.0.0.1',
        destinationIp: '10.0.0.2',
      });

      expect(sentRequests(ctx).map((r) => r.url)).toEqual([
        `${MNT}/CoA/Disconnect/ise-psn-2/${MAC}/0/10.0.0.1/10.0.0.2`,
      ]);
      expect(result.psnHostname).toBe('ise-psn-2');
    });

    it('fails when ISE reports that the disconnect did not run', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(coa('disconnect', 'false')) });
      await expect(
        runAction('terminateSession', ctx, {
          macAddress: MAC,
          psnHostname: 'ise-psn-2',
          nasIp: '10.0.0.1',
          destinationIp: '10.0.0.2',
        })
      ).rejects.toThrow(
        `Cisco ISE terminateSession: ISE did not run the change of authorization for ${MAC} (results was not true).`
      );
    });

    it('fails with a clear message and sends no command when the address has no session', async () => {
      const ctx = mockCtx({ request: jest.fn().mockRejectedValue(mntError(NO_SESSION)) });

      await expect(runAction('terminateSession', ctx, { macAddress: MAC })).rejects.toThrow(
        `Cisco ISE terminateSession: ISE has no active session for ${MAC}, so psnHostname, nasIp and destinationIp cannot be looked up.`
      );
      expect(ctx.client.request).toHaveBeenCalledTimes(1);
    });

    it('fails with the upstream reason and sends no command when the lookup itself fails', async () => {
      const ctx = mockCtx({
        request: jest.fn().mockRejectedValue(mntError('Monitoring database is not reachable')),
      });

      await expect(runAction('terminateSession', ctx, { macAddress: MAC })).rejects.toThrow(
        'Cisco ISE terminateSession failed with status code 500: Monitoring database is not reachable'
      );
      expect(ctx.client.request).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['acs_server', 'ise-psn-1', '<acs_server>../x</acs_server>', 'acs_server', 'psnHostname'],
      ['nas_ip_address', '192.0.2.1', '', 'nas_ip_address or device_ip_address', 'nasIp'],
    ])(
      'sends no command when the session %s is unusable or missing',
      async (field, value, bad, named, input) => {
        const xml = SESSION_XML.replace(`<${field}>${value}</${field}>`, bad);
        const ctx = mockCtx({ request: jest.fn().mockResolvedValue(xmlResponse(xml)) });

        await expect(runAction('terminateSession', ctx, { macAddress: MAC })).rejects.toThrow(
          `Cisco ISE terminateSession: the session record has no usable ${named}. Give ${input} on the call instead.`
        );
        expect(ctx.client.request).toHaveBeenCalledTimes(1);
      }
    );

    it.each([
      ['only device_ip_address', '<device_ip_address>192.0.2.5</device_ip_address>', '192.0.2.5'],
      [
        'both addresses',
        '<nas_ip_address>192.0.2.1</nas_ip_address><device_ip_address>192.0.2.5</device_ip_address>',
        '192.0.2.1',
      ],
    ])('reads the device address from a session with %s', async (_, addresses, nasIp) => {
      const xml = SESSION_XML.replace('<nas_ip_address>192.0.2.1</nas_ip_address>', addresses);
      const request = jest
        .fn()
        .mockResolvedValueOnce(xmlResponse(xml))
        .mockResolvedValueOnce(coa('disconnect', 'true'));
      const ctx = mockCtx({ request });
      const result = await runAction('terminateSession', ctx, { macAddress: MAC });

      expect(sentRequests(ctx)[1].url).toBe(
        `${MNT}/CoA/Disconnect/ise-psn-1/${MAC}/0/${nasIp}/192.0.2.10`
      );
      expect(result.nasIp).toBe(nasIp);
    });

    it('fails on a repeat call once the session is gone', async () => {
      const request = jest
        .fn()
        .mockResolvedValueOnce(xmlResponse(SESSION_XML))
        .mockResolvedValueOnce(coa('disconnect', 'true'))
        .mockRejectedValueOnce(mntError(NO_SESSION));
      const ctx = mockCtx({ request });

      await runAction('terminateSession', ctx, { macAddress: MAC });
      await expect(runAction('terminateSession', ctx, { macAddress: MAC })).rejects.toThrow(
        'ISE has no active session'
      );
      expect(request).toHaveBeenCalledTimes(3);
    });

    it('takes a port option of 0 to 2 and a host name for the node', () => {
      expectInputs('terminateSession', [
        [{ macAddress: MAC, portOption: 2 }, true],
        [{ macAddress: MAC, portOption: 3 }, false],
        [{ macAddress: MAC, portOption: -1 }, false],
        [{ macAddress: '   ' }, false],
        [{ macAddress: MAC, psnHostname: 'ise/01' }, false],
        [{ macAddress: MAC, psnHostname: 'h'.repeat(256) }, false],
        [{ macAddress: MAC, nasIp: 'switch-1' }, false],
      ]);
    });
  });

  describe('reauthenticateEndpoint', () => {
    it('reads the policy service node from the session, then sends the re-authentication', async () => {
      const request = jest
        .fn()
        .mockResolvedValueOnce(xmlResponse(SESSION_XML))
        .mockResolvedValueOnce(coa('reauth', 'true'));
      const ctx = mockCtx({ request });
      const result = await runAction('reauthenticateEndpoint', ctx, {
        macAddress: MAC,
        reauthType: 2,
      });

      expect(sentRequests(ctx).map((r) => r.url)).toEqual([
        `${MNT}/Session/MACAddress/${MAC}`,
        `${MNT}/CoA/Reauth/ise-psn-1/${MAC}/2`,
      ]);
      expect(result).toEqual({
        requestType: 'reauth',
        macAddress: MAC,
        psnHostname: 'ise-psn-1',
        reauthType: 2,
      });
    });

    it('sends no session lookup when the node is given', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(coa('reauth', 'true')) });
      await runAction('reauthenticateEndpoint', ctx, { macAddress: MAC, psnHostname: 'ise-psn-1' });
      expect(sentRequests(ctx).map((r) => r.url)).toEqual([`${MNT}/CoA/Reauth/ise-psn-1/${MAC}/0`]);
    });

    it('fails when ISE reports that the re-authentication did not run', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(coa('reauth', 'false')) });
      await expect(
        runAction('reauthenticateEndpoint', ctx, { macAddress: MAC, psnHostname: 'ise-psn-1' })
      ).rejects.toThrow(
        `Cisco ISE reauthenticateEndpoint: ISE did not run the change of authorization for ${MAC} (results was not true).`
      );
    });

    it('fails with a clear message and sends no command when the address has no session', async () => {
      const ctx = mockCtx({ request: jest.fn().mockRejectedValue(mntError(NO_SESSION)) });

      await expect(runAction('reauthenticateEndpoint', ctx, { macAddress: MAC })).rejects.toThrow(
        `Cisco ISE reauthenticateEndpoint: ISE has no active session for ${MAC}, so psnHostname cannot be looked up.`
      );
      expect(ctx.client.request).toHaveBeenCalledTimes(1);
    });

    it('fails with the upstream reason and sends no command when the lookup itself fails', async () => {
      const ctx = mockCtx({
        request: jest.fn().mockRejectedValue(mntError('Monitoring database is not reachable')),
      });
      await expect(runAction('reauthenticateEndpoint', ctx, { macAddress: MAC })).rejects.toThrow(
        'Cisco ISE reauthenticateEndpoint failed with status code 500: Monitoring database is not reachable'
      );
      expect(ctx.client.request).toHaveBeenCalledTimes(1);
    });

    it('sends the command again on a repeat call while the session lasts', async () => {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(coa('reauth', 'true')) });
      const input = { macAddress: MAC, psnHostname: 'ise-psn-1' };
      const first = await runAction('reauthenticateEndpoint', ctx, input);
      const second = await runAction('reauthenticateEndpoint', ctx, input);

      const [one, two] = sentRequests(ctx);
      expect(two).toEqual(one);
      expect(second).toEqual(first);
    });

    it('takes a re-authentication type of 0 to 2', () => {
      expectInputs('reauthenticateEndpoint', [
        [{ macAddress: MAC, reauthType: 2 }, true],
        [{ macAddress: MAC, reauthType: 3 }, false],
        [{ macAddress: MAC, reauthType: 1.5 }, false],
        [{}, false],
      ]);
    });
  });
});
