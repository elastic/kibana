/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BROWSER_PROFILES, type BrowserProfile, type BrowserProfileId } from './browser_profiles';
import { createSeededRandom } from '../utils/seeded_random';
import { pickWeighted } from '../edot_shared/random';
import type { HealthProfile } from './health_profiles';

/**
 * Where a visitor is, as the GeoIP ingest processor writes it from the client address: EDOT Browser
 * can't know it, so it is added to every record of the session on ingest.
 */
export interface EdotBrowserGeo {
  countryIsoCode: string;
  countryName: string;
  continentCode: string;
  continentName: string;
  regionName: string;
  /** ISO 3166-2, like `US-NY`. */
  regionIsoCode: string;
  cityName: string;
  /** IANA time zone of the city. */
  timezone: string;
  /** Where the address resolves to: near the city, as GeoIP is never exact. */
  location: { lat: number; lon: number };
}

export interface GeoCity {
  cityName: string;
  regionName: string;
  regionIsoCode: string;
  lat: number;
  lon: number;
  /** Share of the country's visitors, relative to its other cities. */
  weight: number;
  /** Only for a city that isn't in the country's main time zone. */
  timezone?: string;
}

/** How a market splits its visitors over devices, which shapes the browser mix. */
export interface DeviceMarket {
  /** Share of visitors on a phone. */
  mobile: number;
  /** Share of the phones that are iPhones; the others run Android. */
  ios: number;
  /** Share of the desktops that are Macs; the others run Windows or Linux. */
  mac: number;
}

export interface GeoLanguage {
  /** What `navigator.language` returns, like `pt-BR`. */
  tag: string;
  /** Share of the country's visitors, relative to its other languages. */
  weight: number;
}

export interface GeoProfile {
  countryIsoCode: string;
  countryName: string;
  continentCode: string;
  continentName: string;
  /** Share of the visitors of an app that doesn't set its audience, relative to other countries. */
  weight: number;
  /**
   * How much slower (above 1) or faster (below 1) the country's connections and servers are than
   * the app's usual: multiplies TTFB, FCP, LCP and the duration of resources and requests.
   */
  networkFactor: number;
  /** How much slower (above 1) or faster (below 1) the country's devices are: multiplies INP. */
  deviceFactor: number;
  /** IANA time zone most of the visitors live in, which sets when they are online. */
  timezone: string;
  market: DeviceMarket;
  languages: readonly GeoLanguage[];
  cities: readonly [GeoCity, ...GeoCity[]];
}

const CONTINENTS = {
  AF: 'Africa',
  AS: 'Asia',
  EU: 'Europe',
  NA: 'North America',
  OC: 'Oceania',
  SA: 'South America',
} as const;
type ContinentCode = keyof typeof CONTINENTS;

// What people on each market use, from the usual public figures (StatCounter, GSMA): phones lead
// everywhere but in a few rich markets, iPhones lead in North America, Japan and Oceania and almost
// none in South Asia and Africa, and Macs are a fifth or less of the desktops outside the US.
const MARKETS = {
  us: { mobile: 0.5, ios: 0.55, mac: 0.28 },
  oceania: { mobile: 0.5, ios: 0.55, mac: 0.3 },
  westernEurope: { mobile: 0.5, ios: 0.45, mac: 0.2 },
  northernEurope: { mobile: 0.52, ios: 0.5, mac: 0.22 },
  southernEurope: { mobile: 0.55, ios: 0.38, mac: 0.1 },
  easternEurope: { mobile: 0.58, ios: 0.28, mac: 0.07 },
  gulf: { mobile: 0.65, ios: 0.5, mac: 0.1 },
  mena: { mobile: 0.68, ios: 0.3, mac: 0.06 },
  centralAsia: { mobile: 0.7, ios: 0.15, mac: 0.04 },
  southAsia: { mobile: 0.78, ios: 0.05, mac: 0.04 },
  southeastAsia: { mobile: 0.75, ios: 0.2, mac: 0.06 },
  japan: { mobile: 0.6, ios: 0.65, mac: 0.22 },
  korea: { mobile: 0.6, ios: 0.25, mac: 0.12 },
  china: { mobile: 0.6, ios: 0.22, mac: 0.05 },
  richAsia: { mobile: 0.58, ios: 0.45, mac: 0.15 },
  latinAmerica: { mobile: 0.68, ios: 0.15, mac: 0.06 },
  africa: { mobile: 0.82, ios: 0.06, mac: 0.03 },
} as const satisfies Record<string, DeviceMarket>;

type City = readonly [
  cityName: string,
  regionName: string,
  regionIsoCode: string,
  lat: number,
  lon: number,
  weight: number,
  timezone?: string,
];
type Language = readonly [tag: string, weight: number];

interface CountryDefinition {
  code: string;
  name: string;
  continent: ContinentCode;
  weight: number;
  /** Network and device factors of {@link GeoProfile}. */
  speed: readonly [network: number, device: number];
  timezone: string;
  market: DeviceMarket;
  languages: readonly Language[];
  cities: readonly [City, ...City[]];
}

