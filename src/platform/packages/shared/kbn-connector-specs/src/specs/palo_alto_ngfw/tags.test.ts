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

/** A User-ID error answer with one entry per tag that was not registered. */
const uidError = (operation: string, entries: string[]) =>
  xml(
    `<msg><line><uid-response><version>2.0</version><payload><${operation}>${entries.join(
      ''
    )}</${operation}></payload></uid-response></line></msg>`,
    'error'
  );
const exists = (ip: string, tag: string) =>
  `<entry ip="${ip}" message="tag ${tag} already exists, ignore"/>`;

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
      outcome: 'registered',
    });
  });

  it('reports alreadyRegistered when the address has every tag', async () => {
    const ctx = mockCtx(
      [uidError('register', [exists('192.0.2.10', 'a'), exists('192.0.2.10', 'b')])],
      FIREWALL_CONFIG
    );
    await expect(
      runAction('registerIpTag', ctx, { ip: '192.0.2.10', tags: ['a', 'b'] })
    ).resolves.toEqual({
      status: 'error',
      message:
        '2.0 192.0.2.10 tag a already exists, ignore 192.0.2.10 tag b already exists, ignore',
      outcome: 'alreadyRegistered',
    });
  });

  it('reports registered when the device adds the tags that are new', async () => {
    const ctx = mockCtx([uidError('register', [exists('192.0.2.10', 'a')])], FIREWALL_CONFIG);
    await expect(
      runAction('registerIpTag', ctx, { ip: '192.0.2.10', tags: ['a', 'b'] })
    ).resolves.toMatchObject({ outcome: 'registered' });
  });

  it('fails when an entry has another message', async () => {
    const ctx = mockCtx(
      [
        uidError('register', [
          exists('192.0.2.10', 'a'),
          '<entry ip="192.0.2.10" message="Invalid IP address"/>',
        ]),
      ],
      FIREWALL_CONFIG
    );
    await expect(
      runAction('registerIpTag', ctx, { ip: '192.0.2.10', tags: ['a', 'b'] })
    ).rejects.toThrow('Invalid IP address');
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

  it('reports alreadyRegistered when the user has the tag', async () => {
    const ctx = mockCtx(
      [
        uidError('register-user', [
          '<entry user="example\\jdoe" message="tag risky for user example\\jdoe exists, ignore"/>',
        ]),
      ],
      FIREWALL_CONFIG
    );
    await expect(
      runAction('registerUserTag', ctx, { user: 'example\\jdoe', tags: ['risky'] })
    ).resolves.toMatchObject({ outcome: 'alreadyRegistered' });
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

  it('filters by tag and ip on the device', async () => {
    const ctx = mockCtx([ips], { ...PANORAMA_CONFIG, targetSerial: '0079' });
    await runAction('listRegisteredIps', ctx, { tag: 'a&b', ip: '2001:DB8::101' });
    expect(sent(ctx)[0]).toMatchObject({
      query: { type: 'op' },
      form: {
        cmd: '<show><object><registered-ip><tag><entry name="a&amp;b"/></tag><ip>2001:DB8::101</ip><limit>26</limit><start-point>1</start-point></registered-ip></object></show>',
        target: '0079',
      },
    });
  });

  it('asks the device for one window of the addresses', async () => {
    const ctx = mockCtx([ips], FIREWALL_CONFIG);
    await expect(runAction('listRegisteredIps', ctx, { limit: 1, offset: 50 })).resolves.toEqual({
      truncated: true,
      entry: [{ ip: '192.0.2.10', persistent: '1', tag: { member: ['bad-ip'] } }],
    });
    expect(sent(ctx)[0].form).toEqual({
      cmd: '<show><object><registered-ip><all/><limit>2</limit><start-point>51</start-point></registered-ip></object></show>',
      vsys: 'vsys1',
    });
  });

  it('cuts the window of the users from the answer of the device, or reads one user', async () => {
    const users = ok('<result><entry user="a"/><entry user="b"/><entry user="c"/></result>');
    const ctx = mockCtx([users, users, ok('<result><count>0</count></result>')], FIREWALL_CONFIG);
    await expect(runAction('listRegisteredUsers', ctx, { limit: 1, offset: 1 })).resolves.toEqual({
      truncated: true,
      entry: [{ user: 'b' }],
    });
    await expect(runAction('listRegisteredUsers', ctx, { limit: 1, offset: 2 })).resolves.toEqual({
      truncated: false,
      entry: [{ user: 'c' }],
    });
    await expect(runAction('listRegisteredUsers', ctx, { user: 'example\\jdoe' })).resolves.toEqual(
      { truncated: false, entry: [] }
    );
    expect(sent(ctx).map((request) => request.form.cmd)).toEqual([
      '<show><object><registered-user><all/></registered-user></object></show>',
      '<show><object><registered-user><all/></registered-user></object></show>',
      '<show><object><registered-user><user>example\\jdoe</user></registered-user></object></show>',
    ]);
  });
});
