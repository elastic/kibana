/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { Qualys } from './qualys';
import {
  answer,
  listOutput,
  mockCtx,
  runAction,
  sentRequests,
  simpleError,
  simpleReturn,
} from './test_helpers';

const runTest = (ctx: ActionContext) => {
  if (!Qualys.test) throw new Error('Qualys has no test handler');
  return Qualys.test.handler(ctx);
};
const configSchema = () => {
  if (!Qualys.schema) throw new Error('Qualys has no config schema');
  return Qualys.schema;
};

describe('Qualys connector', () => {
  it('exposes the designed actions, with every state-changing one kept from agents', () => {
    const actions = Qualys.actions;
    expect(Object.keys(actions).sort()).toEqual([
      'addAsset',
      'cancelScan',
      'editRemediationTicket',
      'fetchReport',
      'getScanResults',
      'launchReport',
      'launchScan',
      'listAssetGroups',
      'listAssetHosts',
      'listHostDetections',
      'listRemediationTickets',
      'listReports',
      'listScans',
      'listVulnerabilities',
    ]);
    const writes = Object.entries(actions)
      .filter(([, a]) => !a.isTool)
      .map(([name, a]) => [name, a.scope]);
    expect(writes.sort()).toEqual([
      ['addAsset', 'write'],
      ['cancelScan', 'destroy'],
      ['editRemediationTicket', 'destroy'],
      ['launchReport', 'write'],
      ['launchScan', 'write'],
    ]);
    expect(Qualys.metadata.supportedFeatureIds).toEqual(['agentBuilder', 'workflows']);
  });

  describe('config', () => {
    const schema = configSchema();
    it('defaults to the first platform, US1', () => {
      expect(schema.parse({})).toEqual({ region: 'US1' });
    });
    it('accepts an https private platform URL on a Qualys domain only', () => {
      const cases: Array<[string, boolean]> = [
        ['https://qualysapi.acme.qualys.com', true],
        ['https://qualysapi.qg1.apps.qualys.co.uk/', true],
        ['http://qualysapi.acme.qualys.com', false],
        ['https://qualysapi.example.com', false],
        ['https://qualys.com.evil.example', false],
        ['https://qualysapi.acme.qualys.com/api/2.0', false],
        ['https://user:pw@qualysapi.acme.qualys.com', false],
        ['https://localhost', false],
      ];
      for (const [url, ok] of cases) {
        expect({
          url,
          ok: schema.safeParse({ region: 'CUSTOM', customPlatformUrl: url }).success,
        }).toEqual({ url, ok });
      }
    });
    it('refuses a malformed private platform URL without throwing', () => {
      const parse = (url: string) =>
        schema.safeParse({ region: 'CUSTOM', customPlatformUrl: url }).success;
      for (const url of ['qualysapi.acme.qualys.com', 'https://', 'https://qualysapi acme.com']) {
        expect({ url, ok: parse(url) }).toEqual({ url, ok: false });
      }
      expect(parse('https://qualysapi.acme.qualys.com')).toBe(true);
      expect(parse('https://qualysapi.acme.qualys.com/api/2.0')).toBe(false);
    });
    it('accepts a private platform URL of at most 255 characters', () => {
      // https:// (8) + labels of 49 characters joined by dots + .qualys.com (11)
      const url = (length: number) => {
        const host = Array.from({ length: length - 19 }, (_, i) => (i % 50 === 49 ? '.' : 'a'));
        return `https://${host.join('')}.qualys.com`;
      };
      expect(url(255)).toHaveLength(255);
      expect(url(256)).toHaveLength(256);
      const parse = (u: string) =>
        schema.safeParse({ region: 'CUSTOM', customPlatformUrl: u }).success;
      expect(parse(url(255))).toBe(true);
      expect(parse(url(256))).toBe(false);
    });
  });

  describe('test connection', () => {
    it('lists one asset group on the selected platform with X-Requested-With', async () => {
      const ctx = mockCtx({ config: { region: 'US3' } });
      ctx.client.request.mockResolvedValueOnce(
        answer(
          listOutput(
            'ASSET_GROUP_LIST_OUTPUT',
            '<ASSET_GROUP_LIST><ASSET_GROUP><ID>1</ID></ASSET_GROUP></ASSET_GROUP_LIST>'
          )
        )
      );
      await expect(runTest(ctx)).resolves.toEqual({ assetGroups: 1 });
      expect(sentRequests(ctx)[0]).toMatchObject({
        method: 'GET',
        url: 'https://qualysapi.qg3.apps.qualys.com/api/2.0/fo/asset/group/',
        params: { action: 'list', truncation_limit: '1' },
        headers: { 'X-Requested-With': 'Kibana' },
      });
    });

    it('uses the custom platform URL only for platform CUSTOM', async () => {
      const ctx = mockCtx({
        config: { region: 'CUSTOM', customPlatformUrl: 'https://qualysapi.acme.qualys.com' },
      });
      ctx.client.request.mockResolvedValueOnce(answer(listOutput('ASSET_GROUP_LIST_OUTPUT', '')));
      await expect(runTest(ctx)).resolves.toEqual({ assetGroups: 0 });
      expect(sentRequests(ctx)[0].url).toBe(
        'https://qualysapi.acme.qualys.com/api/2.0/fo/asset/group/'
      );
    });

    it('refuses platform CUSTOM without a URL before any request', async () => {
      const ctx = mockCtx({ config: { region: 'CUSTOM' } });
      await expect(runTest(ctx)).rejects.toThrow(
        'Qualys platform CUSTOM needs the custom platform URL.'
      );
      expect(ctx.client.request).not.toHaveBeenCalled();
    });

    it('fails on an answer that is not an asset group list, such as a login page', async () => {
      const ctx = mockCtx();
      ctx.client.request.mockResolvedValueOnce(answer('<html><body>Sign in</body></html>'));
      await expect(runTest(ctx)).rejects.toThrow(
        'connection test failed: expected ASSET_GROUP_LIST_OUTPUT from Qualys, got html.'
      );
    });

    it('fails with the Qualys code and text of a SIMPLE_RETURN error', async () => {
      const ctx = mockCtx();
      ctx.client.request.mockResolvedValueOnce(
        answer(simpleError('2003', 'Registration must be completed'))
      );
      await expect(runTest(ctx)).rejects.toThrow(
        'connection test failed: Qualys error 2003: Registration must be completed'
      );
    });
  });
});