// The factors follow the usual ranking of real user data (CrUX country reports): fast networks and
// recent phones in East Asia, Northern Europe and the Gulf, slow ones in South Asia, Southeast
// Asia, Central Asia, Latin America and above all Africa. A US-weighted audience comes out close
// to the apps' own health profile.
const COUNTRIES: readonly CountryDefinition[] = [
  // North America
  {
    code: 'US',
    name: 'United States',
    continent: 'NA',
    weight: 24,
    speed: [0.95, 0.95],
    timezone: 'America/New_York',
    market: MARKETS.us,
    languages: [['en-US', 1]],
    cities: [
      ['New York', 'New York', 'US-NY', 40.71, -74.01, 4],
      ['San Francisco', 'California', 'US-CA', 37.77, -122.42, 3, 'America/Los_Angeles'],
      ['Ashburn', 'Virginia', 'US-VA', 39.04, -77.49, 3],
      ['Austin', 'Texas', 'US-TX', 30.27, -97.74, 2, 'America/Chicago'],
      ['Chicago', 'Illinois', 'US-IL', 41.88, -87.63, 2, 'America/Chicago'],
      ['Seattle', 'Washington', 'US-WA', 47.61, -122.33, 2, 'America/Los_Angeles'],
      ['Miami', 'Florida', 'US-FL', 25.76, -80.19, 1],
    ],
  },
  {
    code: 'CA',
    name: 'Canada',
    continent: 'NA',
    weight: 2.5,
    speed: [1, 0.95],
    timezone: 'America/Toronto',
    market: MARKETS.us,
    languages: [
      ['en-CA', 0.7],
      ['fr-CA', 0.3],
    ],
    cities: [
      ['Toronto', 'Ontario', 'CA-ON', 43.65, -79.38, 4],
      ['Montreal', 'Quebec', 'CA-QC', 45.5, -73.57, 2],
      ['Vancouver', 'British Columbia', 'CA-BC', 49.28, -123.12, 2, 'America/Vancouver'],
    ],
  },
  {
    code: 'MX',
    name: 'Mexico',
    continent: 'NA',
    weight: 2.5,
    speed: [1.4, 1.35],
    timezone: 'America/Mexico_City',
    market: MARKETS.latinAmerica,
    languages: [['es-MX', 1]],
    cities: [
      ['Mexico City', 'Mexico City', 'MX-CMX', 19.43, -99.13, 5],
      ['Guadalajara', 'Jalisco', 'MX-JAL', 20.66, -103.35, 2],
      ['Monterrey', 'Nuevo León', 'MX-NLE', 25.69, -100.32, 2],
    ],
  },
  {
    code: 'GT',
    name: 'Guatemala',
    continent: 'NA',
    weight: 0.2,
    speed: [1.7, 1.6],
    timezone: 'America/Guatemala',
    market: MARKETS.latinAmerica,
    languages: [['es-GT', 1]],
    cities: [['Guatemala City', 'Guatemala', 'GT-GU', 14.63, -90.51, 1]],
  },
  {
    code: 'CR',
    name: 'Costa Rica',
    continent: 'NA',
    weight: 0.2,
    speed: [1.3, 1.3],
    timezone: 'America/Costa_Rica',
    market: MARKETS.latinAmerica,
    languages: [['es-CR', 1]],
    cities: [['San José', 'San José', 'CR-SJ', 9.93, -84.08, 1]],
  },
  {
    code: 'PA',
    name: 'Panama',
    continent: 'NA',
    weight: 0.2,
    speed: [1.4, 1.4],
    timezone: 'America/Panama',
    market: MARKETS.latinAmerica,
    languages: [['es-PA', 1]],
    cities: [['Panama City', 'Panamá', 'PA-8', 8.98, -79.52, 1]],
  },
  {
    code: 'DO',
    name: 'Dominican Republic',
    continent: 'NA',
    weight: 0.2,
    speed: [1.6, 1.5],
    timezone: 'America/Santo_Domingo',
    market: MARKETS.latinAmerica,
    languages: [['es-DO', 1]],
    cities: [['Santo Domingo', 'Distrito Nacional', 'DO-01', 18.49, -69.93, 1]],
  },
  // South America
  {
    code: 'BR',
    name: 'Brazil',
    continent: 'SA',
    weight: 5,
    speed: [1.5, 1.4],
    timezone: 'America/Sao_Paulo',
    market: MARKETS.latinAmerica,
    languages: [['pt-BR', 1]],
    cities: [
      ['São Paulo', 'São Paulo', 'BR-SP', -23.55, -46.63, 5],
      ['Rio de Janeiro', 'Rio de Janeiro', 'BR-RJ', -22.91, -43.17, 3],
      ['Brasília', 'Federal District', 'BR-DF', -15.79, -47.88, 1],
      ['Fortaleza', 'Ceará', 'BR-CE', -3.73, -38.52, 1],
    ],
  },
  {
    code: 'AR',
    name: 'Argentina',
    continent: 'SA',
    weight: 1.3,
    speed: [1.4, 1.35],
    timezone: 'America/Argentina/Buenos_Aires',
    market: MARKETS.latinAmerica,
    languages: [['es-AR', 1]],
    cities: [
      ['Buenos Aires', 'Buenos Aires F.D.', 'AR-C', -34.6, -58.38, 5],
      ['Córdoba', 'Córdoba', 'AR-X', -31.42, -64.18, 1, 'America/Argentina/Cordoba'],
    ],
  },
  {
    code: 'CL',
    name: 'Chile',
    continent: 'SA',
    weight: 0.7,
    speed: [1.15, 1.2],
    timezone: 'America/Santiago',
    market: MARKETS.latinAmerica,
    languages: [['es-CL', 1]],
    cities: [['Santiago', 'Santiago Metropolitan', 'CL-RM', -33.45, -70.67, 1]],
  },
  {
    code: 'CO',
    name: 'Colombia',
    continent: 'SA',
    weight: 1.2,
    speed: [1.45, 1.4],
    timezone: 'America/Bogota',
    market: MARKETS.latinAmerica,
    languages: [['es-CO', 1]],
    cities: [
      ['Bogotá', 'Bogotá D.C.', 'CO-DC', 4.71, -74.07, 4],
      ['Medellín', 'Antioquia', 'CO-ANT', 6.24, -75.58, 2],
    ],
  },
  {
    code: 'PE',
    name: 'Peru',
    continent: 'SA',
    weight: 0.6,
    speed: [1.6, 1.5],
    timezone: 'America/Lima',
    market: MARKETS.latinAmerica,
    languages: [['es-PE', 1]],
    cities: [['Lima', 'Lima', 'PE-LMA', -12.05, -77.04, 1]],
  },
  {
    code: 'EC',
    name: 'Ecuador',
    continent: 'SA',
    weight: 0.3,
    speed: [1.6, 1.5],
    timezone: 'America/Guayaquil',
    market: MARKETS.latinAmerica,
    languages: [['es-EC', 1]],
    cities: [['Quito', 'Pichincha', 'EC-P', -0.18, -78.47, 1]],
  },
  {
    code: 'UY',
    name: 'Uruguay',
    continent: 'SA',
    weight: 0.2,
    speed: [1.2, 1.25],
    timezone: 'America/Montevideo',
    market: MARKETS.latinAmerica,
    languages: [['es-UY', 1]],
    cities: [['Montevideo', 'Montevideo', 'UY-MO', -34.9, -56.16, 1]],
  },
  // Western and Southern Europe
  {
    code: 'GB',
    name: 'United Kingdom',
    continent: 'EU',
    weight: 4.5,
    speed: [0.95, 0.95],
    timezone: 'Europe/London',
    market: MARKETS.westernEurope,
    languages: [['en-GB', 1]],
    cities: [
      ['London', 'England', 'GB-ENG', 51.51, -0.13, 6],
      ['Manchester', 'England', 'GB-ENG', 53.48, -2.24, 2],
      ['Edinburgh', 'Scotland', 'GB-SCT', 55.95, -3.19, 1],
    ],
  },
  {
    code: 'IE',
    name: 'Ireland',
    continent: 'EU',
    weight: 0.7,
    speed: [0.9, 0.9],
    timezone: 'Europe/Dublin',
    market: MARKETS.westernEurope,
    languages: [['en-IE', 1]],
    cities: [['Dublin', 'Leinster', 'IE-L', 53.35, -6.26, 1]],
  },
  {
    code: 'FR',
    name: 'France',
    continent: 'EU',
    weight: 3,
    speed: [0.95, 0.95],
    timezone: 'Europe/Paris',
    market: MARKETS.westernEurope,
    languages: [['fr-FR', 1]],
    cities: [
      ['Paris', 'Île-de-France', 'FR-IDF', 48.86, 2.35, 5],
      ['Lyon', 'Auvergne-Rhône-Alpes', 'FR-ARA', 45.76, 4.84, 1],
      ['Marseille', "Provence-Alpes-Côte d'Azur", 'FR-PAC', 43.3, 5.37, 1],
    ],
  },
  {
    code: 'DE',
    name: 'Germany',
    continent: 'EU',
    weight: 4,
    speed: [0.85, 0.85],
    timezone: 'Europe/Berlin',
    market: MARKETS.westernEurope,
    languages: [['de-DE', 1]],
    cities: [
      ['Berlin', 'Berlin', 'DE-BE', 52.52, 13.4, 3],
      ['Munich', 'Bavaria', 'DE-BY', 48.14, 11.58, 2],
      ['Frankfurt', 'Hesse', 'DE-HE', 50.11, 8.68, 3],
      ['Hamburg', 'Hamburg', 'DE-HH', 53.55, 10, 1],
    ],
  },
  {
    code: 'NL',
    name: 'Netherlands',
    continent: 'EU',
    weight: 1.5,
    speed: [0.75, 0.8],
    timezone: 'Europe/Amsterdam',
    market: MARKETS.westernEurope,
    languages: [
      ['nl-NL', 0.85],
      ['en-GB', 0.15],
    ],
    cities: [['Amsterdam', 'North Holland', 'NL-NH', 52.37, 4.9, 1]],
  },
  {
    code: 'BE',
    name: 'Belgium',
    continent: 'EU',
    weight: 0.8,
    speed: [0.85, 0.85],
    timezone: 'Europe/Brussels',
    market: MARKETS.westernEurope,
    languages: [
      ['nl-BE', 0.55],
      ['fr-BE', 0.45],
    ],
    cities: [
      ['Brussels', 'Brussels', 'BE-BRU', 50.85, 4.35, 2],
      ['Antwerp', 'Flanders', 'BE-VLG', 51.22, 4.4, 1],
    ],
  },
  {
    code: 'CH',
    name: 'Switzerland',
    continent: 'EU',
    weight: 1,
    speed: [0.75, 0.75],
    timezone: 'Europe/Zurich',
    market: MARKETS.westernEurope,
    languages: [
      ['de-CH', 0.62],
      ['fr-CH', 0.23],
      ['it-CH', 0.08],
      ['en-US', 0.07],
    ],
    cities: [
      ['Zurich', 'Zurich', 'CH-ZH', 47.38, 8.54, 3],
      ['Geneva', 'Geneva', 'CH-GE', 46.2, 6.14, 1],
    ],
  },
  {
    code: 'AT',
    name: 'Austria',
    continent: 'EU',
    weight: 0.7,
    speed: [0.85, 0.85],
    timezone: 'Europe/Vienna',
    market: MARKETS.westernEurope,
    languages: [['de-AT', 1]],
    cities: [['Vienna', 'Vienna', 'AT-9', 48.21, 16.37, 1]],
  },
  {
    code: 'ES',
    name: 'Spain',
    continent: 'EU',
    weight: 2,
    speed: [1, 1],
    timezone: 'Europe/Madrid',
    market: MARKETS.southernEurope,
    languages: [
      ['es-ES', 0.85],
      ['ca-ES', 0.15],
    ],
    cities: [
      ['Madrid', 'Madrid', 'ES-MD', 40.42, -3.7, 3],
      ['Barcelona', 'Catalonia', 'ES-CT', 41.39, 2.17, 2],
    ],
  },
  {
    code: 'PT',
    name: 'Portugal',
    continent: 'EU',
    weight: 0.7,
    speed: [0.95, 0.95],
    timezone: 'Europe/Lisbon',
    market: MARKETS.southernEurope,
    languages: [['pt-PT', 1]],
    cities: [['Lisbon', 'Lisbon', 'PT-11', 38.72, -9.14, 1]],
  },
  {
    code: 'IT',
    name: 'Italy',
    continent: 'EU',
    weight: 2,
    speed: [1.05, 1.05],
    timezone: 'Europe/Rome',
    market: MARKETS.southernEurope,
    languages: [['it-IT', 1]],
    cities: [
      ['Milan', 'Lombardy', 'IT-25', 45.46, 9.19, 3],
      ['Rome', 'Lazio', 'IT-62', 41.9, 12.5, 3],
    ],
  },
  {
    code: 'GR',
    name: 'Greece',
    continent: 'EU',
    weight: 0.6,
    speed: [1.2, 1.15],
    timezone: 'Europe/Athens',
    market: MARKETS.southernEurope,
    languages: [['el-GR', 1]],
    cities: [['Athens', 'Attica', 'GR-I', 37.98, 23.73, 1]],
  },
  // Northern Europe
  {
    code: 'SE',
    name: 'Sweden',
    continent: 'EU',
    weight: 1,
    speed: [0.7, 0.8],
    timezone: 'Europe/Stockholm',
    market: MARKETS.northernEurope,
    languages: [['sv-SE', 1]],
    cities: [['Stockholm', 'Stockholm', 'SE-AB', 59.33, 18.07, 1]],
  },
  {
    code: 'NO',
    name: 'Norway',
    continent: 'EU',
    weight: 0.6,
    speed: [0.7, 0.75],
    timezone: 'Europe/Oslo',
    market: MARKETS.northernEurope,
    languages: [['nb-NO', 1]],
    cities: [['Oslo', 'Oslo', 'NO-03', 59.91, 10.75, 1]],
  },
  {
    code: 'DK',
    name: 'Denmark',
    continent: 'EU',
    weight: 0.6,
    speed: [0.7, 0.75],
    timezone: 'Europe/Copenhagen',
    market: MARKETS.northernEurope,
    languages: [['da-DK', 1]],
    cities: [['Copenhagen', 'Capital Region', 'DK-84', 55.68, 12.57, 1]],
  },
  {
    code: 'FI',
    name: 'Finland',
    continent: 'EU',
    weight: 0.5,
    speed: [0.7, 0.75],
    timezone: 'Europe/Helsinki',
    market: MARKETS.northernEurope,
    languages: [['fi-FI', 1]],
    cities: [['Helsinki', 'Uusimaa', 'FI-18', 60.17, 24.94, 1]],
  },
  // Central and Eastern Europe
  {
    code: 'PL',
    name: 'Poland',
    continent: 'EU',
    weight: 1.5,
    speed: [0.95, 1],
    timezone: 'Europe/Warsaw',
    market: MARKETS.easternEurope,
    languages: [['pl-PL', 1]],
    cities: [
      ['Warsaw', 'Masovia', 'PL-MZ', 52.23, 21.01, 3],
      ['Kraków', 'Lesser Poland', 'PL-MA', 50.06, 19.94, 1],
    ],
  },
  {
    code: 'CZ',
    name: 'Czechia',
    continent: 'EU',
    weight: 0.6,
    speed: [0.9, 0.95],
    timezone: 'Europe/Prague',
    market: MARKETS.easternEurope,
    languages: [['cs-CZ', 1]],
    cities: [['Prague', 'Prague', 'CZ-10', 50.08, 14.44, 1]],
  },
  {
    code: 'RO',
    name: 'Romania',
    continent: 'EU',
    weight: 0.7,
    speed: [0.9, 1.05],
    timezone: 'Europe/Bucharest',
    market: MARKETS.easternEurope,
    languages: [['ro-RO', 1]],
    cities: [['Bucharest', 'Bucharest', 'RO-B', 44.43, 26.1, 1]],
  },
  {
    code: 'HU',
    name: 'Hungary',
    continent: 'EU',
    weight: 0.5,
    speed: [1, 1],
    timezone: 'Europe/Budapest',
    market: MARKETS.easternEurope,
    languages: [['hu-HU', 1]],
    cities: [['Budapest', 'Budapest', 'HU-BU', 47.5, 19.04, 1]],
  },
  {
    code: 'BG',
    name: 'Bulgaria',
    continent: 'EU',
    weight: 0.3,
    speed: [1, 1.05],
    timezone: 'Europe/Sofia',
    market: MARKETS.easternEurope,
    languages: [['bg-BG', 1]],
    cities: [['Sofia', 'Sofia City', 'BG-22', 42.7, 23.32, 1]],
  },
  {
    code: 'HR',
    name: 'Croatia',
    continent: 'EU',
    weight: 0.2,
    speed: [1, 1],
    timezone: 'Europe/Zagreb',
    market: MARKETS.easternEurope,
    languages: [['hr-HR', 1]],
    cities: [['Zagreb', 'Zagreb', 'HR-21', 45.81, 15.98, 1]],
  },
  {
    code: 'UA',
    name: 'Ukraine',
    continent: 'EU',
    weight: 1,
    speed: [1.2, 1.2],
    timezone: 'Europe/Kyiv',
    market: MARKETS.easternEurope,
    languages: [
      ['uk-UA', 0.6],
      ['ru-RU', 0.3],
      ['en-US', 0.1],
    ],
    cities: [['Kyiv', 'Kyiv City', 'UA-30', 50.45, 30.52, 1]],
  },
  {
    code: 'RU',
    name: 'Russia',
    continent: 'EU',
    weight: 2.5,
    speed: [1.1, 1.15],
    timezone: 'Europe/Moscow',
    market: MARKETS.easternEurope,
    languages: [['ru-RU', 1]],
    cities: [
      ['Moscow', 'Moscow', 'RU-MOW', 55.76, 37.62, 5],
      ['Saint Petersburg', 'Saint Petersburg', 'RU-SPE', 59.93, 30.36, 2],
      ['Novosibirsk', 'Novosibirsk Oblast', 'RU-NVS', 55.03, 82.92, 1, 'Asia/Novosibirsk'],
    ],
  },
  // Middle East and Central Asia
  {
    code: 'TR',
    name: 'Türkiye',
    continent: 'AS',
    weight: 2,
    speed: [1.25, 1.25],
    timezone: 'Europe/Istanbul',
    market: MARKETS.mena,
    languages: [['tr-TR', 1]],
    cities: [
      ['Istanbul', 'Istanbul', 'TR-34', 41.01, 28.98, 4],
      ['Ankara', 'Ankara', 'TR-06', 39.93, 32.86, 1],
    ],
  },
  {
    code: 'IL',
    name: 'Israel',
    continent: 'AS',
    weight: 0.7,
    speed: [0.95, 0.9],
    timezone: 'Asia/Jerusalem',
    market: MARKETS.westernEurope,
    languages: [
      ['he-IL', 0.8],
      ['en-US', 0.2],
    ],
    cities: [['Tel Aviv', 'Tel Aviv', 'IL-TA', 32.09, 34.78, 1]],
  },
  {
    code: 'SA',
    name: 'Saudi Arabia',
    continent: 'AS',
    weight: 1.2,
    speed: [1.2, 1.1],
    timezone: 'Asia/Riyadh',
    market: MARKETS.gulf,
    languages: [['ar-SA', 1]],
    cities: [
      ['Riyadh', 'Riyadh', 'SA-01', 24.71, 46.68, 2],
      ['Jeddah', 'Mecca', 'SA-02', 21.49, 39.19, 1],
    ],
  },
  {
    code: 'AE',
    name: 'United Arab Emirates',
    continent: 'AS',
    weight: 1,
    speed: [0.95, 0.9],
    timezone: 'Asia/Dubai',
    market: MARKETS.gulf,
    languages: [
      ['ar-AE', 0.6],
      ['en-GB', 0.4],
    ],
    cities: [
      ['Dubai', 'Dubai', 'AE-DU', 25.2, 55.27, 3],
      ['Abu Dhabi', 'Abu Dhabi', 'AE-AZ', 24.45, 54.38, 1],
    ],
  },
  {
    code: 'KZ',
    name: 'Kazakhstan',
    continent: 'AS',
    weight: 0.5,
    speed: [1.4, 1.4],
    timezone: 'Asia/Almaty',
    market: MARKETS.centralAsia,
    languages: [
      ['ru-RU', 0.6],
      ['kk-KZ', 0.4],
    ],
    cities: [['Almaty', 'Almaty', 'KZ-ALA', 43.24, 76.95, 1]],
  },
  {
    code: 'UZ',
    name: 'Uzbekistan',
    continent: 'AS',
    weight: 0.3,
    speed: [1.8, 1.7],
    timezone: 'Asia/Tashkent',
    market: MARKETS.centralAsia,
    languages: [
      ['uz-UZ', 0.5],
      ['ru-RU', 0.5],
    ],
    cities: [['Tashkent', 'Tashkent', 'UZ-TK', 41.3, 69.24, 1]],
  },
  // South Asia
  {
    code: 'IN',
    name: 'India',
    continent: 'AS',
    weight: 9,
    speed: [1.8, 1.7],
    timezone: 'Asia/Kolkata',
    market: MARKETS.southAsia,
    languages: [
      ['en-IN', 0.5],
      ['hi-IN', 0.3],
      ['ta-IN', 0.1],
      ['te-IN', 0.1],
    ],
    cities: [
      ['Bengaluru', 'Karnataka', 'IN-KA', 12.97, 77.59, 3],
      ['Mumbai', 'Maharashtra', 'IN-MH', 19.08, 72.88, 3],
      ['New Delhi', 'Delhi', 'IN-DL', 28.61, 77.21, 3],
      ['Hyderabad', 'Telangana', 'IN-TG', 17.39, 78.49, 2],
      ['Chennai', 'Tamil Nadu', 'IN-TN', 13.08, 80.27, 2],
      ['Pune', 'Maharashtra', 'IN-MH', 18.52, 73.86, 1],
    ],
  },
  {
    code: 'PK',
    name: 'Pakistan',
    continent: 'AS',
    weight: 1.5,
    speed: [2.1, 1.9],
    timezone: 'Asia/Karachi',
    market: MARKETS.southAsia,
    languages: [
      ['ur-PK', 0.6],
      ['en-US', 0.4],
    ],
    cities: [
      ['Karachi', 'Sindh', 'PK-SD', 24.86, 67.01, 3],
      ['Lahore', 'Punjab', 'PK-PB', 31.55, 74.34, 3],
    ],
  },
  {
    code: 'BD',
    name: 'Bangladesh',
    continent: 'AS',
    weight: 1.2,
    speed: [2, 1.9],
    timezone: 'Asia/Dhaka',
    market: MARKETS.southAsia,
    languages: [
      ['bn-BD', 0.75],
      ['en-US', 0.25],
    ],
    cities: [['Dhaka', 'Dhaka', 'BD-C', 23.81, 90.41, 1]],
  },
  {
    code: 'LK',
    name: 'Sri Lanka',
    continent: 'AS',
    weight: 0.3,
    speed: [1.8, 1.7],
    timezone: 'Asia/Colombo',
    market: MARKETS.southAsia,
    languages: [
      ['si-LK', 0.55],
      ['ta-LK', 0.2],
      ['en-US', 0.25],
    ],
    cities: [['Colombo', 'Western Province', 'LK-1', 6.93, 79.86, 1]],
  },
  {
    code: 'NP',
    name: 'Nepal',
    continent: 'AS',
    weight: 0.2,
    speed: [2, 1.9],
    timezone: 'Asia/Kathmandu',
    market: MARKETS.southAsia,
    languages: [
      ['ne-NP', 0.75],
      ['en-US', 0.25],
    ],
    cities: [['Kathmandu', 'Bagmati', 'NP-P3', 27.72, 85.32, 1]],
  },
  // Southeast Asia
  {
    code: 'ID',
    name: 'Indonesia',
    continent: 'AS',
    weight: 3,
    speed: [2.1, 1.9],
    timezone: 'Asia/Jakarta',
    market: MARKETS.southeastAsia,
    languages: [['id-ID', 1]],
    cities: [
      ['Jakarta', 'Jakarta', 'ID-JK', -6.21, 106.85, 5],
      ['Surabaya', 'East Java', 'ID-JI', -7.25, 112.75, 2],
      ['Bandung', 'West Java', 'ID-JB', -6.92, 107.61, 2],
      ['Makassar', 'South Sulawesi', 'ID-SN', -5.15, 119.43, 1, 'Asia/Makassar'],
    ],
  },
  {
    code: 'VN',
    name: 'Vietnam',
    continent: 'AS',
    weight: 1.5,
    speed: [1.5, 1.5],
    timezone: 'Asia/Ho_Chi_Minh',
    market: MARKETS.southeastAsia,
    languages: [['vi-VN', 1]],
    cities: [
      ['Ho Chi Minh City', 'Ho Chi Minh', 'VN-SG', 10.82, 106.63, 3],
      ['Hanoi', 'Hanoi', 'VN-HN', 21.03, 105.85, 3],
    ],
  },
  {
    code: 'TH',
    name: 'Thailand',
    continent: 'AS',
    weight: 1.5,
    speed: [1.2, 1.3],
    timezone: 'Asia/Bangkok',
    market: MARKETS.southeastAsia,
    languages: [['th-TH', 1]],
    cities: [['Bangkok', 'Bangkok', 'TH-10', 13.76, 100.5, 1]],
  },
  {
    code: 'PH',
    name: 'Philippines',
    continent: 'AS',
    weight: 1.5,
    speed: [1.9, 1.8],
    timezone: 'Asia/Manila',
    market: MARKETS.southeastAsia,
    languages: [
      ['en-PH', 0.7],
      ['fil-PH', 0.3],
    ],
    cities: [
      ['Manila', 'Metro Manila', 'PH-00', 14.6, 120.98, 4],
      ['Cebu City', 'Central Visayas', 'PH-07', 10.32, 123.89, 1],
    ],
  },
  {
    code: 'MY',
    name: 'Malaysia',
    continent: 'AS',
    weight: 1,
    speed: [1.1, 1.2],
    timezone: 'Asia/Kuala_Lumpur',
    market: MARKETS.southeastAsia,
    languages: [
      ['ms-MY', 0.5],
      ['en-MY', 0.3],
      ['zh-CN', 0.2],
    ],
    cities: [['Kuala Lumpur', 'Kuala Lumpur', 'MY-14', 3.14, 101.69, 1]],
  },
  {
    code: 'SG',
    name: 'Singapore',
    continent: 'AS',
    weight: 1,
    speed: [0.7, 0.75],
    timezone: 'Asia/Singapore',
    market: MARKETS.richAsia,
    languages: [
      ['en-SG', 0.8],
      ['zh-SG', 0.2],
    ],
    cities: [['Singapore', 'Central Singapore', 'SG-01', 1.35, 103.82, 1]],
  },
  // East Asia
  {
    code: 'JP',
    name: 'Japan',
    continent: 'AS',
    weight: 4,
    speed: [0.7, 0.75],
    timezone: 'Asia/Tokyo',
    market: MARKETS.japan,
    languages: [['ja-JP', 1]],
    cities: [
      ['Tokyo', 'Tokyo', 'JP-13', 35.68, 139.69, 5],
      ['Osaka', 'Osaka', 'JP-27', 34.69, 135.5, 2],
      ['Fukuoka', 'Fukuoka', 'JP-40', 33.59, 130.4, 1],
    ],
  },
  {
    code: 'KR',
    name: 'South Korea',
    continent: 'AS',
    weight: 2,
    speed: [0.65, 0.7],
    timezone: 'Asia/Seoul',
    market: MARKETS.korea,
    languages: [['ko-KR', 1]],
    cities: [
      ['Seoul', 'Seoul', 'KR-11', 37.57, 126.98, 4],
      ['Busan', 'Busan', 'KR-26', 35.18, 129.08, 1],
    ],
  },
  {
    code: 'CN',
    name: 'China',
    continent: 'AS',
    weight: 1.5,
    speed: [1.3, 1],
    timezone: 'Asia/Shanghai',
    market: MARKETS.china,
    languages: [['zh-CN', 1]],
    cities: [
      ['Beijing', 'Beijing', 'CN-BJ', 39.9, 116.41, 3],
      ['Shanghai', 'Shanghai', 'CN-SH', 31.23, 121.47, 3],
      ['Shenzhen', 'Guangdong', 'CN-GD', 22.54, 114.06, 2],
    ],
  },
  {
    code: 'HK',
    name: 'Hong Kong',
    continent: 'AS',
    weight: 0.8,
    speed: [0.7, 0.75],
    timezone: 'Asia/Hong_Kong',
    market: MARKETS.richAsia,
    languages: [
      ['zh-HK', 0.6],
      ['en-HK', 0.4],
    ],
    cities: [['Hong Kong', 'Central and Western', 'HK-HCW', 22.32, 114.17, 1]],
  },
  {
    code: 'TW',
    name: 'Taiwan',
    continent: 'AS',
    weight: 1,
    speed: [0.75, 0.8],
    timezone: 'Asia/Taipei',
    market: MARKETS.richAsia,
    languages: [['zh-TW', 1]],
    cities: [['Taipei', 'Taipei', 'TW-TPE', 25.03, 121.57, 1]],
  },
  // Oceania
  {
    code: 'AU',
    name: 'Australia',
    continent: 'OC',
    weight: 2,
    speed: [1.15, 0.95],
    timezone: 'Australia/Sydney',
    market: MARKETS.oceania,
    languages: [['en-AU', 1]],
    cities: [
      ['Sydney', 'New South Wales', 'AU-NSW', -33.87, 151.21, 4],
      ['Melbourne', 'Victoria', 'AU-VIC', -37.81, 144.96, 3, 'Australia/Melbourne'],
      ['Brisbane', 'Queensland', 'AU-QLD', -27.47, 153.03, 2, 'Australia/Brisbane'],
      ['Perth', 'Western Australia', 'AU-WA', -31.95, 115.86, 1, 'Australia/Perth'],
    ],
  },
  {
    code: 'NZ',
    name: 'New Zealand',
    continent: 'OC',
    weight: 0.5,
    speed: [1.1, 0.95],
    timezone: 'Pacific/Auckland',
    market: MARKETS.oceania,
    languages: [['en-NZ', 1]],
    cities: [['Auckland', 'Auckland', 'NZ-AUK', -36.85, 174.76, 1]],
  },
  // Africa
  {
    code: 'NG',
    name: 'Nigeria',
    continent: 'AF',
    weight: 1.5,
    speed: [2.4, 2.1],
    timezone: 'Africa/Lagos',
    market: MARKETS.africa,
    languages: [['en-NG', 1]],
    cities: [
      ['Lagos', 'Lagos', 'NG-LA', 6.52, 3.38, 4],
      ['Abuja', 'Federal Capital Territory', 'NG-FC', 9.08, 7.4, 1],
    ],
  },
  {
    code: 'ZA',
    name: 'South Africa',
    continent: 'AF',
    weight: 1,
    speed: [1.7, 1.5],
    timezone: 'Africa/Johannesburg',
    market: MARKETS.africa,
    languages: [['en-ZA', 1]],
    cities: [
      ['Johannesburg', 'Gauteng', 'ZA-GP', -26.2, 28.05, 3],
      ['Cape Town', 'Western Cape', 'ZA-WC', -33.92, 18.42, 2],
    ],
  },
  {
    code: 'EG',
    name: 'Egypt',
    continent: 'AF',
    weight: 1.3,
    speed: [1.9, 1.8],
    timezone: 'Africa/Cairo',
    market: MARKETS.mena,
    languages: [['ar-EG', 1]],
    cities: [
      ['Cairo', 'Cairo', 'EG-C', 30.04, 31.24, 4],
      ['Alexandria', 'Alexandria', 'EG-ALX', 31.2, 29.92, 1],
    ],
  },
  {
    code: 'KE',
    name: 'Kenya',
    continent: 'AF',
    weight: 0.6,
    speed: [2, 1.8],
    timezone: 'Africa/Nairobi',
    market: MARKETS.africa,
    languages: [
      ['en-KE', 0.6],
      ['sw-KE', 0.4],
    ],
    cities: [['Nairobi', 'Nairobi', 'KE-30', -1.29, 36.82, 1]],
  },
  {
    code: 'GH',
    name: 'Ghana',
    continent: 'AF',
    weight: 0.4,
    speed: [2.1, 1.9],
    timezone: 'Africa/Accra',
    market: MARKETS.africa,
    languages: [['en-GH', 1]],
    cities: [['Accra', 'Greater Accra', 'GH-AA', 5.6, -0.19, 1]],
  },
  {
    code: 'MA',
    name: 'Morocco',
    continent: 'AF',
    weight: 0.6,
    speed: [1.8, 1.6],
    timezone: 'Africa/Casablanca',
    market: MARKETS.mena,
    languages: [
      ['ar-MA', 0.6],
      ['fr-MA', 0.4],
    ],
    cities: [['Casablanca', 'Casablanca-Settat', 'MA-06', 33.57, -7.59, 1]],
  },
  {
    code: 'DZ',
    name: 'Algeria',
    continent: 'AF',
    weight: 0.4,
    speed: [2.2, 1.9],
    timezone: 'Africa/Algiers',
    market: MARKETS.mena,
    languages: [
      ['ar-DZ', 0.6],
      ['fr-DZ', 0.4],
    ],
    cities: [['Algiers', 'Algiers', 'DZ-16', 36.75, 3.06, 1]],
  },
  {
    code: 'ET',
    name: 'Ethiopia',
    continent: 'AF',
    weight: 0.4,
    speed: [2.6, 2.3],
    timezone: 'Africa/Addis_Ababa',
    market: MARKETS.africa,
    languages: [
      ['am-ET', 0.6],
      ['en-US', 0.4],
    ],
    cities: [['Addis Ababa', 'Addis Ababa', 'ET-AA', 9.03, 38.74, 1]],
  },
  {
    code: 'TZ',
    name: 'Tanzania',
    continent: 'AF',
    weight: 0.3,
    speed: [2.3, 2.1],
    timezone: 'Africa/Dar_es_Salaam',
    market: MARKETS.africa,
    languages: [
      ['sw-TZ', 0.7],
      ['en-US', 0.3],
    ],
    cities: [['Dar es Salaam', 'Dar es Salaam', 'TZ-02', -6.79, 39.21, 1]],
  },
  {
    code: 'TN',
    name: 'Tunisia',
    continent: 'AF',
    weight: 0.2,
    speed: [1.9, 1.7],
    timezone: 'Africa/Tunis',
    market: MARKETS.mena,
    languages: [
      ['ar-TN', 0.6],
      ['fr-TN', 0.4],
    ],
    cities: [['Tunis', 'Tunis', 'TN-11', 36.81, 10.18, 1]],
  },
  {
    code: 'SN',
    name: 'Senegal',
    continent: 'AF',
    weight: 0.15,
    speed: [2.2, 2],
    timezone: 'Africa/Dakar',
    market: MARKETS.africa,
    languages: [['fr-SN', 1]],
    cities: [['Dakar', 'Dakar', 'SN-DK', 14.72, -17.47, 1]],
  },
  {
    code: 'CI',
    name: "Côte d'Ivoire",
    continent: 'AF',
    weight: 0.2,
    speed: [2.2, 2],
    timezone: 'Africa/Abidjan',
    market: MARKETS.africa,
    languages: [['fr-CI', 1]],
    cities: [['Abidjan', 'Abidjan', 'CI-AB', 5.36, -4.01, 1]],
  },
];

