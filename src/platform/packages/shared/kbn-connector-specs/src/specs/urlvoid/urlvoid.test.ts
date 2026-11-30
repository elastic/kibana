/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { URLVoidConnector } from './urlvoid';

describe('URLVoidConnector', () => {
  const mockClient = {
    post: jest.fn(),
  };

  const mockContext = {
    client: mockClient,
    log: {},
    secrets: {
      authType: 'api_key_header' as const,
      'X-Api-Key': 'test-api-key',
    },
  } as unknown as ActionContext;

  const engines = {
    engine1: { name: 'Engine One', detected: true },
    engine2: { name: 'Engine Two', detected: false },
    engine3: { name: 'Engine Three', detected: true },
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('never puts the API key in a URL', async () => {
    mockClient.post.mockResolvedValue({ data: {} });

    await URLVoidConnector.actions.scanDomain.handler(mockContext, { domain: 'example.com' });
    await URLVoidConnector.actions.checkUrl.handler(mockContext, { url: 'https://example.com/' });
    await URLVoidConnector.actions.getDomainInfo.handler(mockContext, { domain: 'example.com' });
    await URLVoidConnector.actions.scanDomainStats.handler(mockContext, {});
    await URLVoidConnector.test.handler(mockContext);

    for (const [url] of mockClient.post.mock.calls) {
      expect(url).not.toContain('test-api-key');
    }
  });

  describe('scanDomain action', () => {
    it('should scan domain and return reputation details', async () => {
      mockClient.post.mockResolvedValue({
        data: {
          host: 'example.com',
          blacklists: { engines, detections: 2, engines_count: 3 },
          risk_score: { result: 60 },
        },
      });

      const result = await URLVoidConnector.actions.scanDomain.handler(mockContext, {
        domain: 'example.com',
      });

      expect(mockClient.post).toHaveBeenCalledWith('https://api.apivoid.com/v2/domain-reputation', {
        host: 'example.com',
      });
      expect(result).toEqual({
        domain: 'example.com',
        riskScore: 60,
        detections: 2,
        enginesCount: 3,
        flaggedBy: ['Engine One', 'Engine Three'],
      });
    });

    it('should handle clean domain with no detections', async () => {
      mockClient.post.mockResolvedValue({
        data: {
          blacklists: { engines: {}, detections: 0, engines_count: 30 },
          risk_score: { result: 0 },
        },
      });

      const result = (await URLVoidConnector.actions.scanDomain.handler(mockContext, {
        domain: 'google.com',
      })) as { detections: number; riskScore: number; flaggedBy: string[] };

      expect(result.detections).toBe(0);
      expect(result.riskScore).toBe(0);
      expect(result.flaggedBy).toEqual([]);
    });
  });

  describe('checkUrl action', () => {
    it('should check the full URL', async () => {
      const redirection = { found: true, external: true, url: 'https://elsewhere.example.org/' };
      mockClient.post.mockResolvedValue({
        data: {
          domain_blacklist: { engines, detections: 2, engines_count: 3 },
          risk_score: { result: 100 },
          redirection,
        },
      });

      const result = await URLVoidConnector.actions.checkUrl.handler(mockContext, {
        url: 'https://suspicious.example.com/path',
      });

      expect(mockClient.post).toHaveBeenCalledWith('https://api.apivoid.com/v2/url-reputation', {
        url: 'https://suspicious.example.com/path',
      });
      expect(result).toEqual({
        url: 'https://suspicious.example.com/path',
        riskScore: 100,
        detections: 2,
        enginesCount: 3,
        flaggedBy: ['Engine One', 'Engine Three'],
        redirection,
      });
    });
  });

  describe('getDomainInfo action', () => {
    it('should retrieve registration details', async () => {
      mockClient.post.mockResolvedValue({
        data: {
          host: 'example.com',
          domain_registered: 'yes',
          domain_creation_date: '1995-08-14',
          domain_age_in_days: 11431,
          registrar: 'RESERVED-Internet Assigned Numbers Authority',
          owner_organization: 'Internet Assigned Numbers Authority',
          owner_country: 'US',
          nameservers: [
            { name: 'a.iana-servers.net', ipv4: '199.43.135.53', ipv6: '' },
            { name: 'b.iana-servers.net', ipv4: '199.43.133.53', ipv6: '' },
          ],
        },
      });

      const result = await URLVoidConnector.actions.getDomainInfo.handler(mockContext, {
        domain: 'example.com',
      });

      expect(mockClient.post).toHaveBeenCalledWith('https://api.apivoid.com/v2/domain-info', {
        host: 'example.com',
      });
      expect(result).toEqual({
        domain: 'example.com',
        registered: 'yes',
        creationDate: '1995-08-14',
        ageInDays: 11431,
        registrar: 'RESERVED-Internet Assigned Numbers Authority',
        ownerOrganization: 'Internet Assigned Numbers Authority',
        ownerCountry: 'US',
        nameservers: ['a.iana-servers.net', 'b.iana-servers.net'],
      });
    });
  });

  describe('scanDomainStats action', () => {
    it('should retrieve credit usage', async () => {
      mockClient.post.mockResolvedValue({
        data: {
          credits: { remained: 450, next_reset_datetime: '2026-12-01 00:00:00' },
        },
      });

      const result = await URLVoidConnector.actions.scanDomainStats.handler(mockContext, {});

      expect(mockClient.post).toHaveBeenCalledWith('https://api.apivoid.com/v2/account-info');
      expect(result).toEqual({
        creditsRemaining: 450,
        nextReset: '2026-12-01 00:00:00',
      });
    });
  });

  describe('test handler', () => {
    const testSpec = URLVoidConnector.test;

    it('should return success when API is accessible', async () => {
      mockClient.post.mockResolvedValue({ data: { credits: { remained: 500 } } });

      const result = await testSpec.handler(mockContext);

      expect(mockClient.post).toHaveBeenCalledWith('https://api.apivoid.com/v2/account-info');
      expect(result).toEqual({});
    });

    it('should throw on error', async () => {
      mockClient.post.mockRejectedValue(new Error('Invalid API key'));

      await expect(testSpec.handler(mockContext)).rejects.toThrow();
    });
  });

  describe('checkUrl input bounds', () => {
    const prefix = 'https://example.com/';
    it.each([
      [8192, true],
      [8193, false],
    ])('url of %d characters valid=%s', (length, expected) => {
      expect(
        URLVoidConnector.actions.checkUrl.input.safeParse({
          url: `${prefix}${'a'.repeat(length - prefix.length)}`,
        }).success
      ).toBe(expected);
    });
  });
});
