/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { pickWeighted } from '../edot_shared/random';
import type { HealthProfile } from './health_profiles';

/**
 * Where a visitor is, as the GeoIP ingest processor writes it from the client address: EDOT Browser
 * can't know it, so it is added to every record of the session on ingest.
 */
export interface EdotBrowserGeo {
  countryIsoCode: string;
  countryName: string;
  continentName: string;
  regionName: string;
  cityName: string;
}

export interface GeoCity {
  cityName: string;
  regionName: string;
  /** Share of the country's visitors, relative to its other cities. */
  weight: number;
}

export interface GeoProfile {
  countryIsoCode: string;
  countryName: string;
  continentName: string;
  /** Share of the visitors of an app that doesn't skew its audience, relative to other countries. */
  weight: number;
  /**
   * How much slower (above 1) or faster (below 1) the country's connections and servers are than
   * the app's usual: multiplies TTFB, FCP, LCP and the duration of resources and requests.
   */
  networkFactor: number;
  /** How much slower (above 1) or faster (below 1) the country's devices are: multiplies INP. */
  deviceFactor: number;
  cities: readonly [GeoCity, ...GeoCity[]];
}

export type GeoProfileId =
  | 'US'
  | 'GB'
  | 'DE'
  | 'FR'
  | 'NL'
  | 'ES'
  | 'SE'
  | 'CA'
  | 'AU'
  | 'JP'
  | 'KR'
  | 'SG'
  | 'IN'
  | 'ID'
  | 'BR'
  | 'MX'
  | 'ZA'
  | 'NG';

// The factors follow the usual ranking of real user data (CrUX country reports): fast networks and
// recent phones in East Asia and Western Europe, slow ones in South Asia, Southeast Asia, Latin
// America and Africa. A US-weighted audience comes out close to the apps' own health profile.
export const GEO_PROFILES: Readonly<Record<GeoProfileId, GeoProfile>> = {
  US: {
    countryIsoCode: 'US',
    countryName: 'United States',
    continentName: 'North America',
    weight: 28,
    networkFactor: 0.95,
    deviceFactor: 0.95,
    cities: [
      { cityName: 'New York', regionName: 'New York', weight: 4 },
      { cityName: 'San Francisco', regionName: 'California', weight: 3 },
      { cityName: 'Austin', regionName: 'Texas', weight: 2 },
      { cityName: 'Chicago', regionName: 'Illinois', weight: 2 },
      { cityName: 'Seattle', regionName: 'Washington', weight: 2 },
    ],
  },
  GB: {
    countryIsoCode: 'GB',
    countryName: 'United Kingdom',
    continentName: 'Europe',
    weight: 9,
    networkFactor: 0.95,
    deviceFactor: 0.95,
    cities: [
      { cityName: 'London', regionName: 'England', weight: 5 },
      { cityName: 'Manchester', regionName: 'England', weight: 2 },
      { cityName: 'Edinburgh', regionName: 'Scotland', weight: 1 },
    ],
  },
  DE: {
    countryIsoCode: 'DE',
    countryName: 'Germany',
    continentName: 'Europe',
    weight: 8,
    networkFactor: 0.85,
    deviceFactor: 0.85,
    cities: [
      { cityName: 'Berlin', regionName: 'Berlin', weight: 3 },
      { cityName: 'Munich', regionName: 'Bavaria', weight: 2 },
      { cityName: 'Frankfurt', regionName: 'Hesse', weight: 2 },
    ],
  },
  FR: {
    countryIsoCode: 'FR',
    countryName: 'France',
    continentName: 'Europe',
    weight: 6,
    networkFactor: 0.95,
    deviceFactor: 0.95,
    cities: [
      { cityName: 'Paris', regionName: 'Île-de-France', weight: 4 },
      { cityName: 'Lyon', regionName: 'Auvergne-Rhône-Alpes', weight: 1 },
    ],
  },
  NL: {
    countryIsoCode: 'NL',
    countryName: 'Netherlands',
    continentName: 'Europe',
    weight: 3,
    networkFactor: 0.75,
    deviceFactor: 0.8,
    cities: [{ cityName: 'Amsterdam', regionName: 'North Holland', weight: 1 }],
  },
  ES: {
    countryIsoCode: 'ES',
    countryName: 'Spain',
    continentName: 'Europe',
    weight: 3,
    networkFactor: 1,
    deviceFactor: 1,
    cities: [
      { cityName: 'Madrid', regionName: 'Community of Madrid', weight: 3 },
      { cityName: 'Barcelona', regionName: 'Catalonia', weight: 2 },
    ],
  },
  SE: {
    countryIsoCode: 'SE',
    countryName: 'Sweden',
    continentName: 'Europe',
    weight: 2,
    networkFactor: 0.7,
    deviceFactor: 0.8,
    cities: [{ cityName: 'Stockholm', regionName: 'Stockholm County', weight: 1 }],
  },
  CA: {
    countryIsoCode: 'CA',
    countryName: 'Canada',
    continentName: 'North America',
    weight: 4,
    networkFactor: 1,
    deviceFactor: 0.95,
    cities: [
      { cityName: 'Toronto', regionName: 'Ontario', weight: 3 },
      { cityName: 'Vancouver', regionName: 'British Columbia', weight: 1 },
    ],
  },
  AU: {
    countryIsoCode: 'AU',
    countryName: 'Australia',
    continentName: 'Oceania',
    weight: 3,
    networkFactor: 1.15,
    deviceFactor: 0.95,
    cities: [
      { cityName: 'Sydney', regionName: 'New South Wales', weight: 3 },
      { cityName: 'Melbourne', regionName: 'Victoria', weight: 2 },
    ],
  },
  JP: {
    countryIsoCode: 'JP',
    countryName: 'Japan',
    continentName: 'Asia',
    weight: 6,
    networkFactor: 0.7,
    deviceFactor: 0.75,
    cities: [
      { cityName: 'Tokyo', regionName: 'Tokyo', weight: 4 },
      { cityName: 'Osaka', regionName: 'Osaka', weight: 2 },
    ],
  },
  KR: {
    countryIsoCode: 'KR',
    countryName: 'South Korea',
    continentName: 'Asia',
    weight: 3,
    networkFactor: 0.65,
    deviceFactor: 0.7,
    cities: [{ cityName: 'Seoul', regionName: 'Seoul', weight: 1 }],
  },
  SG: {
    countryIsoCode: 'SG',
    countryName: 'Singapore',
    continentName: 'Asia',
    weight: 2,
    networkFactor: 0.7,
    deviceFactor: 0.75,
    cities: [{ cityName: 'Singapore', regionName: 'Central Singapore', weight: 1 }],
  },
  IN: {
    countryIsoCode: 'IN',
    countryName: 'India',
    continentName: 'Asia',
    weight: 9,
    networkFactor: 1.8,
    deviceFactor: 1.7,
    cities: [
      { cityName: 'Bengaluru', regionName: 'Karnataka', weight: 3 },
      { cityName: 'Mumbai', regionName: 'Maharashtra', weight: 3 },
      { cityName: 'New Delhi', regionName: 'Delhi', weight: 2 },
      { cityName: 'Hyderabad', regionName: 'Telangana', weight: 2 },
    ],
  },
  ID: {
    countryIsoCode: 'ID',
    countryName: 'Indonesia',
    continentName: 'Asia',
    weight: 3,
    networkFactor: 2.1,
    deviceFactor: 1.9,
    cities: [
      { cityName: 'Jakarta', regionName: 'Jakarta', weight: 3 },
      { cityName: 'Surabaya', regionName: 'East Java', weight: 1 },
    ],
  },
  BR: {
    countryIsoCode: 'BR',
    countryName: 'Brazil',
    continentName: 'South America',
    weight: 6,
    networkFactor: 1.5,
    deviceFactor: 1.4,
    cities: [
      { cityName: 'São Paulo', regionName: 'São Paulo', weight: 4 },
      { cityName: 'Rio de Janeiro', regionName: 'Rio de Janeiro', weight: 2 },
    ],
  },
  MX: {
    countryIsoCode: 'MX',
    countryName: 'Mexico',
    continentName: 'North America',
    weight: 3,
    networkFactor: 1.4,
    deviceFactor: 1.35,
    cities: [{ cityName: 'Mexico City', regionName: 'Mexico City', weight: 1 }],
  },
  ZA: {
    countryIsoCode: 'ZA',
    countryName: 'South Africa',
    continentName: 'Africa',
    weight: 2,
    networkFactor: 1.7,
    deviceFactor: 1.5,
    cities: [
      { cityName: 'Johannesburg', regionName: 'Gauteng', weight: 2 },
      { cityName: 'Cape Town', regionName: 'Western Cape', weight: 1 },
    ],
  },
  NG: {
    countryIsoCode: 'NG',
    countryName: 'Nigeria',
    continentName: 'Africa',
    weight: 2,
    networkFactor: 2.4,
    deviceFactor: 2.1,
    cities: [{ cityName: 'Lagos', regionName: 'Lagos', weight: 1 }],
  },
};