const toCity = ([
  cityName,
  regionName,
  regionIsoCode,
  lat,
  lon,
  weight,
  timezone,
]: City): GeoCity => ({
  cityName,
  regionName,
  regionIsoCode,
  lat,
  lon,
  weight,
  ...(timezone ? { timezone } : {}),
});

const toProfile = ({
  code,
  name,
  continent,
  weight,
  speed: [networkFactor, deviceFactor],
  timezone,
  market,
  languages,
  cities: [firstCity, ...otherCities],
}: CountryDefinition): GeoProfile => ({
  countryIsoCode: code,
  countryName: name,
  continentCode: continent,
  continentName: CONTINENTS[continent],
  weight,
  networkFactor,
  deviceFactor,
  timezone,
  market,
  languages: languages.map(([tag, languageWeight]) => ({ tag, weight: languageWeight })),
  cities: [toCity(firstCity), ...otherCities.map(toCity)],
});

/** The countries visitors come from, by ISO 3166-1 alpha-2 code. */
export const GEO_PROFILES: Readonly<Record<string, GeoProfile>> = Object.fromEntries(
  COUNTRIES.map((country) => [country.code, toProfile(country)])
);

/** The countries an app's visitors come from, by ISO code, with their weights. */
export type GeoAudience = Readonly<Record<string, number>>;

