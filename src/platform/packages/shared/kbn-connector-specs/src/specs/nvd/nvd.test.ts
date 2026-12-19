/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { Nvd } from './nvd';

const CVES_URL = 'https://services.nvd.nist.gov/rest/json/cves/2.0';
const CVE_HISTORY_URL = 'https://services.nvd.nist.gov/rest/json/cvehistory/2.0';
const CPES_URL = 'https://services.nvd.nist.gov/rest/json/cpes/2.0';

const page = (ids: string[]) => ({
  data: {
    resultsPerPage: ids.length,
    startIndex: 0,
    totalResults: ids.length,
    format: 'NVD_CVE',
    version: '2.0',
    timestamp: '2026-12-10T10:00:00.000',
    vulnerabilities: ids.map((id) => ({ cve: { id, vulnStatus: 'Analyzed' } })),
  },
});

const httpError = (status: number, headers: Record<string, string> = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { status, headers, data: '' },
  });

describe('National Vulnerability Database (NVD) connector', () => {
  const get = jest.fn();
  const ctx = (authType = 'none') =>
    ({ client: { get }, log: {}, secrets: { authType } }) as unknown as ActionContext;

  beforeEach(() => {
    get.mockReset();
  });

  describe('spec', () => {
    it('ships for Agent Builder and Workflows with the four read actions as tools', () => {
      expect(Nvd.metadata.supportedFeatureIds).toEqual(['agentBuilder', 'workflows']);
      expect(Nvd.metadata.isTechnicalPreview).toBe(true);
      expect(Object.keys(Nvd.actions).sort()).toEqual([
        'getCve',
        'getCveHistory',
        'searchCves',
        'searchProducts',
      ]);
      Object.values(Nvd.actions).forEach((action) => {
        expect(action.isTool).toBe(true);
        expect(action.scope).toBe('read');
      });
    });

    it('offers the API key in the apiKey header, or no key', () => {
      const [apiKey, none] = Nvd.auth?.types ?? [];
      expect(apiKey).toMatchObject({
        type: 'api_key_header',
        isRecommended: true,
        defaults: { headerField: 'apiKey' },
        overrides: { meta: { headerField: { hidden: true } } },
      });
      expect(none).toMatchObject({ type: 'none' });
    });
  });

  describe('getCve', () => {
    const { input, handler } = Nvd.actions.getCve;

    it('accepts 1 to 10 CVE ids and rejects an empty list, 11 ids and malformed ids', () => {
      const ids = (n: number) => Array.from({ length: n }, (_, i) => `CVE-2024-${1000 + i}`);
      expect(input.safeParse({ cveIds: ids(1) }).success).toBe(true);
      expect(input.safeParse({ cveIds: ids(10) }).success).toBe(true);
      expect(input.safeParse({ cveIds: [] }).success).toBe(false);
      expect(input.safeParse({ cveIds: ids(11) }).success).toBe(false);
      expect(input.safeParse({}).success).toBe(false);
      ['', ' ', 'cve-2021-44228', 'CVE-21-44228', 'CVE-2021-123', 'CVE-2021-44228/..'].forEach(
        (id) => expect(input.safeParse({ cveIds: [id] }).success).toBe(false)
      );
    });

    it('accepts a CVE id of 32 characters and rejects one of 33', () => {
      const idOfLength = (n: number) => `CVE-2021-${'1'.repeat(n - 'CVE-2021-'.length)}`;
      expect(input.safeParse({ cveIds: [idOfLength(32)] }).success).toBe(true);
      expect(input.safeParse({ cveIds: [idOfLength(33)] }).success).toBe(false);
    });

    it('looks up each id once, in order, and lists unknown ids in notFound', async () => {
      get
        .mockResolvedValueOnce(page(['CVE-2021-44228']))
        .mockResolvedValueOnce(page([]))
        .mockResolvedValueOnce(page(['CVE-2024-3094']));

      const result = await handler(ctx(), {
        cveIds: ['CVE-2021-44228', 'CVE-2099-0001', 'CVE-2021-44228', 'CVE-2024-3094'],
      });

      expect(get.mock.calls).toEqual([
        [CVES_URL, { params: { cveId: 'CVE-2021-44228' } }],
        [CVES_URL, { params: { cveId: 'CVE-2099-0001' } }],
        [CVES_URL, { params: { cveId: 'CVE-2024-3094' } }],
      ]);
      expect(result).toEqual({
        vulnerabilities: [
          { cve: { id: 'CVE-2021-44228', vulnStatus: 'Analyzed' } },
          { cve: { id: 'CVE-2024-3094', vulnStatus: 'Analyzed' } },
        ],
        notFound: ['CVE-2099-0001'],
      });
    });

    it('fails when NVD knows none of the ids', async () => {
      get.mockResolvedValue(page([]));
      await expect(handler(ctx(), { cveIds: ['CVE-2099-0001', 'CVE-2099-0002'] })).rejects.toThrow(
        'getCve found none of the requested CVE ids: CVE-2099-0001, CVE-2099-0002'
      );
    });

    it('returns a recently published CVE without metrics or KEV fields and keeps its date-times as NVD sent them', async () => {
      const record = {
        cve: {
          id: 'CVE-2026-0001',
          vulnStatus: 'Awaiting Analysis',
          published: '2026-12-09T21:15:08.123',
          lastModified: '2026-12-09T21:30:00.000',
          metrics: {},
        },
      };
      get.mockResolvedValue({ data: { vulnerabilities: [record] } });

      const result = await handler(ctx(), { cveIds: ['CVE-2026-0001'] });

      expect(result).toEqual({ vulnerabilities: [record], notFound: [] });
      expect(result.vulnerabilities[0].cve).not.toHaveProperty('cisaExploitAdd');
    });

    it('does not retry a 403: one request and the status in the error', async () => {
      get.mockRejectedValue(httpError(403, { message: 'Forbidden' }));
      await expect(handler(ctx(), { cveIds: ['CVE-2021-44228'] })).rejects.toThrow(
        'getCve failed for CVE-2021-44228 (HTTP 403): Forbidden'
      );
      expect(get).toHaveBeenCalledTimes(1);
    });

    it.each([
      [
        'the first id',
        0,
        'getCve failed for CVE-2021-0001 (HTTP 404): Invalid apiKey.; not attempted: CVE-2021-0002, CVE-2021-0003',
      ],
      [
        'a middle id',
        1,
        'getCve failed for CVE-2021-0002 (HTTP 404): Invalid apiKey.; looked up before the failure: CVE-2021-0001; not attempted: CVE-2021-0003',
      ],
      [
        'the last id',
        2,
        'getCve failed for CVE-2021-0003 (HTTP 404): Invalid apiKey.; looked up before the failure: CVE-2021-0001, CVE-2021-0002',
      ],
    ])(
      'stops when %s fails and names the ids looked up before it and the ids not attempted',
      async (_, failingIndex, message) => {
        const error = httpError(404, { message: 'Invalid apiKey.' });
        for (let i = 0; i < failingIndex; i++)
          get.mockResolvedValueOnce(page([`CVE-2021-000${i + 1}`]));
        get.mockRejectedValueOnce(error);

        await expect(
          handler(ctx(), { cveIds: ['CVE-2021-0001', 'CVE-2021-0002', 'CVE-2021-0003'] })
        ).rejects.toThrow(new Error(message));
        expect(get).toHaveBeenCalledTimes(failingIndex + 1);
        expect(error.response.status).toBe(404);
      }
    );
  });

  describe('searchCves', () => {
    const { input, handler } = Nvd.actions.searchCves;
    const call = (params: object) => handler(ctx(), input.parse(params));

    it('bounds the page size at 2000 and checks enums and date-times', () => {
      expect(input.safeParse({}).success).toBe(true);
      expect(input.safeParse({ resultsPerPage: 2000 }).success).toBe(true);
      expect(input.safeParse({ resultsPerPage: 2001 }).success).toBe(false);
      expect(input.safeParse({ resultsPerPage: 0 }).success).toBe(false);
      expect(input.safeParse({ startIndex: -1 }).success).toBe(false);
      expect(input.safeParse({ cvssV3Severity: 'CRITICAL' }).success).toBe(true);
      expect(input.safeParse({ cvssV3Severity: 'critical' }).success).toBe(false);
      expect(input.safeParse({ keywordSearch: '' }).success).toBe(false);
      expect(input.safeParse({ pubStartDate: '2024-01-01T00:00:00.000+05:30' }).success).toBe(true);
      expect(input.safeParse({ pubStartDate: '2024-01-01' }).success).toBe(false);
    });

    it.each(['cvssV3Severity', 'cvssV4Severity'])(
      'accepts only the NVD severities LOW, MEDIUM, HIGH and CRITICAL in %s',
      (field) => {
        ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].forEach((value) =>
          expect(input.safeParse({ [field]: value }).success).toBe(true)
        );
        ['NONE', 'critical', ''].forEach((value) =>
          expect(input.safeParse({ [field]: value }).error?.issues[0]).toMatchObject({
            code: 'invalid_value',
            path: [field],
          })
        );
      }
    );

    it.each([
      [{ noRejected: true }, { noRejected: '', resultsPerPage: 3 }],
      [{ noRejected: false }, { resultsPerPage: 3 }],
      [{}, { resultsPerPage: 3 }],
    ])('sends noRejected as a bare flag only when it is true (%j)', async (params, sent) => {
      get.mockResolvedValue(page([]));
      await call(params);
      expect(get).toHaveBeenCalledWith(CVES_URL, { params: sent });
    });

    it('accepts free text up to 1000 characters and date-times up to 40 characters', () => {
      const tooBig = (params: object) => input.safeParse(params).error?.issues[0].code;
      expect(input.safeParse({ keywordSearch: 'x'.repeat(1000) }).success).toBe(true);
      expect(tooBig({ keywordSearch: 'x'.repeat(1001) })).toBe('too_big');
      const at40 = '2024-01-01T00:00:00.00000000000000+05:30';
      expect(at40).toHaveLength(40);
      expect(input.safeParse({ pubStartDate: at40 }).success).toBe(true);
      expect(tooBig({ pubStartDate: at40.replace('.', '.0') })).toBe('too_big');
    });

    it('sends set inputs only, true flags as bare parameters, and returns the page unchanged', async () => {
      get.mockResolvedValue(page(['CVE-2021-44228']));

      const result = await call({
        keywordSearch: 'log4j',
        keywordExactMatch: true,
        hasKev: true,
        isVulnerable: false,
        cvssV3Severity: 'CRITICAL',
        resultsPerPage: 5,
        startIndex: 10,
      });

      expect(get).toHaveBeenCalledWith(CVES_URL, {
        params: {
          keywordSearch: 'log4j',
          keywordExactMatch: '',
          hasKev: '',
          cvssV3Severity: 'CRITICAL',
          resultsPerPage: 5,
          startIndex: 10,
        },
      });
      expect(result).toEqual(page(['CVE-2021-44228']).data);
    });

    it('asks for 3 CVEs per page when resultsPerPage is unset', async () => {
      get.mockResolvedValue(page([]));
      await call({ hasKev: true });
      expect(get).toHaveBeenCalledWith(CVES_URL, { params: { hasKev: '', resultsPerPage: 3 } });
    });

    it('accepts a window of exactly 120 days', async () => {
      get.mockResolvedValue(page([]));
      await call({
        pubStartDate: '2024-01-01T00:00:00.000Z',
        pubEndDate: '2024-04-30T00:00:00.000Z',
      });
      expect(get).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['pubStartDate', 'pubEndDate'],
      ['lastModStartDate', 'lastModEndDate'],
    ])('fails without a request when %s to %s spans more than 120 days', async (start, end) => {
      await expect(
        call({
          [start]: '2024-01-01T00:00:00.000Z',
          [end]: '2024-04-30T00:00:00.001Z',
        })
      ).rejects.toThrow(
        'searchCves: 2024-01-01T00:00:00.000Z to 2024-04-30T00:00:00.001Z spans more than 120 days, the NVD maximum; split the window into several calls'
      );
      expect(get).not.toHaveBeenCalled();
    });

    it('throws the status and the message header text', async () => {
      get.mockRejectedValue(httpError(404, { message: 'Date range cannot exceed 120 days.' }));
      await expect(call({ pubStartDate: '2024-01-01T00:00:00Z' })).rejects.toThrow(
        'searchCves failed (HTTP 404): Date range cannot exceed 120 days.'
      );
    });

    it('throws the status alone when NVD sends no message header', async () => {
      get.mockRejectedValue(httpError(503));
      await expect(call({})).rejects.toThrow(/^searchCves failed \(HTTP 503\)$/);
      expect(get).toHaveBeenCalledTimes(1);
    });

    it('rethrows an error without a response unchanged', async () => {
      get.mockRejectedValue(new Error('socket hang up'));
      await expect(call({})).rejects.toThrow(/^socket hang up$/);
    });
  });

  describe('getCveHistory', () => {
    const { input, handler } = Nvd.actions.getCveHistory;
    const call = (params: object) => handler(ctx(), input.parse(params));

    it('bounds the page size at 5000 and checks the CVE id', () => {
      expect(input.safeParse({ resultsPerPage: 5000 }).success).toBe(true);
      expect(input.safeParse({ resultsPerPage: 5001 }).success).toBe(false);
      expect(input.safeParse({ cveId: 'CVE-2021-44228' }).success).toBe(true);
      expect(input.safeParse({ cveId: '' }).success).toBe(false);
    });

    it('accepts each of the 16 NVD event names in eventName and rejects any other value', () => {
      [
        'CVE Received',
        'Initial Analysis',
        'Reanalysis',
        'CVE Modified',
        'Modified Analysis',
        'CVE Translated',
        'Vendor Comment',
        'CVE Source Update',
        'CPE Deprecation Remap',
        'CWE Remap',
        'Reference Tag Update',
        'CVE Rejected',
        'CVE Unrejected',
        'CVE CISA KEV Update',
        'Data Remediation',
        'CVE Status Change',
      ].forEach((eventName) => expect(input.safeParse({ eventName }).success).toBe(true));
      ['cve modified', 'CVE Modified,Reanalysis', 'Analysis', ''].forEach((eventName) =>
        expect(input.safeParse({ eventName }).error?.issues[0]).toMatchObject({
          code: 'invalid_value',
          path: ['eventName'],
        })
      );
    });

    it('sends the set inputs to the CVE history endpoint', async () => {
      get.mockResolvedValue({ data: { totalResults: 0, cveChanges: [] } });
      await call({ cveId: 'CVE-2021-44228', eventName: 'CVE Modified', startIndex: 0 });
      expect(get).toHaveBeenCalledWith(CVE_HISTORY_URL, {
        params: {
          cveId: 'CVE-2021-44228',
          eventName: 'CVE Modified',
          startIndex: 0,
          resultsPerPage: 20,
        },
      });
    });

    it('fails without a request when the change window spans more than 120 days', async () => {
      await expect(
        call({
          changeStartDate: '2024-01-01T00:00:00.000Z',
          changeEndDate: '2024-05-01T00:00:00.000Z',
        })
      ).rejects.toThrow(/^getCveHistory: .* spans more than 120 days/);
      expect(get).not.toHaveBeenCalled();
    });

    it('throws the status and the message header text', async () => {
      get.mockRejectedValue(httpError(404, { message: 'Invalid apiKey.' }));
      await expect(call({ cveId: 'CVE-2021-44228' })).rejects.toThrow(
        'getCveHistory failed (HTTP 404): Invalid apiKey.'
      );
    });
  });

  describe('searchProducts', () => {
    const { input, handler } = Nvd.actions.searchProducts;
    const call = (params: object) => handler(ctx(), input.parse(params));

    it('bounds the page size at 10000', () => {
      expect(input.safeParse({ resultsPerPage: 10000 }).success).toBe(true);
      expect(input.safeParse({ resultsPerPage: 10001 }).success).toBe(false);
    });

    it('sends the set inputs to the CPE endpoint and returns the page', async () => {
      const data = { totalResults: 1, products: [{ cpe: { cpeName: 'cpe:2.3:a:apache:log4j' } }] };
      get.mockResolvedValue({ data });
      const result = await call({
        cpeMatchString: 'cpe:2.3:a:apache:log4j',
        keywordExactMatch: false,
      });
      expect(get).toHaveBeenCalledWith(CPES_URL, {
        params: { cpeMatchString: 'cpe:2.3:a:apache:log4j', resultsPerPage: 50 },
      });
      expect(result).toEqual(data);
    });

    it('throws the status and the message header text', async () => {
      get.mockRejectedValue(httpError(404, { message: 'Invalid apiKey.' }));
      await expect(call({ keywordSearch: 'log4j' })).rejects.toThrow(
        'searchProducts failed (HTTP 404): Invalid apiKey.'
      );
    });
  });

  describe('test', () => {
    const run = (authType?: string) => Nvd.test?.handler(ctx(authType));

    it.each([
      ['api_key_header', 'Connected to NVD with the API key'],
      ['none', 'Connected to NVD without an API key'],
    ])('reads CVE-2021-44228 with auth type %s', async (authType, message) => {
      get.mockResolvedValue(page(['CVE-2021-44228']));
      await expect(run(authType)).resolves.toEqual({ message });
      expect(get).toHaveBeenCalledWith(CVES_URL, { params: { cveId: 'CVE-2021-44228' } });
    });

    it('fails on a response without the CVE', async () => {
      get.mockResolvedValue({ data: '<html>' });
      await expect(run()).rejects.toThrow(
        'Connection test failed: NVD did not return CVE-2021-44228'
      );
    });

    it('fails with the message header of a rejected key', async () => {
      get.mockRejectedValue(httpError(404, { message: 'Invalid apiKey.' }));
      await expect(run('api_key_header')).rejects.toThrow(
        'Connection test failed (HTTP 404): Invalid apiKey.'
      );
    });
  });
});
