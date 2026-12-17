/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { GreyNoiseConnector } from './greynoise';

describe('GreyNoiseConnector', () => {
  const mockClient = {
    get: jest.fn(),
  };

  const mockContext = {
    client: mockClient,
    log: {},
  } as unknown as ActionContext;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('getIpContext action', () => {
    it('should retrieve full IP context information', async () => {
      mockClient.get.mockResolvedValue({
        data: {
          ip: '1.2.3.4',
          internet_scanner_intelligence: {
            found: true,
            classification: 'malicious',
            first_seen: '2024-01-01',
            last_seen: '2024-01-15',
            actor: 'unknown',
            tags: [
              { id: 'a', slug: 'web-crawler', name: 'Web Crawler' },
              { id: 'b', slug: 'ssh-bruteforcer', name: 'SSH Bruteforcer' },
            ],
          },
        },
      });

      const result = await GreyNoiseConnector.actions.getIpContext.handler(mockContext, {
        ip: '1.2.3.4',
      });

      expect(mockClient.get).toHaveBeenCalledWith('https://api.greynoise.io/v3/ip/1.2.3.4', {});
      expect(result).toEqual({
        ip: '1.2.3.4',
        seen: true,
        classification: 'malicious',
        firstSeen: '2024-01-01',
        lastSeen: '2024-01-15',
        actor: 'unknown',
        tags: ['Web Crawler', 'SSH Bruteforcer'],
      });
    });

    it('should handle an IP GreyNoise has not seen', async () => {
      mockClient.get.mockResolvedValue({
        data: {
          ip: '192.0.2.1',
          internet_scanner_intelligence: { found: false, tags: [] },
        },
      });

      const result = (await GreyNoiseConnector.actions.getIpContext.handler(mockContext, {
        ip: '192.0.2.1',
      })) as { seen: boolean; tags: string[] };

      expect(result.seen).toBe(false);
      expect(result.tags).toEqual([]);
    });
  });

  describe('quickLookup action', () => {
    it('should perform a quick lookup', async () => {
      mockClient.get.mockResolvedValue({
        data: {
          ip: '1.2.3.4',
          internet_scanner_intelligence: { found: true, classification: 'malicious' },
          business_service_intelligence: { found: false, trust_level: '' },
        },
      });

      const result = await GreyNoiseConnector.actions.quickLookup.handler(mockContext, {
        ip: '1.2.3.4',
      });

      expect(mockClient.get).toHaveBeenCalledWith('https://api.greynoise.io/v3/ip/1.2.3.4', {
        params: { quick: true },
      });
      expect(result).toEqual({
        ip: '1.2.3.4',
        noise: true,
        classification: 'malicious',
        riot: false,
      });
    });
  });

  describe('getMetadata action', () => {
    it('should retrieve IP metadata', async () => {
      mockClient.get.mockResolvedValue({
        data: {
          ip: '1.2.3.4',
          internet_scanner_intelligence: {
            found: true,
            metadata: {
              asn: 'AS15169',
              source_city: 'Mountain View',
              source_country: 'United States',
              source_country_code: 'US',
              organization: 'Google LLC',
              rdns: 'scanner.example.com',
              category: 'hosting',
            },
          },
        },
      });

      const result = await GreyNoiseConnector.actions.getMetadata.handler(mockContext, {
        ip: '1.2.3.4',
      });

      expect(mockClient.get).toHaveBeenCalledWith('https://api.greynoise.io/v3/ip/1.2.3.4', {});
      expect(result).toEqual({
        ip: '1.2.3.4',
        asn: 'AS15169',
        city: 'Mountain View',
        country: 'United States',
        countryCode: 'US',
        organization: 'Google LLC',
        rdns: 'scanner.example.com',
        category: 'hosting',
      });
    });
  });

  describe('riotLookup action', () => {
    it('should check if IP is in RIOT list', async () => {
      mockClient.get.mockResolvedValue({
        data: {
          ip: '8.8.8.8',
          business_service_intelligence: {
            found: true,
            category: 'public_dns',
            name: 'Google Public DNS',
            description: 'Google DNS Service',
            explanation: 'IP is part of known benign service',
            trust_level: '1',
            last_updated: '2024-01-15',
          },
        },
      });

      const result = await GreyNoiseConnector.actions.riotLookup.handler(mockContext, {
        ip: '8.8.8.8',
      });

      expect(mockClient.get).toHaveBeenCalledWith('https://api.greynoise.io/v3/ip/8.8.8.8', {});
      expect(result).toEqual({
        ip: '8.8.8.8',
        riot: true,
        category: 'public_dns',
        name: 'Google Public DNS',
        description: 'Google DNS Service',
        explanation: 'IP is part of known benign service',
        trustLevel: '1',
        lastUpdated: '2024-01-15',
      });
    });

    it('should handle IP not in RIOT list', async () => {
      mockClient.get.mockResolvedValue({
        data: { ip: '1.2.3.4', business_service_intelligence: { found: false } },
      });

      const result = (await GreyNoiseConnector.actions.riotLookup.handler(mockContext, {
        ip: '1.2.3.4',
      })) as { riot: boolean };

      expect(result.riot).toBe(false);
    });
  });

  describe('test handler', () => {
    const testSpec = GreyNoiseConnector.test;

    it('should return success when API is accessible', async () => {
      mockClient.get.mockResolvedValue({ data: { message: 'pong' } });

      const result = await testSpec.handler(mockContext);

      expect(mockClient.get).toHaveBeenCalledWith('https://api.greynoise.io/ping');
      expect(result).toEqual({});
    });

    it('should throw on error', async () => {
      mockClient.get.mockRejectedValue(new Error('API key invalid'));

      await expect(testSpec.handler(mockContext)).rejects.toThrow();
    });
  });
});