/**
 * Throws on a code that isn't a country of {@link GEO_PROFILES}, like a typo in an audience, on a
 * weight that isn't a finite number from 0 up, and on an audience without any weight.
 */
export const assertGeoAudience = (audience: GeoAudience): void => {
  const known = new Set(Object.keys(GEO_PROFILES));
  const entries = Object.entries(audience);
  const unknown = entries.filter(([code]) => !known.has(code)).map(([code]) => code);
  if (unknown.length) {
    throw new Error(`Unknown countries in the audience: ${unknown.join(', ')}`);
  }
  const invalid = entries.filter(([, weight]) => !Number.isFinite(weight) || weight < 0);
  if (invalid.length) {
    throw new Error(
      `Weights of the audience must be finite and not negative: ${invalid
        .map(([code, weight]) => `${code}: ${weight}`)
        .join(', ')}`
    );
  }
  if (!entries.some(([, weight]) => weight > 0)) {
    throw new Error('The audience needs at least one country with a weight above 0');
  }
};

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

const hourFormatters = new Map<string, Intl.DateTimeFormat>();
const localHours = new Map<string, number>();

/** The hour of the day, with its fraction, that it is in a time zone at `time`. */
export const localHourAt = (timeZone: string, time: number): number => {
  // A few minutes are all the same for a share of the traffic
  const bucket = Math.floor(time / (5 * MINUTE_MS));
  const key = `${timeZone}|${bucket}`;
  const cached = localHours.get(key);
  if (cached !== undefined) {
    return cached;
  }
  let formatter = hourFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: 'numeric',
      minute: 'numeric',
      hourCycle: 'h23',
    });
    hourFormatters.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(new Date(bucket * 5 * MINUTE_MS));
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const hour = part('hour') + part('minute') / 60;
  if (localHours.size > 50_000) {
    localHours.clear();
  }
  localHours.set(key, hour);
  return hour;
};

