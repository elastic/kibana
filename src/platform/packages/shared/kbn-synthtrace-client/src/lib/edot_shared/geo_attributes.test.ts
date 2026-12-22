/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { geoAttributes } from './geo_attributes';

const GEO = {
  countryIsoCode: 'CA',
  countryName: 'Canada',
  continentCode: 'NA',
  continentName: 'North America',
  regionName: 'Ontario',
  regionIsoCode: 'CA-ON',
  cityName: 'Toronto',
  timezone: 'America/Toronto',
  location: { lat: 43.65, lon: -79.38 },
};

describe('geoAttributes', () => {
  it('writes the ECS names of an ingest pipeline', () => {
    expect(geoAttributes(GEO, 'ecs')).toEqual(
      expect.objectContaining({
        'client.geo.country_iso_code': 'CA',
        'client.geo.region_name': 'Ontario',
        'client.geo.city_name': 'Toronto',
        'client.geo.location': { lat: 43.65, lon: -79.38 },
      })
    );
  });

  it('writes the OTel names of the collector geoip processor, and no ECS names', () => {
    const attributes = geoAttributes(GEO, 'otel');

    expect(attributes).toEqual({
      'geo.country.iso_code': 'CA',
      'geo.country_name': 'Canada',
      'geo.continent.code': 'NA',
      'geo.continent_name': 'North America',
      'geo.region.iso_code': 'CA-ON',
      'geo.region_name': 'Ontario',
      'geo.city_name': 'Toronto',
      'geo.timezone': 'America/Toronto',
      'geo.location.lat': 43.65,
      'geo.location.lon': -79.38,
    });
  });
});
