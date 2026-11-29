/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createSeededRandom } from '../utils/seeded_random';
import { BROWSER_PROFILES, type BrowserProfileId } from './browser_profiles';
import {
  assertGeoAudience,
  diurnalShare,
  geoBrowserMultipliers,
  geoBrowserWeights,
  GEO_PROFILES,
  localHourAt,
  pickGeoProfile,
  regionalSlowdownAt,
  REGIONAL_SLOWDOWN,
  withBrowserLanguage,
  withGeoPerformance,
} from './geo_profiles';
import { HEALTH_PROFILES } from './health_profiles';

const HOUR_MS = 3_600_000;
const profiles = Object.values(GEO_PROFILES);

describe('geo profiles', () => {
  describe('GEO_PROFILES', () => {
    it('covers the world: every continent and dozens of countries', () => {
      expect(profiles.length).toBeGreaterThanOrEqual(60);
      expect(new Set(profiles.map(({ continentCode }) => continentCode))).toEqual(
        new Set(['AF', 'AS', 'EU', 'NA', 'OC', 'SA'])
      );
      ['US', 'BR', 'GB', 'DE', 'IN', 'JP', 'AU', 'NG', 'ZA', 'EG', 'SA', 'RU', 'CN', 'ID'].forEach(
        (code) => expect(GEO_PROFILES).toHaveProperty(code)
      );
    });

    it('keys every profile by its ISO code, with an ISO 3166-1 alpha-2 code', () => {
      Object.entries(GEO_PROFILES).forEach(([id, { countryIsoCode }]) => {
        expect(countryIsoCode).toBe(id);
        expect(countryIsoCode).toMatch(/^[A-Z]{2}$/);
      });
    });

    it('has real places: regions of the country, coordinates on the globe, known time zones', () => {
      profiles.forEach(({ countryIsoCode, timezone, cities }) => {
        expect(() => localHourAt(timezone, 0)).not.toThrow();
        cities.forEach((city) => {
          expect(city.regionIsoCode.startsWith(`${countryIsoCode}-`)).toBe(true);
          expect(Math.abs(city.lat)).toBeLessThanOrEqual(90);
          expect(Math.abs(city.lon)).toBeLessThanOrEqual(180);
          expect(() => localHourAt(city.timezone ?? timezone, 0)).not.toThrow();
        });
      });
    });

    it('speaks the language of the country, as BCP 47 tags with weights', () => {
      profiles.forEach(({ languages }) => {
        expect(languages.length).toBeGreaterThan(0);
        languages.forEach(({ tag, weight }) => {
          expect(tag).toMatch(/^[a-z]{2,3}-[A-Z]{2}$/);
          expect(weight).toBeGreaterThan(0);
        });
      });
    });

    it('spreads the countries over fast and slow connections', () => {
      const factors = profiles.map(({ networkFactor }) => networkFactor);

      expect(Math.min(...factors)).toBeLessThan(0.8);
      expect(Math.max(...factors)).toBeGreaterThan(2.3);
      expect(GEO_PROFILES.JP.networkFactor).toBeLessThan(GEO_PROFILES.US.networkFactor);
      expect(GEO_PROFILES.NG.networkFactor).toBeGreaterThan(GEO_PROFILES.IN.networkFactor);
    });

    it('keeps the audience of the default weights close to the health of the apps', () => {
      const total = profiles.reduce((sum, { weight }) => sum + weight, 0);
      const mean = (key: 'networkFactor' | 'deviceFactor') =>
        profiles.reduce((sum, profile) => sum + profile[key] * profile.weight, 0) / total;

      expect(mean('networkFactor')).toBeGreaterThan(0.9);
      expect(mean('networkFactor')).toBeLessThan(1.4);
      expect(mean('deviceFactor')).toBeGreaterThan(0.9);
      expect(mean('deviceFactor')).toBeLessThan(1.4);
    });
  });

  describe('assertGeoAudience', () => {
    it('rejects a country that does not exist', () => {
      expect(() => assertGeoAudience({ US: 1, XX: 2 })).toThrow(
        'Unknown countries in the audience: XX'
      );
      expect(() => assertGeoAudience({ US: 1, BR: 2 })).not.toThrow();
    });
  });

  describe('pickGeoProfile', () => {
    it('picks a city, a language and a location of the country it picks', () => {
      const random = createSeededRandom('geo');
      for (let i = 0; i < 300; i++) {
        const { profile, geo, language } = pickGeoProfile(random);
        const city = profile.cities.find(({ cityName }) => cityName === geo.cityName);

        expect(geo.countryIsoCode).toBe(profile.countryIsoCode);
        expect(city).toBeDefined();
        expect(geo.regionIsoCode).toBe(city?.regionIsoCode);
        expect(profile.languages.map(({ tag }) => tag)).toContain(language);
        // Near the city, never on it: GeoIP isn't exact
        expect(Math.abs(geo.location.lat - (city?.lat ?? 0))).toBeLessThanOrEqual(0.15);
        expect(Math.abs(geo.location.lon - (city?.lon ?? 0))).toBeLessThanOrEqual(0.2);
        expect(geo.timezone).toBe(city?.timezone ?? profile.timezone);
      }
    });

    it('picks by weight, from every continent', () => {
      const random = createSeededRandom('geo-weights');
      const picked = Array.from({ length: 6000 }, () => pickGeoProfile(random).geo);
      const share = (code: string) =>
        picked.filter(({ countryIsoCode }) => countryIsoCode === code).length / picked.length;

      expect(share('US')).toBeGreaterThan(share('GB'));
      expect(share('GB')).toBeGreaterThan(share('NG'));
      expect(share('NG')).toBeGreaterThan(0);
      expect(new Set(picked.map(({ continentCode }) => continentCode)).size).toBe(6);
      expect(new Set(picked.map(({ countryIsoCode }) => countryIsoCode)).size).toBeGreaterThan(55);
    });

    it('only picks the countries of an audience, by its weights', () => {
      const random = createSeededRandom('geo-audience');
      const picked = Array.from(
        { length: 1000 },
        () => pickGeoProfile(random, { audience: { DE: 3, BR: 1 } }).geo.countryIsoCode
      );
      const germany = picked.filter((country) => country === 'DE').length;

      expect(new Set(picked)).toEqual(new Set(['DE', 'BR']));
      expect(germany).toBeGreaterThan(650);
      expect(germany).toBeLessThan(850);
    });

    it('follows the sun: Asia is online while the Americas sleep, and the other way round', () => {
      const continentShare = (time: number, continent: string) => {
        const random = createSeededRandom(`sun:${time}`);
        const picked = Array.from({ length: 3000 }, () => pickGeoProfile(random, { time }).geo);
        return picked.filter(({ continentCode }) => continentCode === continent).length / 3000;
      };
      // 13:00 UTC is evening in Asia and midday in Europe; 02:00 UTC is evening in the Americas
      const asiaEvening = Date.UTC(2026, 9, 16, 13);
      const americasEvening = Date.UTC(2026, 9, 17, 2);

      expect(continentShare(asiaEvening, 'AS')).toBeGreaterThan(
        continentShare(americasEvening, 'AS') * 1.4
      );
      expect(continentShare(americasEvening, 'NA')).toBeGreaterThan(
        continentShare(asiaEvening, 'NA') * 1.4
      );
    });
  });

  describe('diurnalShare', () => {
    it('peaks at the peak hour of the time zone and falls to the trough twelve hours later', () => {
      // 20:00 in Tokyo is 11:00 UTC
      const evening = Date.UTC(2026, 9, 16, 11);

      expect(diurnalShare('Asia/Tokyo', evening)).toBeCloseTo(1, 2);
      expect(diurnalShare('Asia/Tokyo', evening + 12 * HOUR_MS)).toBeCloseTo(0.2, 2);
      expect(diurnalShare('Asia/Tokyo', evening, { peakHour: 13 })).toBeLessThan(0.7);
    });

    it('reads the local hour with daylight saving', () => {
      // New York is 4 hours behind UTC in October, 5 in January
      expect(localHourAt('America/New_York', Date.UTC(2026, 9, 16, 12))).toBe(8);
      expect(localHourAt('America/New_York', Date.UTC(2026, 0, 16, 12))).toBe(7);
    });
  });

  describe('geoBrowserMultipliers', () => {
    const shareOf = (country: string, ids: BrowserProfileId[]) => {
      const multipliers = geoBrowserMultipliers(GEO_PROFILES[country]);
      const weights = (Object.keys(multipliers) as BrowserProfileId[]).map(
        (id) => BROWSER_PROFILES[id].weight * multipliers[id]
      );
      const total = weights.reduce((sum, weight) => sum + weight, 0);
      return (
        (Object.keys(multipliers) as BrowserProfileId[])
          .filter((id) => ids.includes(id))
          .reduce((sum, id) => sum + BROWSER_PROFILES[id].weight * multipliers[id], 0) / total
      );
    };

    it('gives the country its share of phones and iPhones', () => {
      expect(shareOf('IN', ['safariIos', 'chromeAndroid'])).toBeCloseTo(
        GEO_PROFILES.IN.market.mobile,
        5
      );
      expect(shareOf('DE', ['safariIos', 'chromeAndroid'])).toBeLessThan(
        shareOf('IN', ['safariIos', 'chromeAndroid'])
      );
      expect(shareOf('US', ['safariIos'])).toBeGreaterThan(shareOf('IN', ['safariIos']) * 5);
      expect(shareOf('NG', ['chromeAndroid'])).toBeGreaterThan(0.7);
    });

    it('gives Macs to the US more than to India', () => {
      expect(shareOf('US', ['chromeMacos'])).toBeGreaterThan(shareOf('IN', ['chromeMacos']) * 3);
    });

    it('keeps the lean of an app that sets its own weights', () => {
      const docs = geoBrowserWeights(GEO_PROFILES.US, { chromeMacos: 45, safariIos: 6 });
      const stock = geoBrowserWeights(GEO_PROFILES.US);

      expect(docs.chromeMacos / docs.safariIos).toBeGreaterThan(
        stock.chromeMacos / stock.safariIos
      );
    });
  });

  describe('withBrowserLanguage', () => {
    it('sets the language without changing the profile it is given', () => {
      const profile = BROWSER_PROFILES.chromeMacos;
      const german = withBrowserLanguage(profile, 'de-CH');

      expect(german.resourceAttributes['browser.language']).toBe('de-CH');
      expect(german.resourceAttributes['browser.name']).toBe('Chrome');
      expect(profile.resourceAttributes['browser.language']).toBe('en-US');
    });
  });

  describe('regionalSlowdownAt', () => {
    const { everyHours, minutes } = REGIONAL_SLOWDOWN;
    const day = Date.UTC(2026, 9, 16);
    const windows = (audience?: Record<string, number>) => {
      const found = new Map<number, ReturnType<typeof regionalSlowdownAt>>();
      for (let time = day; time < day + 24 * HOUR_MS; time += 60_000) {
        const slowdown = regionalSlowdownAt('seed', 'app', audience, time);
        if (slowdown) {
          found.set(slowdown.start, slowdown);
        }
      }
      return [...found.values()];
    };

    it('slows one country down for 20 to 45 minutes in every period', () => {
      const found = windows();

      expect(found).toHaveLength(24 / everyHours);
      found.forEach((slowdown) => {
        const minutesLong = ((slowdown?.end ?? 0) - (slowdown?.start ?? 0)) / 60_000;
        expect(minutesLong).toBeGreaterThanOrEqual(minutes[0]);
        expect(minutesLong).toBeLessThanOrEqual(minutes[1]);
        expect(GEO_PROFILES).toHaveProperty(slowdown?.countryIsoCode ?? '');
      });
    });

    it('is the same in every run, and picks from the audience of the app', () => {
      expect(windows({ BR: 1, DE: 1 })).toEqual(windows({ BR: 1, DE: 1 }));
      windows({ BR: 1, DE: 1 }).forEach((slowdown) =>
        expect(['BR', 'DE']).toContain(slowdown?.countryIsoCode)
      );
    });

    it('hits one of the 15 biggest countries of the app, where it shows', () => {
      const audience = Object.fromEntries(
        Object.keys(GEO_PROFILES).map((code, index) => [code, 1 + index])
      );
      const biggest = new Set(
        Object.keys(audience)
          .sort((a, b) => audience[b] - audience[a])
          .slice(0, 15)
      );

      windows(audience).forEach((slowdown) => expect(biggest).toContain(slowdown?.countryIsoCode));
    });

    it('is not always the same country, nor the same hour', () => {
      const found = windows();

      expect(new Set(found.map((slowdown) => slowdown?.countryIsoCode)).size).toBeGreaterThan(2);
      expect(
        new Set(found.map((slowdown) => (slowdown?.start ?? 0) % (everyHours * HOUR_MS))).size
      ).toBeGreaterThan(2);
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

    it('slows the network further in a regional slowdown, but not the devices', () => {
      const slow = withGeoPerformance(health, { networkFactor: 2, deviceFactor: 3 }, 2.5);

      expect(slow.lcp.median).toBe(health.lcp.median * 5);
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
