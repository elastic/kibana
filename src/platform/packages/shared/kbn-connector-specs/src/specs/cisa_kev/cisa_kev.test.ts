/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { CisaKev } from './cisa_kev';

const FEED = 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json';

const entry = (cveID: string, vendorProject: string, product: string, dateAdded: string) => ({
  cveID,
  vendorProject,
  product,
  vulnerabilityName: `${vendorProject} ${product} vulnerability`,
  dateAdded,
  shortDescription: 'Description',
  requiredAction: 'Apply mitigations per vendor instructions.',
  dueDate: '2026-12-31',
  knownRansomwareCampaignUse: 'Unknown',
  notes: '',
  cwes: [],
});

const log4j = entry('CVE-2021-44228', 'Apache', 'Log4j2', '2021-12-10');
const exchangeOld = entry('CVE-2021-26855', 'Microsoft', 'Exchange Server', '2021-11-03');
const exchangeNew = entry('CVE-2023-21529', 'Microsoft', 'Exchange Server', '2026-12-01');
const windows = entry('CVE-2026-20001', 'Microsoft', 'Windows', '2026-12-01');
const fortios = entry('CVE-2026-10000', 'Fortinet', 'FortiOS', '2026-12-05');

const catalog = {
  title: 'CISA Catalog of Known Exploited Vulnerabilities',
  catalogVersion: '2026.12.09',
  dateReleased: '2026-12-09T20:16:27.0000Z',
  count: 5,
  vulnerabilities: [log4j, exchangeOld, windows, exchangeNew, fortios],
};

