/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  expectInputs,
  FIREWALL_CONFIG,
  mockCtx,
  ok,
  panosError,
  PANORAMA_CONFIG,
  runAction,
  sent,
  xml,
} from './test_helpers';

const uid = (payload: string) =>
  `<uid-message><version>1.0</version><type>update</type><payload>${payload}</payload></uid-message>`;

describe('registerIpTag', () => {
  it('sends a User-ID register with the timeout and the vsys on a firewall', async () => {
    const ctx = mockCtx([ok()], FIREWALL_CONFIG);
    const result = await runAction('registerIpTag', ctx, {
      ip: '192.0.2.10',
      tags: ['bad-ip', 'a&b'],
      timeoutSeconds: 3600,
    });
    expect(sent(ctx)).toEqual([
      expect.objectContaining({
        query: { type: 'user-id' },
        form: {
          cmd: uid(
            '<register><entry ip="192.0.2.10"><tag><member timeout="3600">bad-ip</member><member timeout="3600">a&amp;b</member></tag></entry></register>'
          ),
          vsys: 'vsys1',
        },
      }),
    ]);
    expect(result).toEqual({
      status: 'success',
      code: '20',
      message: 'command succeeded',
    });
  });

  it('sends no timeout attribute without timeoutSeconds and the target serial on Panorama', async () => {
    const ctx = mockCtx([ok()], { ...PANORAMA_CONFIG, targetSerial: '0079' });
    await runAction('registerIpTag', ctx, {
      ip: '2001:db8::1',
      tags: ['bad-ip'],
    });
    expect(sent(ctx)[0].form).toEqual({
      cmd: uid(
        '<register><entry ip="2001:db8::1"><tag><member>bad-ip</member></tag></entry></register>'
      ),
      target: '0079',
    });
  });

  it('checks the inputs', () => {
    expectInputs('registerIpTag', [
      [{ ip: '192.0.2.10', tags: ['t'] }, true],
      [{ ip: '192.0.2.10', tags: ['t'], timeoutSeconds: 2592000 }, true],
      [{ ip: '192.0.2.10', tags: ['t'], timeoutSeconds: 2592001 }, false],
      [{ ip: '192.0.2.10', tags: ['t'], timeoutSeconds: 0 }, true],
      [{ ip: '192.0.2.10', tags: ['t'], timeoutSeconds: -1 }, false],
      [{ ip: '192.0.2.0/24', tags: ['t'] }, false],
      [{ ip: '0000:0000:0000:0000:0000:ffff:255.255.255.255', tags: ['t'] }, true],
      [{ ip: '192.0.2.10', tags: [] }, false],
      [{ tags: ['t'] }, false],
      [{ ip: '192.0.2.10', tags: ['t'], extra: 1 }, false],
    ]);
  });
});

describe('unregisterIpTag', () => {
  it('sends the unregister and reports unregistered', async () => {
    const ctx = mockCtx([ok()], FIREWALL_CONFIG);
    const result = await runAction('unregisterIpTag', ctx, {
      ip: '192.0.2.10',
      tags: ['bad-ip'],
    });
    expect(sent(ctx)[0].form.cmd).toBe(
      uid(
        '<unregister><entry ip="192.0.2.10"><tag><member>bad-ip</member></tag></entry></unregister>'
      )
    );
    expect(result.outcome).toBe('unregistered');
  });

  it('reports notFound when the device says the registration does not exist', async () => {
    const ctx = mockCtx([panosError('7', 'not registered')], FIREWALL_CONFIG);
    await expect(
      runAction('unregisterIpTag', ctx, { ip: '192.0.2.10', tags: ['bad-ip'] })
    ).resolves.toMatchObject({ outcome: 'notFound', code: '7' });
  });

  it('fails on any other device error', async () => {
    const ctx = mockCtx([panosError('16', 'Unauthorized')], FIREWALL_CONFIG);
    await expect(
      runAction('unregisterIpTag', ctx, { ip: '192.0.2.10', tags: ['bad-ip'] })
    ).rejects.toThrow('unregisterIpTag failed: PAN-OS code 16: Unauthorized');
  });
});