/** Share of a country's visitors online at `time`, from `trough` at night to 1 at `peakHour` local time. */
export const diurnalShare = (
  timeZone: string,
  time: number,
  { peakHour = 20, trough = 0.2 }: { peakHour?: number; trough?: number } = {}
): number =>
  trough +
  (1 - trough) *
    (0.5 + 0.5 * Math.cos((2 * Math.PI * (localHourAt(timeZone, time) - peakHour)) / 24));

export interface GeoPick {
  profile: GeoProfile;
  geo: EdotBrowserGeo;
  /** What `navigator.language` returns for the visitor. */
  language: string;
}

/**
 * Picks the country of a visitor by weight, and one of its cities, its language and where the
 * address resolves near the city. `audience` lets an app set its own countries and their weights:
 * the ones it leaves out never show up. With `time`, countries and their cities weigh by how many of
 * their visitors are online then, in the time zone of each city, so the mix follows the sun.
 */
export const pickGeoProfile = (
  random: () => number = Math.random,
  { audience, time, peakHour }: { audience?: GeoAudience; time?: number; peakHour?: number } = {}
): GeoPick => {
  const profiles = Object.values(GEO_PROFILES);
  // How many of a city's visitors are online, by the time zone of the city itself: San Francisco
  // peaks three hours after New York
  const cityShare = (profile: GeoProfile, city: GeoCity) =>
    time === undefined
      ? city.weight
      : city.weight * diurnalShare(city.timezone ?? profile.timezone, time, { peakHour });
  const countryShare = (profile: GeoProfile) => {
    const cityWeights = profile.cities.reduce((sum, { weight }) => sum + weight, 0);
    const online = profile.cities.reduce((sum, city) => sum + cityShare(profile, city), 0);
    const weight = audience ? (audience[profile.countryIsoCode] ?? 0) : profile.weight;
    return weight * (online / cityWeights);
  };
  const profile = pickWeighted(random, profiles, countryShare);
  const city = pickWeighted(random, profile.cities, (candidate) => cityShare(profile, candidate));
  const { tag } = pickWeighted(random, profile.languages, ({ weight }) => weight);
  // GeoIP resolves an address to about 10 to 50 km from where its user is
  const jitter = (spread: number) => (random() - 0.5) * 2 * spread;
  return {
    profile,
    language: tag,
    geo: {
      countryIsoCode: profile.countryIsoCode,
      countryName: profile.countryName,
      continentCode: profile.continentCode,
      continentName: profile.continentName,
      regionName: city.regionName,
      regionIsoCode: city.regionIsoCode,
      cityName: city.cityName,
      timezone: city.timezone ?? profile.timezone,
      location: {
        lat: Math.round((city.lat + jitter(0.15)) * 10_000) / 10_000,
        lon: Math.round((city.lon + jitter(0.2)) * 10_000) / 10_000,
      },
    },
  };
};

