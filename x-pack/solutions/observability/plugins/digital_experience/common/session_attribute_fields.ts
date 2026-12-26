/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Candidate source fields per summarized attribute, in priority order. The session summary keeps
 * the first non-empty value, so the same attribute can come from the event or resource scope. The
 * Overview filters read the same lists, so a filter value means what it does in the sessions.
 */
export const SESSION_ATTRIBUTE_FIELDS = {
  // `deployment.environment.name` replaces the deprecated `deployment.environment`, which
  // `service.environment` aliases. These are the fields of `ENVIRONMENT_FIELDS` in
  // `server/lib/otel/queries.ts`, by their stored names, which the raw search of the applications
  // list matches. A session keeps the first one that an event has, where the raw search matches
  // any, so they only differ for an application that sets different values in them.
  environment: [
    'resource.attributes.deployment.environment.name',
    'resource.attributes.deployment.environment',
  ],
  // The fields of EDOT Browser's `setUser()`, which writes the name as `user.full_name`. It always
  // writes `user.id`, so the id comes last or a name would never show.
  user: [
    'attributes.user.email',
    'resource.attributes.user.email',
    'attributes.user.full_name',
    'resource.attributes.user.full_name',
    'attributes.user.id',
    'resource.attributes.user.id',
  ],
  browser: [
    'resource.attributes.browser.name',
    'attributes.browser.name',
    'resource.attributes.user_agent.name',
    'attributes.user_agent.name',
  ],
  browserVersion: [
    'resource.attributes.browser.version',
    'attributes.browser.version',
    'resource.attributes.user_agent.version',
    'attributes.user_agent.version',
  ],
  os: [
    'resource.attributes.os.name',
    'attributes.os.name',
    'resource.attributes.browser.platform',
    'attributes.browser.platform',
  ],
  device: [
    'resource.attributes.device.model.name',
    'attributes.device.model.name',
    'resource.attributes.device.type',
  ],
  // `SOURCE_MOBILE_FIELDS`: the device when there is no model or type.
  mobile: ['resource.attributes.browser.mobile', 'attributes.browser.mobile'],
  // GeoIP at ingest writes ECS names from an Elasticsearch ingest pipeline (`client.geo.*`) and
  // OTel names from the collector's `geoip` processor (`geo.*`), on the event or its resource.
  // The geoip processor of an OTel Collector writes the region name too, so an ISO code is the last
  // resort for the region.
  countryIso: [
    'attributes.client.geo.country_iso_code',
    'resource.attributes.client.geo.country_iso_code',
    'attributes.geo.country.iso_code',
    'resource.attributes.geo.country.iso_code',
  ],
  region: [
    'attributes.client.geo.region_name',
    'resource.attributes.client.geo.region_name',
    'attributes.geo.region_name',
    'resource.attributes.geo.region_name',
    'attributes.geo.region.iso_code',
    'resource.attributes.geo.region.iso_code',
  ],
  city: [
    'attributes.client.geo.city_name',
    'resource.attributes.client.geo.city_name',
    'attributes.geo.city_name',
    'resource.attributes.geo.city_name',
  ],
  appVersion: ['resource.attributes.service.version', 'attributes.service.version'],
} as const;

export type SessionAttribute = keyof typeof SESSION_ATTRIBUTE_FIELDS;
