/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  combinationDefault,
  combinationOptionKeys,
  defineEndpoints,
  resolveServerUrl,
} from '../../endpoints/resolve_endpoints';
import endpointsJson from './endpoints.json';

export const MIMECAST_CONNECTOR_TYPE_ID = '.mimecast';

/**
 * Mimecast API 2.0 gateways, from the API Overview page of the Mimecast developer portal
 * (https://developer.services.mimecast.com/api-overview): the global host, served by the nearest
 * instance, and the UK, US and DE instances that keep traffic in that region.
 */
export const ENDPOINTS = defineEndpoints(endpointsJson);
export const REGIONS: [string, ...string[]] = combinationOptionKeys(ENDPOINTS);
export const DEFAULT_REGION = combinationDefault(ENDPOINTS);

/** The API origin of a region, for example https://uk-api.services.mimecast.com. */
export const regionOrigin = (region: string): string => resolveServerUrl(ENDPOINTS, { region });

/** The OAuth token URL of each region: the token endpoint of the same gateway. */
export const TOKEN_URLS: readonly string[] = REGIONS.map((region) =>
  resolveServerUrl(
    ENDPOINTS,
    { region },
    region === DEFAULT_REGION ? 'globalToken' : 'regionalToken'
  )
);
export const DEFAULT_TOKEN_URL = resolveServerUrl(ENDPOINTS, {}, 'globalToken');

/**
 * Connector-side page size cap of the token-paged Gateway lists (find-held-messages,
 * find-incidents), so one page stays well below the 1 MB response limit of Kibana actions.
 */
export const GATEWAY_PAGE_SIZE_MAX = 100;
/**
 * Vendor limit of the group and group member lists, also their default page size: the groups
 * list can repeat rows across small pages, so one large page is the most reliable read.
 */
export const GROUP_PAGE_SIZE_MAX = 100;
/** Vendor limit of the blocked-sender policy list. */
export const POLICY_PAGE_SIZE_MAX = 100;
/** Connector-side default page size of the paged lists, so an agent gets a small page. */
export const DEFAULT_PAGE_SIZE = 25;
/** Connector-side default and cap of the feed text getThreatFeed returns, in characters. */
export const THREAT_FEED_DEFAULT_MAX_LENGTH = 20000;
export const THREAT_FEED_MAX_LENGTH = 100000;
/** Vendor limit of message ids in one remediation incident. */
export const MESSAGE_IDS_MAX = 1000;

/** The vendor code getThreatFeed answers when the window holds no feed data. */
export const THREAT_FEED_NO_RESULT = 'err_threat_intel_feed_no_result_found';
/** The get-feed response header (lower case) that carries the token of the next part of the feed. */
export const THREAT_FEED_NEXT_TOKEN_HEADER = 'x-mc-threat-feed-next-token';
/** The vendor code deleteManagedUrl answers for an id that has no managed URL entry. */
export const MANAGED_URL_NOT_FOUND = 'err_managed_url_not_found';