/**
 * What a country's browser mix needs to be multiplied by, from its share of phones, iPhones and
 * Macs, so that an app's own mix (a docs site that is read on desktops) keeps its lean but shifts
 * to what the country uses.
 */
export const geoBrowserMultipliers = ({
  market: { mobile, ios, mac },
}: Pick<GeoProfile, 'market'>): Record<BrowserProfileId, number> => {
  const total = Object.values(BROWSER_PROFILES).reduce((sum, { weight }) => sum + weight, 0);
  const share = (id: BrowserProfileId) => BROWSER_PROFILES[id].weight / total;
  const desktop = share('chromeMacos') + share('edgeWindows') + share('firefoxLinux');
  // Firefox keeps its share of the desktops, and the Macs and the Windows PCs split the rest
  const firefox = share('firefoxLinux') / desktop;
  const macShare = Math.min(mac, 1 - firefox - 0.05);
  const ratio = (target: number, id: BrowserProfileId) => target / share(id);
  return {
    chromeMacos: ratio((1 - mobile) * macShare, 'chromeMacos'),
    edgeWindows: ratio((1 - mobile) * (1 - macShare - firefox), 'edgeWindows'),
    firefoxLinux: ratio((1 - mobile) * firefox, 'firefoxLinux'),
    safariIos: ratio(mobile * ios, 'safariIos'),
    chromeAndroid: ratio(mobile * (1 - ios), 'chromeAndroid'),
  };
};

