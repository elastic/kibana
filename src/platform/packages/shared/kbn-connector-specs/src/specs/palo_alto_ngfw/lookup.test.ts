/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { runTestConnectivity } from './test_connectivity';
import {
  expectInputs,
  FIREWALL_CONFIG,
  mockCtx,
  ok,
  PANORAMA_CONFIG,
  runAction,
  sent,
  xml,
} from './test_helpers';

describe('securityPolicyMatch', () => {
  it('sends the flow and the optional fields to the firewall', async () => {
    const ctx = mockCtx([ok('<result><rules><entry name="kbn-block"/></rules></result>')], {
      ...PANORAMA_CONFIG,
      targetSerial: '0079',
    });
    const result = await runAction('securityPolicyMatch', ctx, {
      source: '192.0.2.10',
      destination: '198.51.100.1',
      protocol: 6,
      destinationPort: 443,
      application: 'ssl',
      fromZone: 'trust',
      showAll: true,
    });
    expect(sent(ctx)[0]).toMatchObject({
      query: { type: 'op' },
      form: {
        cmd: '<test><security-policy-match><source>192.0.2.10</source><destination>198.51.100.1</destination><protocol>6</protocol><destination-port>443</destination-port><application>ssl</application><from>trust</from><show-all>yes</show-all></security-policy-match></test>',
        target: '0079',
      },
    });
    expect(result).toEqual({ rules: { entry: [{ name: 'kbn-block' }] } });
  });

  it('refuses Panorama without a target serial before sending', async () => {
    const ctx = mockCtx([]);
    await expect(
      runAction('securityPolicyMatch', ctx, {
        source: '192.0.2.10',
        destination: '198.51.100.1',
        protocol: 6,
        destinationPort: 443,
      })
    ).rejects.toThrow('securityPolicyMatch runs on a firewall');
  });

  it('checks the inputs', () => {
    const flow = {
      source: '192.0.2.10',
      destination: '198.51.100.1',
      protocol: 17,
    };
    expectInputs('securityPolicyMatch', [
      [{ ...flow, destinationPort: 65535 }, true],
      [{ ...flow, destinationPort: 65536 }, false],
      [{ ...flow, destinationPort: 53, protocol: 256 }, false],
      [{ ...flow }, false],
      [{ ...flow, destinationPort: 53, source: 'host' }, false],
    ]);
  });
});

describe('a virtual system the connector form saved empty', () => {
  const emptyVsys = { ...FIREWALL_CONFIG, vsys: '' };

  it('falls back to vsys1 for the configuration, the operational requests and the test', async () => {
    const ctx = mockCtx(
      [
        ok('<result><entry name="a"/></result>'),
        ok('<result/>'),
        ok('<result><job>1</job></result>'),
        ok('<result><entry name="vsys1"/></result>'),
      ],
      emptyVsys
    );
    await runAction('getAddress', ctx, { name: 'a' });
    await runAction('listRegisteredIps', ctx, {});
    await runAction('queryTrafficLogs', ctx, {});
    await expect(runTestConnectivity(ctx)).resolves.toEqual({
      message: 'Connected to the PAN-OS firewall: virtual system vsys1 found.',
    });
    const [address, registered, logs, test] = sent(ctx).map((request) => request.form);
    expect(address.xpath).toContain("/vsys/entry[@name='vsys1']/address/entry[@name='a']");
    expect(registered.vsys).toBe('vsys1');
    expect(logs.query).toBe('(vsys eq vsys1)');
    expect(test.xpath).toMatch(/vsys\/entry\[@name='vsys1'\]$/);
  });
});

describe('the virtual system of a firewall connection', () => {
  const vsys2 = { ...FIREWALL_CONFIG, vsys: 'vsys2' };

  it('sends vsys with securityPolicyMatch', async () => {
    const ctx = mockCtx([ok('<result><rules/></result>')], vsys2);
    await runAction('securityPolicyMatch', ctx, {
      source: '192.0.2.10',
      destination: '198.51.100.1',
      protocol: 6,
      destinationPort: 443,
    });
    expect(sent(ctx)[0].form).toMatchObject({ vsys: 'vsys2' });
    expect(sent(ctx)[0].form.target).toBeUndefined();
  });

  it('limits the traffic log filter to the virtual system', async () => {
    const ctx = mockCtx(
      [ok('<result><job>7</job></result>'), ok('<result><job>8</job></result>')],
      vsys2
    );
    await runAction('queryTrafficLogs', ctx, {
      query: '(addr.src in 192.0.2.10)',
    });
    await runAction('queryTrafficLogs', ctx, {});
    expect(sent(ctx).map((request) => request.form.query)).toEqual([
      '(vsys eq vsys2) and ((addr.src in 192.0.2.10))',
      '(vsys eq vsys2)',
    ]);
  });

  it.each([
    'a) or (addr.src in 0.0.0.0/0',
    "(app eq ')') or (addr.src in 0.0.0.0/0",
    '(addr.src in 192.0.2.10',
    "(app eq 'ssh)",
  ])('refuses %s before sending, so the filter cannot leave the virtual system', async (query) => {
    const ctx = mockCtx([], vsys2);
    await expect(runAction('queryTrafficLogs', ctx, { query })).rejects.toThrow(
      'cannot be limited to the virtual system of the connection; no request was sent.'
    );
    expect(ctx.client.request).not.toHaveBeenCalled();
  });

  it('keeps quoted values and nested groups that stay inside the filter', async () => {
    const ctx = mockCtx([ok('<result><job>9</job></result>')], vsys2);
    await runAction('queryTrafficLogs', ctx, {
      query: '((app eq \'web-browsing\') or (app eq "ssl")) and (port.dst eq 443)',
    });
    expect(sent(ctx)[0].form.query).toBe(
      '(vsys eq vsys2) and (((app eq \'web-browsing\') or (app eq "ssl")) and (port.dst eq 443))'
    );
  });

  it('sends a Panorama filter as it is, even unbalanced', async () => {
    const ctx = mockCtx([ok('<result><job>7</job></result>')], PANORAMA_CONFIG);
    await runAction('queryTrafficLogs', ctx, { query: 'a) or (b' });
    expect(sent(ctx)[0].form.query).toBe('a) or (b');
  });

  it('sends the traffic log filter as it is on Panorama', async () => {
    const ctx = mockCtx([ok('<result><job>7</job></result>')], PANORAMA_CONFIG);
    await runAction('queryTrafficLogs', ctx, {});
    expect(sent(ctx)[0].form.query).toBeUndefined();
  });
});

