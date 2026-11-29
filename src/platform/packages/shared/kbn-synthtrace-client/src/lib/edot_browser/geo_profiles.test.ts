/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createSeededRandom } from '../utils/seeded_random';
import { GEO_PROFILES, pickGeoProfile, withGeoPerformance } from './geo_profiles';
import { HEALTH_PROFILES } from './health_profiles';

describe('geo profiles', () => {
  describe('GEO_PROFILES', () => {
    it('keys every profile by its ISO code, with an ISO 3166-1 alpha-2 code', () => {
      Object.entries(GEO_PROFILES).forEach(([id, { countryIsoCode }]) => {
        expect(countryIsoCode).toBe(id);
        expect(countryIsoCode).toMatch(/^[A-Z]{2}$/);
      });
    });

    it('spreads the countries over fast and slow connections', () => {
      const factors = Object.values(GEO_PROFILES).map(({ networkFactor }) => networkFactor);

      expect(Math.min(...factors)).toBeLessThan(0.8);
      expect(Math.max(...factors)).toBeGreaterThan(2);
    });

    it('keeps the audience of the default weights close to the health of the apps', () => {
      const profiles = Object.values(GEO_PROFILES);
      const total = profiles.reduce((sum, { weight }) => sum + weight, 0);
      const mean = (key: 'networkFactor' | 'deviceFactor') =>
        profiles.reduce((sum, profile) => sum + profile[key] * profile.weight, 0) / total;

      expect(mean('networkFactor')).toBeGreaterThan(0.9);
      expect(mean('networkFactor')).toBeLessThan(1.3);
      expect(mean('deviceFactor')).toBeGreaterThan(0.9);
      expect(mean('deviceFactor')).toBeLessThan(1.3);
    });
  });

  describe('pickGeoProfile', () => {
    it('picks a city of the country it picks', () => {
      const random = createSeededRandom('geo');
      for (let i = 0; i < 200; i++) {
        const { profile, geo } = pickGeoProfile(random);

        expect(geo.countryIsoCode).toBe(profile.countryIsoCode);
        expect(profile.cities.map(({ cityName }) => cityName)).toContain(geo.cityName);
      }
    });

    it('picks by weight', () => {
      const random = createSeededRandom('geo-weights');
      const picked = Array.from({ length: 3000 }, () => pickGeoProfile(random).geo.countryIsoCode);
      const share = (code: string) => picked.filter((country) => country === code).length / 3000;

      expect(share('US')).toBeGreaterThan(share('GB'));
      expect(share('GB')).toBeGreaterThan(share('NG'));
      expect(new Set(picked).size).toBe(Object.keys(GEO_PROFILES).length);
    });

    it('only picks the countries of an audience, by its weights', () => {
      const random = createSeededRandom('geo-audience');
      const picked = Array.from(
        { length: 1000 },
        () => pickGeoProfile(random, { DE: 3, BR: 1 }).geo.countryIsoCode
      );
      const germany = picked.filter((country) => country === 'DE').length;

      expect(new Set(picked)).toEqual(new Set(['DE', 'BR']));
      expect(germany).toBeGreaterThan(650);
      expect(germany).toBeLessThan(850);
    });
  });

  describe('withGeoPerformance', () => {
    const health = HEALTH_PROFILES.healthy;

    it('slows loading down by the network factor and interactions by the device factor', () => {
      const slow = withGeoPerformance(health, { networkFactor: 2, deviceFactor: 3 });

      expect(slow.lcp.median).toBe(health.lcp.median * 2);
      expect(slow.ttfb.median).toBe(health.ttfb.median * 2);
      expect(slow.fcp.median).toBe(health.fcp.median * 2);
      expect(slow.httpLatency.median).toBe(health.httpLatency.median * 2);
      expect(slow.resourceDuration.median).toBe(health.resourceDuration.median * 2);
      expect(slow.inp.median).toBe(health.inp.median * 3);
    });

    it('keeps the spread, the layout shifts and the failure and error rates', () => {
      const slow = withGeoPerformance(health, { networkFactor: 2, deviceFactor: 3 });

      expect(slow.lcp.sigma).toBe(health.lcp.sigma);
      expect(slow.cls).toEqual(health.cls);
      expect(slow.httpFailureRate).toBe(health.httpFailureRate);
      expect(slow.jsErrorRate).toBe(health.jsErrorRate);
    });

    it('does not change the profile it is given', () => {
      const before = JSON.stringify(health);
      withGeoPerformance(health, { networkFactor: 2, deviceFactor: 3 });

      expect(JSON.stringify(health)).toBe(before);
    });
  });
});