/** The browser weights of an app for the visitors of a country: its own, shifted to the country's. */
export const geoBrowserWeights = (
  profile: Pick<GeoProfile, 'market'>,
  appWeights: Partial<Record<BrowserProfileId, number>> = {}
): Record<BrowserProfileId, number> => {
  const multipliers = geoBrowserMultipliers(profile);
  return Object.fromEntries(
    (Object.keys(multipliers) as BrowserProfileId[]).map((id) => [
      id,
      (appWeights[id] ?? BROWSER_PROFILES[id].weight) * multipliers[id],
    ])
  ) as Record<BrowserProfileId, number>;
};

/** The browser with the language of its user's country. */
export const withBrowserLanguage = (profile: BrowserProfile, language: string): BrowserProfile => ({
  ...profile,
  resourceAttributes: { ...profile.resourceAttributes, 'browser.language': language },
});

/**
 * Regional slowdowns, like a CDN edge or a carrier that has a bad hour: in every period of
 * `everyHours`, one country of the audience gets slower for `minutes`.
 */
export const REGIONAL_SLOWDOWN = {
  everyHours: 4,
  minutes: [20, 45],
  /** Multiplies the network factor of the country while it lasts. */
  networkFactor: 2.5,
} as const;

const SLOWDOWN_CANDIDATES = 15;