describe('listApplications', () => {
  const window = (from: number, to: number) =>
    `/config/predefined/application/entry[position() > ${from} and position() <= ${to}]`;

  it('reads one application, or only the window of the list plus one entry', async () => {
    const ctx = mockCtx(
      [
        ok(
          '<result><entry name="bittorrent"><category>general-internet</category></entry></result>'
        ),
        ok('<result><entry name="a"/><entry name="b"/><entry name="c"/></result>'),
        ok('<result><entry name="c"/></result>'),
        xml('<result/>', 'success', '7'),
        ok('<result><entry name="a"/></result>'),
      ],
      FIREWALL_CONFIG
    );
    await expect(runAction('listApplications', ctx, { name: 'bittorrent' })).resolves.toEqual({
      entry: [{ name: 'bittorrent', category: 'general-internet' }],
    });
    await expect(runAction('listApplications', ctx, { limit: 2 })).resolves.toEqual({
      truncated: true,
      entry: [{ name: 'a' }, { name: 'b' }],
    });
    await expect(runAction('listApplications', ctx, { limit: 2, offset: 2 })).resolves.toEqual({
      truncated: false,
      entry: [{ name: 'c' }],
    });
    await expect(runAction('listApplications', ctx, { offset: 5000 })).resolves.toEqual({
      truncated: false,
      entry: [],
    });
    await expect(runAction('listApplications', ctx, {})).resolves.toEqual({
      truncated: false,
      entry: [{ name: 'a' }],
    });
    expect(sent(ctx).map((request) => request.form.xpath)).toEqual([
      "/config/predefined/application/entry[@name='bittorrent']",
      window(0, 3),
      window(2, 5),
      window(5000, 5011),
      window(0, 11),
    ]);
  });

  it('bounds limit at 200 so one answer stays below the response limit', () => {
    expectInputs('listApplications', [
      [{ limit: 1, offset: 0 }, true],
      [{ limit: 200 }, true],
      [{ limit: 201 }, false],
      [{ limit: 0 }, false],
      [{ offset: -1 }, false],
    ]);
  });
});

describe('queryTrafficLogs', () => {
  it('starts a query with defaults and returns the job id', async () => {
    const ctx = mockCtx([
      ok('<result><msg><line>query job enqueued with jobid 7</line></msg><job>7</job></result>'),
    ]);
    const result = await runAction('queryTrafficLogs', ctx, {
      query: '(addr.src in 192.0.2.10)',
    });
    expect(sent(ctx)[0]).toMatchObject({
      query: { type: 'log', 'log-type': 'traffic' },
      form: {
        query: '(addr.src in 192.0.2.10)',
        nlogs: '10',
        skip: '0',
        dir: 'backward',
      },
    });
    expect(result).toMatchObject({ jobId: '7' });
  });

  it('reads the job and its logs with jobId', async () => {
    const ctx = mockCtx([
      ok(
        '<result><job><status>FIN</status></job><log><logs count="1" progress="100"><entry logid="1"><src>192.0.2.10</src></entry></logs></log></result>'
      ),
    ]);
    await expect(runAction('queryTrafficLogs', ctx, { jobId: '7' })).resolves.toEqual({
      jobId: '7',
      job: { status: 'FIN' },
      log: {
        logs: {
          count: '1',
          progress: '100',
          entry: [{ logid: '1', src: '192.0.2.10' }],
        },
      },
    });
    expect(sent(ctx)[0]).toMatchObject({
      query: { type: 'log', action: 'get' },
      form: { 'job-id': '7' },
    });
  });

  it('refuses query inputs next to jobId', async () => {
    await expect(
      runAction('queryTrafficLogs', mockCtx([]), { jobId: '7', nlogs: 5 })
    ).rejects.toThrow('queryTrafficLogs: with jobId send no query, nlogs, skip or dir');
  });

  it('checks the inputs', () => {
    expectInputs('queryTrafficLogs', [
      [{ nlogs: 50 }, true],
      [{ nlogs: 51 }, false],
      [{ nlogs: 0 }, false],
      [{ query: '(addr.src in 192.0.2.10)' }, true],
      [{ query: '   ' }, false],
      [{ skip: -1 }, false],
      [{ dir: 'sideways' }, false],
    ]);
  });
});
