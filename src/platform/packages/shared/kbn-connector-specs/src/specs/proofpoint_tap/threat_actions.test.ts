/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, httpError, issues, mockClient, parse, run, sentGetUrl } from './test_helpers';

describe('Proofpoint TAP threat and campaign actions', () => {
  describe('getThreatSummary', () => {
    it('reads the threat as one encoded path segment and returns the body unchanged', async () => {
      const summary = { id: 'abc', category: 'malware', severity: 800, malware: [] };
      mockClient.get.mockResolvedValue({ data: summary });

      const result = await run('getThreatSummary', { threatId: ' a/b ' });

      expect(sentGetUrl()).toBe(`${API}/v2/threat/summary/a%2Fb`);
      expect(result).toEqual(summary);
    });

    it('refuses a blank id and dot segments', () => {
      expect(parse('getThreatSummary', { threatId: '  ' }).success).toBe(false);
      expect(issues('getThreatSummary', { threatId: '..' })).toEqual([
        'The id must not be a dot segment',
      ]);
      expect(issues('getThreatSummary', { threatId: '.' })).toEqual([
        'The id must not be a dot segment',
      ]);
      expect(parse('getThreatSummary', { threatId: 'x'.repeat(128) }).success).toBe(true);
      expect(parse('getThreatSummary', { threatId: 'x'.repeat(129) }).success).toBe(false);
      expect(parse('getThreatSummary', {}).success).toBe(false);
    });

    it('throws a 404 with its status', async () => {
      mockClient.get.mockRejectedValue(httpError(404));

      await expect(run('getThreatSummary', { threatId: 'missing' })).rejects.toMatchObject({
        response: { status: 404 },
      });
    });
  });

  describe('getForensics', () => {
    it('sends a threatId with includeCampaignForensics', async () => {
      mockClient.get.mockResolvedValue({
        data: { generated: '2026-12-01T10:00:00Z', reports: [] },
      });

      const result = await run('getForensics', { threatId: 't1', includeCampaignForensics: true });

      expect(sentGetUrl()).toBe(`${API}/v2/forensics?threatId=t1&includeCampaignForensics=true`);
      expect(result).toEqual({ generated: '2026-12-01T10:00:00Z', reports: [] });
    });

    it('sends includeCampaignForensics false when given false', async () => {
      mockClient.get.mockResolvedValue({ data: { reports: [] } });

      await run('getForensics', { threatId: 't1', includeCampaignForensics: false });

      expect(sentGetUrl()).toBe(`${API}/v2/forensics?threatId=t1&includeCampaignForensics=false`);
    });

    it('sends a campaignId alone', async () => {
      mockClient.get.mockResolvedValue({ data: { reports: [] } });

      await run('getForensics', { campaignId: 'c1' });

      expect(sentGetUrl()).toBe(`${API}/v2/forensics?campaignId=c1`);
    });

    it('returns the evidence time as the vendor sends it, even the always-zero value', async () => {
      const forensics = {
        generated: '2026-12-01T10:00:00Z',
        reports: [{ scope: 'threat', id: 't1', forensics: [{ type: 'file', time: 0 }] }],
      };
      mockClient.get.mockResolvedValue({ data: forensics });

      const result = await run('getForensics', { threatId: 't1' });

      expect(result).toEqual(forensics);
    });

    it('needs exactly one of threatId or campaignId', () => {
      expect(issues('getForensics', {})).toEqual(['Give exactly one of threatId or campaignId']);
      expect(issues('getForensics', { threatId: 't1', campaignId: 'c1' })).toContain(
        'Give exactly one of threatId or campaignId'
      );
      expect(parse('getForensics', { threatId: '   ' }).success).toBe(false);
      expect(parse('getForensics', { threatId: 'x'.repeat(129) }).success).toBe(false);
    });

    it('refuses includeCampaignForensics with a campaignId', () => {
      expect(issues('getForensics', { campaignId: 'c1', includeCampaignForensics: true })).toEqual([
        'includeCampaignForensics can only be used with threatId',
      ]);
    });
  });

  describe('listCampaignIds', () => {
    it('sends the interval and one page', async () => {
      const page = { campaigns: [{ id: 'c1', lastUpdatedAt: '2026-12-01T10:00:00Z' }] };
      mockClient.get.mockResolvedValue({ data: page });

      const result = await run('listCampaignIds', {
        interval: 'P1D/2026-12-01T00:00:00Z',
        size: 200,
        page: 2,
      });

      expect(sentGetUrl()).toBe(
        `${API}/v2/campaign/ids?interval=P1D%2F2026-12-01T00:00:00Z&size=200&page=2`
      );
      expect(result).toEqual(page);
    });

    it('caps page at 1000', () => {
      const interval = 'P1D/2026-12-01T00:00:00Z';
      expect(parse('listCampaignIds', { interval, page: 1000 }).success).toBe(true);
      expect(parse('listCampaignIds', { interval, page: 1001 }).success).toBe(false);
    });

    it('requires an interval and caps size at 200', () => {
      expect(parse('listCampaignIds', {}).success).toBe(false);
      expect(
        parse('listCampaignIds', { interval: 'P1D/2026-12-01T00:00:00Z', size: 201 }).success
      ).toBe(false);
      expect(
        parse('listCampaignIds', { interval: 'P1D/2026-12-01T00:00:00Z', size: 0 }).success
      ).toBe(false);
      expect(
        parse('listCampaignIds', { interval: 'P1D/2026-12-01T00:00:00Z', page: 0 }).success
      ).toBe(false);
    });

    it('throws a 429 with its status', async () => {
      mockClient.get.mockRejectedValue(httpError(429));

      await expect(
        run('listCampaignIds', { interval: 'P1D/2026-12-01T00:00:00Z' })
      ).rejects.toMatchObject({
        response: { status: 429 },
      });
      expect(mockClient.get).toHaveBeenCalledTimes(1);
    });
  });

  describe('getCampaign', () => {
    it('reads the campaign as one encoded path segment', async () => {
      const campaign = { id: 'c 1', name: 'Campaign', campaignMembers: [] };
      mockClient.get.mockResolvedValue({ data: campaign });

      const result = await run('getCampaign', { campaignId: 'c 1' });

      expect(sentGetUrl()).toBe(`${API}/v2/campaign/c%201`);
      expect(result).toEqual(campaign);
    });

    it('refuses dot segments and a missing id', () => {
      expect(issues('getCampaign', { campaignId: '..' })).toEqual([
        'The id must not be a dot segment',
      ]);
      expect(parse('getCampaign', {}).success).toBe(false);
    });
  });
});