export interface RegionalSlowdown {
  countryIsoCode: string;
  start: number;
  end: number;
}

/**
 * The slowdowns of the periods that overlap `from` to `to`, drawn from the seed: the same in every
 * run, however the range is cut, as the incidents of an app are.
 */
export const regionalSlowdownsBetween = (
  seed: string,
  serviceName: string,
  audience: GeoAudience | undefined,
  from: number,
  to: number
): RegionalSlowdown[] => {
  const { everyHours, minutes } = REGIONAL_SLOWDOWN;
  const period = everyHours * HOUR_MS;
  // One of the biggest countries of the app, where it shows
  const weightOf = ({ countryIsoCode, weight }: GeoProfile) =>
    audience ? (audience[countryIsoCode] ?? 0) : weight;
  const biggest = Object.values(GEO_PROFILES)
    .sort((a, b) => weightOf(b) - weightOf(a))
    .slice(0, SLOWDOWN_CANDIDATES);
  const slowdowns: RegionalSlowdown[] = [];
  for (
    let periodStart = Math.floor(from / period) * period;
    periodStart < to;
    periodStart += period
  ) {
    const random = createSeededRandom(`${seed}:${serviceName}:geo-slowdown:${periodStart}`);
    const duration = Math.round((minutes[0] + random() * (minutes[1] - minutes[0])) * MINUTE_MS);
    const start = periodStart + Math.floor(random() * (period - duration));
    // Flattened, so that it isn't always the biggest one
    const { countryIsoCode } = pickWeighted(random, biggest, (profile) =>
      Math.sqrt(weightOf(profile))
    );
    slowdowns.push({ countryIsoCode, start, end: start + duration });
  }
  return slowdowns;
};

/**
 * How much slower or faster than the app's usual the connections and devices of its audience are,
 * on average. A country's factors divided by them keep the health profile of the app for its
 * audience as a whole, with the countries only spreading around it.
 */
export const audienceSpeedMeans = (
  audience?: GeoAudience
): Pick<GeoProfile, 'networkFactor' | 'deviceFactor'> => {
  const profiles = Object.values(GEO_PROFILES);
  const weightOf = ({ countryIsoCode, weight }: GeoProfile) =>
    audience ? (audience[countryIsoCode] ?? 0) : weight;
  const total = profiles.reduce((sum, profile) => sum + weightOf(profile), 0);
  const mean = (key: 'networkFactor' | 'deviceFactor') =>
    profiles.reduce((sum, profile) => sum + profile[key] * weightOf(profile), 0) / total;
  return { networkFactor: mean('networkFactor'), deviceFactor: mean('deviceFactor') };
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