const SCAN = 'scan/1765790000.12345';
const csvReport = answer('a,b', { 'content-type': 'text/csv' });

/** One call per action: its input, the answers it reads, and the requests it must send. */
const REQUESTS: Array<
  [string, Record<string, unknown>, Array<string | typeof csvReport>, Array<[string, string]>]
> = [
  [
    'listHostDetections',
    {},
    [listOutput('HOST_LIST_VM_DETECTION_OUTPUT', '')],
    [['GET', '/api/6.0/fo/asset/host/vm/detection/']],
  ],
  [
    'listVulnerabilities',
    { ids: '1' },
    [listOutput('KNOWLEDGE_BASE_VULN_LIST_OUTPUT', '')],
    [['POST', '/api/4.0/fo/knowledge_base/vuln/']],
  ],
  [
    'listAssetHosts',
    {},
    [listOutput('HOST_LIST_OUTPUT', '')],
    [['GET', '/api/6.0/fo/asset/host/']],
  ],
  [
    'listAssetGroups',
    {},
    [listOutput('ASSET_GROUP_LIST_OUTPUT', '')],
    [['GET', '/api/2.0/fo/asset/group/']],
  ],
  ['addAsset', { ips: '10.0.0.1' }, [simpleReturn('ok')], [['POST', '/api/2.0/fo/asset/ip/']]],
  [
    'launchScan',
    { ip: '10.0.0.1', optionId: '1' },
    [simpleReturn('ok')],
    [['POST', '/api/3.0/fo/scan/']],
  ],
  ['listScans', {}, [listOutput('SCAN_LIST_OUTPUT', '')], [['GET', '/api/3.0/fo/scan/']]],
  ['getScanResults', { scanRef: SCAN }, ['[]'], [['GET', '/api/3.0/fo/scan/']]],
  ['cancelScan', { scanRef: SCAN }, [simpleReturn('ok')], [['POST', '/api/3.0/fo/scan/']]],
  [
    'launchReport',
    { templateId: '1', outputFormat: 'csv' },
    [simpleReturn('ok', { ID: '5001' })],
    [['POST', '/api/3.0/fo/report/']],
  ],
  ['listReports', {}, [listOutput('REPORT_LIST_OUTPUT', '')], [['GET', '/api/3.0/fo/report/']]],
  ['fetchReport', { id: '5001' }, [csvReport], [['GET', '/api/3.0/fo/report/']]],
  [
    'listRemediationTickets',
    { states: ['OPEN'] },
    ['<REMEDIATION_TICKETS/>'],
    [['GET', '/msp/ticket_list.php']],
  ],
  [
    'editRemediationTicket',
    { ticketNumbers: '1', changeState: 'OPEN' },
    [
      '<TICKET_EDIT_OUTPUT><CHANGES><TICKET_NUMBER_LIST><TICKET_NUMBER>1</TICKET_NUMBER></TICKET_NUMBER_LIST></CHANGES></TICKET_EDIT_OUTPUT>',
    ],
    [['POST', '/msp/ticket_edit.php']],
  ],
];

describe('request shape of every action', () => {
  it('covers every action', () => {
    expect(REQUESTS.map(([name]) => name).sort()).toEqual(Object.keys(Qualys.actions).sort());
  });

  it.each(REQUESTS)(
    '%s sends the documented method and path with X-Requested-With',
    async (name, input, answers, expected) => {
      const ctx = mockCtx({ config: { region: 'EU2' } });
      for (const body of answers) {
        ctx.client.request.mockResolvedValueOnce(typeof body === 'string' ? answer(body) : body);
      }
      await runAction(name, ctx, input);
      expect(ctx.client.request).toHaveBeenCalledTimes(1);
      const sent = sentRequests(ctx);
      expect(sent.map((r) => [r.method, r.url])).toEqual(
        expected.map(([method, path]) => [method, `https://qualysapi.qg2.apps.qualys.eu${path}`])
      );
      for (const r of sent) {
        const headers = r.headers as Record<string, string>;
        expect(headers['X-Requested-With']).toBe('Kibana');
        expect(r.responseType).toBe('text');
        expect(headers['Content-Type']).toBe(
          r.method === 'POST' ? 'application/x-www-form-urlencoded' : undefined
        );
        expect(typeof r.data).toBe(r.method === 'POST' ? 'string' : 'undefined');
      }
    }
  );

  it('throws an HTTP 409 rate limit once, as the platform error, for a state-changing action', async () => {
    const ctx = mockCtx();
    const error = Object.assign(new Error('Request failed with status code 409'), {
      response: { status: 409, data: '', headers: { 'x-ratelimit-towait-sec': '60' } },
    });
    ctx.client.request.mockRejectedValueOnce(error);
    await expect(runAction('launchScan', ctx, { ip: '10.0.0.1', optionId: '1' })).rejects.toBe(
      error
    );
    expect(ctx.client.request).toHaveBeenCalledTimes(1);
  });
});