describe('CisaKev', () => {
  const get = jest.fn();
  const ctx = { client: { get }, log: {} } as unknown as ActionContext;
  const { actions } = CisaKev;

  beforeEach(() => {
    get.mockReset();
    get.mockResolvedValue({ data: catalog });
  });

  it('needs no credential', () => {
    expect(CisaKev.auth).toEqual({ types: ['none'] });
  });

  it('offers the three bounded actions to agents and keeps getCatalog out of them', () => {
    expect(CisaKev.metadata.isTechnicalPreview).toBe(true);
    expect(actions.getCatalog.isTool).toBe(false);
    expect(actions.checkCve.isTool).toBe(true);
    expect(actions.queryByVendorProduct.isTool).toBe(true);
    expect(actions.queryByDateAdded.isTool).toBe(true);
  });

  describe('getCatalog', () => {
    it('returns the feed unchanged from one GET of the fixed feed address', async () => {
      const result = await actions.getCatalog.handler(ctx, {});
      expect(get).toHaveBeenCalledTimes(1);
      expect(get).toHaveBeenCalledWith(FEED, { maxContentLength: 10485760 });
      expect(result).toBe(catalog);
    });

    it.each([
      ['an HTML page', '<html>moved</html>'],
      ['JSON without a vulnerabilities array', { catalogVersion: '1', vulnerabilities: {} }],
      ['an empty body', ''],
    ])('throws naming the action when the feed returns %s', async (_name, data) => {
      get.mockResolvedValue({ data });
      await expect(actions.getCatalog.handler(ctx, {})).rejects.toThrow(
        'getCatalog failed: the CISA feed did not return the KEV catalog'
      );
    });

    it('throws the platform error unchanged on a failed request', async () => {
      const error = Object.assign(new Error('Request failed with status code 403'), {
        response: { status: 403 },
      });
      get.mockRejectedValue(error);
      await expect(actions.getCatalog.handler(ctx, {})).rejects.toBe(error);
      expect(get).toHaveBeenCalledTimes(1);
    });
  });

  describe('checkCve', () => {
    it('trims and upper-cases the CVE ID before the exact match', async () => {
      const input = actions.checkCve.input.parse({ cveId: '  cve-2021-44228 ' });
      expect(input).toEqual({ cveId: 'CVE-2021-44228' });
      const result = await actions.checkCve.handler(ctx, input);
      expect(result).toEqual({
        inCatalog: true,
        catalogVersion: '2026.12.09',
        dateReleased: '2026-12-09T20:16:27.0000Z',
        entry: log4j,
      });
    });

    it('returns inCatalog false and entry null for a CVE that is not listed', async () => {
      const result = await actions.checkCve.handler(ctx, { cveId: 'CVE-1999-0001' });
      expect(result).toMatchObject({ inCatalog: false, entry: null });
    });

    it('passes an entry through when its optional fields are absent', async () => {
      const bare = { ...log4j } as Partial<typeof log4j>;
      delete bare.knownRansomwareCampaignUse;
      delete bare.notes;
      delete bare.cwes;
      get.mockResolvedValue({ data: { ...catalog, vulnerabilities: [bare] } });
      const result = await actions.checkCve.handler(ctx, { cveId: 'CVE-2021-44228' });
      expect(result).toMatchObject({ inCatalog: true, entry: bare });
    });

    it('does not match a CVE ID that only starts with a listed one', async () => {
      const result = await actions.checkCve.handler(ctx, { cveId: 'CVE-2021-442280' });
      expect(result).toMatchObject({ inCatalog: false, entry: null });
    });

    it('throws naming the action when the feed is not the KEV document', async () => {
      get.mockResolvedValue({ data: '<html></html>' });
      await expect(actions.checkCve.handler(ctx, { cveId: 'CVE-2021-44228' })).rejects.toThrow(
        'checkCve failed: the CISA feed did not return the KEV catalog'
      );
    });

    it.each([
      ['missing', {}],
      ['empty', { cveId: '' }],
      ['not a CVE ID', { cveId: 'GHSA-1234-5678' }],
      ['a sequence of 3 digits', { cveId: 'CVE-2021-123' }],
      ['one character over the longest CVE ID', { cveId: `CVE-2021-${'1'.repeat(20)}` }],
    ])('rejects a cveId that is %s', (_name, value) => {
      expect(actions.checkCve.input.safeParse(value).success).toBe(false);
    });

    it('accepts the longest CVE ID', () => {
      const cveId = `CVE-2021-${'1'.repeat(19)}`;
      expect(actions.checkCve.input.safeParse({ cveId }).success).toBe(true);
    });
  });

  describe('queryByVendorProduct', () => {
    it('matches case-insensitive text anywhere in vendorProject, newest first', async () => {
      const input = actions.queryByVendorProduct.input.parse({ vendor: ' micro ' });
      const result = await actions.queryByVendorProduct.handler(ctx, input);
      expect(result).toEqual({
        catalogVersion: '2026.12.09',
        dateReleased: '2026-12-09T20:16:27.0000Z',
        count: 3,
        truncated: false,
        entries: [exchangeNew, windows, exchangeOld],
      });
    });

    it('needs both to match when vendor and product are given', async () => {
      const input = actions.queryByVendorProduct.input.parse({
        vendor: 'microsoft',
        product: 'EXCHANGE',
      });
      const result = await actions.queryByVendorProduct.handler(ctx, input);
      expect(result).toMatchObject({ count: 2, entries: [exchangeNew, exchangeOld] });
    });

    it('cuts the sorted matches to limit and reports truncated with the full count', async () => {
      const input = actions.queryByVendorProduct.input.parse({ vendor: 'Microsoft', limit: 1 });
      const result = await actions.queryByVendorProduct.handler(ctx, input);
      expect(result).toMatchObject({ count: 3, truncated: true, entries: [exchangeNew] });
    });

    it('returns count 0 and no entries when nothing matches', async () => {
      const input = actions.queryByVendorProduct.input.parse({ product: 'Nothing' });
      const result = await actions.queryByVendorProduct.handler(ctx, input);
      expect(result).toMatchObject({ count: 0, truncated: false, entries: [] });
    });

    it('defaults limit to 25 and offset to 0', () => {
      expect(actions.queryByVendorProduct.input.parse({ vendor: 'Cisco' })).toEqual({
        vendor: 'Cisco',
        limit: 25,
        offset: 0,
      });
    });

    it('rejects an input without vendor and product, naming the action', () => {
      const parsed = actions.queryByVendorProduct.input.safeParse({ limit: 10 });
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues[0].message).toBe(
        'queryByVendorProduct needs vendor, product, or both'
      );
    });

    it.each([
      ['a blank vendor', { vendor: '   ' }],
      ['a blank product', { product: '   ' }],
      ['a product over 256 characters', { product: 'p'.repeat(257) }],
      ['a vendor over 256 characters', { vendor: 'v'.repeat(257) }],
      ['limit 0', { vendor: 'Cisco', limit: 0 }],
      ['limit 31', { vendor: 'Cisco', limit: 31 }],
      ['a limit that is not an integer', { vendor: 'Cisco', limit: 1.5 }],
    ])('rejects %s', (_name, value) => {
      expect(actions.queryByVendorProduct.input.safeParse(value).success).toBe(false);
    });

    it('accepts a product of 256 characters', () => {
      const parsed = actions.queryByVendorProduct.input.safeParse({ product: 'p'.repeat(256) });
      expect(parsed.success).toBe(true);
    });

    it('accepts limit 30', () => {
      const parsed = actions.queryByVendorProduct.input.safeParse({ vendor: 'Cisco', limit: 30 });
      expect(parsed.success).toBe(true);
    });

    it('accepts offset 10000 and rejects offset 10001', () => {
      const { input } = actions.queryByVendorProduct;
      expect(input.safeParse({ vendor: 'Cisco', offset: 10000 }).success).toBe(true);
      expect(input.safeParse({ vendor: 'Cisco', offset: 10001 }).success).toBe(false);
    });

    it('folds the case of non-ASCII letters', async () => {
      const ecole = entry('CVE-2026-30001', 'ÉCOLE Systems', 'Portail', '2026-12-02');
      get.mockResolvedValue({ data: { ...catalog, vulnerabilities: [log4j, ecole] } });
      const input = actions.queryByVendorProduct.input.parse({ vendor: 'école' });
      const result = await actions.queryByVendorProduct.handler(ctx, input);
      expect(result).toMatchObject({ count: 1, entries: [ecole] });
    });
  });

  describe('queryByDateAdded', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it('includes both days of the range and sorts newest first, then by CVE ID', async () => {
      const input = actions.queryByDateAdded.input.parse({
        startDate: '2026-12-01',
        endDate: '2026-12-05',
      });
      const result = await actions.queryByDateAdded.handler(ctx, input);
      expect(result).toEqual({
        catalogVersion: '2026.12.09',
        dateReleased: '2026-12-09T20:16:27.0000Z',
        count: 3,
        truncated: false,
        entries: [fortios, exchangeNew, windows],
      });
    });

    it('defaults endDate to today in UTC', async () => {
      jest.useFakeTimers({ now: new Date('2026-12-02T23:30:00Z') });
      const input = actions.queryByDateAdded.input.parse({ startDate: '2026-12-01' });
      const result = await actions.queryByDateAdded.handler(ctx, input);
      expect(result).toMatchObject({ count: 2, entries: [exchangeNew, windows] });
    });

    it('throws before any request when startDate is after the default endDate', async () => {
      jest.useFakeTimers({ now: new Date('2026-12-02T00:00:00Z') });
      const input = actions.queryByDateAdded.input.parse({ startDate: '2026-12-03' });
      await expect(actions.queryByDateAdded.handler(ctx, input)).rejects.toThrow(
        new Error('queryByDateAdded failed: startDate 2026-12-03 is after endDate 2026-12-02')
      );
      expect(get).not.toHaveBeenCalled();
    });

    it('cuts to limit and reports truncated', async () => {
      const input = actions.queryByDateAdded.input.parse({
        startDate: '2021-01-01',
        endDate: '2026-12-31',
        limit: 2,
      });
      const result = await actions.queryByDateAdded.handler(ctx, input);
      expect(result).toMatchObject({ count: 5, truncated: true, entries: [fortios, exchangeNew] });
    });

    it('pages with offset after the sort, keeping count', async () => {
      const range = { startDate: '2021-01-01', endDate: '2026-12-31', limit: 2 };
      const first = actions.queryByDateAdded.input.parse({ ...range, offset: 0 });
      const second = actions.queryByDateAdded.input.parse({ ...range, offset: 2 });
      expect(await actions.queryByDateAdded.handler(ctx, first)).toMatchObject({
        count: 5,
        truncated: true,
        entries: [fortios, exchangeNew],
      });
      expect(await actions.queryByDateAdded.handler(ctx, second)).toMatchObject({
        count: 5,
        truncated: true,
        entries: [windows, log4j],
      });
    });

    it.each([
      ['the last page', 3, [log4j, exchangeOld]],
      ['an offset equal to count', 5, []],
    ])('reports truncated false for %s', async (_name, offset, entries) => {
      const input = actions.queryByDateAdded.input.parse({
        startDate: '2021-01-01',
        endDate: '2026-12-31',
        limit: 2,
        offset,
      });
      const result = await actions.queryByDateAdded.handler(ctx, input);
      expect(result).toMatchObject({ count: 5, truncated: false, entries });
    });

    it('rejects startDate after endDate in the schema, naming the action', () => {
      const parsed = actions.queryByDateAdded.input.safeParse({
        startDate: '2026-12-05',
        endDate: '2026-12-01',
      });
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues[0].message).toBe(
        'queryByDateAdded: startDate must not be after endDate'
      );
    });

    it('accepts the same day as startDate and endDate', () => {
      const value = { startDate: '2026-12-01', endDate: '2026-12-01' };
      expect(actions.queryByDateAdded.input.safeParse(value).success).toBe(true);
    });

    it('accepts limit 30', () => {
      const value = { startDate: '2026-12-01', limit: 30 };
      expect(actions.queryByDateAdded.input.safeParse(value).success).toBe(true);
    });

    it('orders entries of the same day by CVE ID as text, not by sequence number', async () => {
      const longer = entry('CVE-2021-10000', 'Vendor', 'Product', '2026-12-03');
      const shorter = entry('CVE-2021-9999', 'Vendor', 'Product', '2026-12-03');
      get.mockResolvedValue({ data: { ...catalog, vulnerabilities: [shorter, longer] } });
      const input = actions.queryByDateAdded.input.parse({
        startDate: '2026-12-03',
        endDate: '2026-12-03',
      });
      const result = await actions.queryByDateAdded.handler(ctx, input);
      expect(result).toMatchObject({ count: 2, entries: [longer, shorter] });
    });

    it.each([
      ['startDate missing', {}],
      ['a date that is not YYYY-MM-DD', { startDate: '12/01/2026' }],
      ['a date-time', { startDate: '2026-12-01T00:00:00Z' }],
      ['limit 31', { startDate: '2026-12-01', limit: 31 }],
      ['offset -1', { startDate: '2026-12-01', offset: -1 }],
      ['an offset that is not an integer', { startDate: '2026-12-01', offset: 1.5 }],
      ['offset 10001', { startDate: '2026-12-01', offset: 10001 }],
    ])('rejects %s', (_name, value) => {
      expect(actions.queryByDateAdded.input.safeParse(value).success).toBe(false);
    });
  });

  describe('entries that break the usual shape', () => {
    it('skips entries without vendorProject, product, cveID or dateAdded instead of throwing', async () => {
      const noNames = { ...windows } as Partial<typeof windows>;
      delete noNames.vendorProject;
      delete noNames.product;
      const noIdOrDate = { ...fortios } as Partial<typeof fortios>;
      delete noIdOrDate.cveID;
      delete noIdOrDate.dateAdded;
      get.mockResolvedValue({
        data: { ...catalog, vulnerabilities: [noNames, noIdOrDate, exchangeNew] },
      });
      const vendorInput = actions.queryByVendorProduct.input.parse({ vendor: 'o', product: 'r' });
      expect(await actions.queryByVendorProduct.handler(ctx, vendorInput)).toMatchObject({
        count: 2,
        entries: [exchangeNew, noIdOrDate],
      });
      const dateInput = actions.queryByDateAdded.input.parse({
        startDate: '2021-01-01',
        endDate: '2026-12-31',
      });
      expect(await actions.queryByDateAdded.handler(ctx, dateInput)).toMatchObject({
        count: 2,
        entries: [exchangeNew, noNames],
      });
      expect(await actions.checkCve.handler(ctx, { cveId: 'CVE-2023-21529' })).toMatchObject({
        inCatalog: true,
        entry: exchangeNew,
      });
    });

    it('lists every copy of a duplicated cveID and checkCve returns the first', async () => {
      const copy = { ...log4j, notes: 'second copy' };
      get.mockResolvedValue({ data: { ...catalog, vulnerabilities: [log4j, copy] } });
      const input = actions.queryByVendorProduct.input.parse({ vendor: 'Apache' });
      expect(await actions.queryByVendorProduct.handler(ctx, input)).toMatchObject({
        count: 2,
        entries: [log4j, copy],
      });
      expect(await actions.checkCve.handler(ctx, { cveId: 'CVE-2021-44228' })).toMatchObject({
        entry: log4j,
      });
    });
  });

  describe('test', () => {
    it('passes when the feed is the KEV document', async () => {
      await expect(CisaKev.test?.handler(ctx)).resolves.toEqual({});
      expect(get).toHaveBeenCalledWith(FEED, { maxContentLength: 10485760 });
    });

    it('fails when the feed is not the KEV document', async () => {
      get.mockResolvedValue({ data: '<html></html>' });
      await expect(CisaKev.test?.handler(ctx)).rejects.toThrow(
        'Connector test failed: the CISA feed did not return the KEV catalog'
      );
    });
  });
});