describe('registerUserTag and unregisterUserTag', () => {
  it('escapes the user name in the attribute', async () => {
    const ctx = mockCtx([ok(), ok()], FIREWALL_CONFIG);
    await runAction('registerUserTag', ctx, {
      user: 'example\\jdoe"x',
      tags: ['risky'],
    });
    await runAction('unregisterUserTag', ctx, {
      user: 'example\\jdoe',
      tags: ['risky'],
    });
    expect(sent(ctx).map((request) => request.form.cmd)).toEqual([
      uid(
        '<register-user><entry user="example\\jdoe&quot;x"><tag><member>risky</member></tag></entry></register-user>'
      ),
      uid(
        '<unregister-user><entry user="example\\jdoe"><tag><member>risky</member></tag></entry></unregister-user>'
      ),
    ]);
  });

  it('fails for a user without a User-ID mapping with the per-entry device message', async () => {
    const ctx = mockCtx(
      [
        xml(
          '<msg><line><uid-response><version>2.0</version><payload><register-user><entry user="jdoe" message="Failed to register">user jdoe does not exist, ignore reg</entry></register-user></payload></uid-response></line></msg>',
          'error'
        ),
      ],
      FIREWALL_CONFIG
    );
    await expect(runAction('registerUserTag', ctx, { user: 'jdoe', tags: ['t'] })).rejects.toThrow(
      'registerUserTag failed: PAN-OS error: 2.0 user jdoe does not exist, ignore reg jdoe Failed to register'
    );
  });

  it('refuses a blank user', () => {
    expectInputs('registerUserTag', [
      [{ user: '   ', tags: ['t'] }, false],
      [{ user: 'jdoe', tags: ['t'] }, true],
    ]);
  });
});

describe('listRegisteredIps and listRegisteredUsers', () => {
  const ips = ok(
    '<result><entry ip="192.0.2.10" persistent="1"><tag><member>bad-ip</member></tag></entry><entry ip="192.0.2.11"><tag><member>bad-ip</member><member>x</member></tag></entry></result>'
  );

  it('filters by tag on the device and by ip in the connector', async () => {
    const ctx = mockCtx([ips], { ...PANORAMA_CONFIG, targetSerial: '0079' });
    const result = await runAction('listRegisteredIps', ctx, {
      tag: 'bad-ip',
      ip: '192.0.2.11',
    });
    expect(sent(ctx)[0]).toMatchObject({
      query: { type: 'op' },
      form: {
        cmd: '<show><object><registered-ip><tag><entry name="bad-ip"/></tag></registered-ip></object></show>',
        target: '0079',
      },
    });
    expect(result).toEqual({
      total: 1,
      truncated: false,
      entry: [{ ip: '192.0.2.11', tag: { member: ['bad-ip', 'x'] } }],
    });
  });

  it('matches an IPv6 filter however the address is written', async () => {
    const ctx = mockCtx(
      [
        ok(
          '<result><entry ip="2001:db8:0:0:0:0:0:101"><tag><member>t</member></tag></entry></result>'
        ),
      ],
      FIREWALL_CONFIG
    );
    const result = await runAction('listRegisteredIps', ctx, {
      ip: '2001:DB8::101',
    });
    expect(result).toMatchObject({
      total: 1,
      entry: [{ ip: '2001:db8:0:0:0:0:0:101' }],
    });
  });

  it('lists every registration without filters', async () => {
    const ctx = mockCtx([ips], FIREWALL_CONFIG);
    const result = await runAction('listRegisteredIps', ctx, {});
    expect(sent(ctx)[0].form).toEqual({
      cmd: '<show><object><registered-ip><all/></registered-ip></object></show>',
      vsys: 'vsys1',
    });
    expect((result.entry as unknown[]).length).toBe(2);
  });

  it('filters users in the connector', async () => {
    const ctx = mockCtx(
      [
        ok(
          '<result><entry user="a"><tag><member>t</member></tag></entry><entry user="b"/></result>'
        ),
      ],
      FIREWALL_CONFIG
    );
    await expect(runAction('listRegisteredUsers', ctx, { user: 'b' })).resolves.toEqual({
      total: 1,
      truncated: false,
      entry: [{ user: 'b' }],
    });
  });
});
