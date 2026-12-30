/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** A visitor's or installation's location, as GeoIP resolves it from the client address. */
export interface EdotGeo {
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
  location: { lat: number; lon: number };
}

/**
 * The names GeoIP enrichment writes at ingest. An Elasticsearch ingest pipeline writes ECS names
 * (`client.geo.*`); the `geoip` processor of an OTel Collector writes OTel names (`geo.*`), on the
 * resource unless it is set to `context: record`.
 */
export type GeoFieldNames = 'ecs' | 'otel';

export const GEO_FIELD_NAMES: readonly GeoFieldNames[] = ['ecs', 'otel'];

/** The attributes of a location, under the names of the enrichment that writes them. */
export const geoAttributes = (geo: EdotGeo, names: GeoFieldNames): Record<string, unknown> =>
  names === 'otel'
    ? {
        'geo.country.iso_code': geo.countryIsoCode,
        'geo.country_name': geo.countryName,
        'geo.continent.code': geo.continentCode,
        'geo.continent_name': geo.continentName,
        'geo.region.iso_code': geo.regionIsoCode,
        'geo.region_name': geo.regionName,
        'geo.city_name': geo.cityName,
        'geo.timezone': geo.timezone,
        'geo.location.lat': geo.location.lat,
        'geo.location.lon': geo.location.lon,
      }
    : {
        'client.geo.country_iso_code': geo.countryIsoCode,
        'client.geo.country_name': geo.countryName,
        'client.geo.continent_code': geo.continentCode,
        'client.geo.continent_name': geo.continentName,
        'client.geo.region_iso_code': geo.regionIsoCode,
        'client.geo.region_name': geo.regionName,
        'client.geo.city_name': geo.cityName,
        'client.geo.timezone': geo.timezone,
        'client.geo.location': geo.location,
      };