/**
 * Picks the country of a visitor by weight, and one of its cities. `audience` lets an app set its
 * own countries and their weights: the ones it leaves out never show up.
 */
export const pickGeoProfile = (
  random: () => number = Math.random,
  audience?: Partial<Record<GeoProfileId, number>>
): { profile: GeoProfile; geo: EdotBrowserGeo } => {
  const profiles = Object.values(GEO_PROFILES);
  const profile = pickWeighted(random, profiles, ({ countryIsoCode, weight }) =>
    audience ? (audience[countryIsoCode as GeoProfileId] ?? 0) : weight
  );
  const { cityName, regionName } = pickWeighted(random, profile.cities, ({ weight }) => weight);
  return {
    profile,
    geo: {
      countryIsoCode: profile.countryIsoCode,
      countryName: profile.countryName,
      continentName: profile.continentName,
      regionName,
      cityName,
    },
  };
};

const scaled = <T extends { median: number }>(distribution: T, factor: number): T => ({
  ...distribution,
  median: distribution.median * factor,
});

/**
 * The health of an app for visitors of a country: the same app, slower or faster to load and to
 * react, by the country's connections, servers and devices. Failure and error rates don't change.
 */
export const withGeoPerformance = (
  health: HealthProfile,
  { networkFactor, deviceFactor }: Pick<GeoProfile, 'networkFactor' | 'deviceFactor'>
): HealthProfile => ({
  ...health,
  ttfb: scaled(health.ttfb, networkFactor),
  fcp: scaled(health.fcp, networkFactor),
  lcp: scaled(health.lcp, networkFactor),
  inp: scaled(health.inp, deviceFactor),
  resourceDuration: scaled(health.resourceDuration, networkFactor),
  httpLatency: scaled(health.httpLatency, networkFactor),
});
