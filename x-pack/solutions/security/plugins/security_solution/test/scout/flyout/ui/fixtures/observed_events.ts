/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient } from '@kbn/scout-security';

/** Values the host and user flyouts render in their "Observed attributes" section. */
export const OBSERVED_HOST_IP = '10.20.30.40';
export const OBSERVED_HOST_OS_NAME = 'ScoutOS';
export const OBSERVED_USER_DOMAIN = 'scout-domain';

/** Values the network flyout renders in its overview for the event's `source.ip`. */
export const OBSERVED_NETWORK = {
  city: 'Scoutville',
  region: 'Scout Region',
  asOrganization: 'Scout AS',
  asNumber: 64512,
  hostName: 'scout-network-host',
  hostId: 'scout-net-id',
} as const;

/** Values the service flyout renders in its "Observed attributes" section. */
export const OBSERVED_SERVICE = {
  id: 'scout-service-id',
  environment: 'scout-env',
} as const;

/**
 * The host, user, service and network flyouts read their overview from the default Security data view. The
 * worker fixtures write to their own indices outside it, so the observed event goes to a
 * space-scoped index the data view matches. `winlogbeat-*` rather than `auditbeat-*`: the specs of
 * this config point rules at `auditbeat-*`, and this event must not raise alerts for them.
 */
export const getObservedIndex = (spaceId: string) => `winlogbeat-scout-flyout-observed-${spaceId}`;

// Explicit mapping: the overview queries aggregate on `host.ip` and `source.ip`, which need `ip`.
const OBSERVED_MAPPINGS = {
  properties: {
    '@timestamp': { type: 'date' },
    host: {
      properties: {
        id: { type: 'keyword' },
        name: { type: 'keyword' },
        ip: { type: 'ip' },
        os: { properties: { name: { type: 'keyword' } } },
      },
    },
    user: { properties: { name: { type: 'keyword' }, domain: { type: 'keyword' } } },
    service: {
      properties: {
        id: { type: 'keyword' },
        name: { type: 'keyword' },
        environment: { type: 'keyword' },
      },
    },
    source: {
      properties: {
        ip: { type: 'ip' },
        geo: { properties: { city_name: { type: 'keyword' }, region_name: { type: 'keyword' } } },
        as: {
          properties: {
            number: { type: 'long' },
            organization: { properties: { name: { type: 'keyword' } } },
          },
        },
      },
    },
  },
} as const;

/** Replaces the space's observed index with one event built from `document`. */
const indexObservedEvent = async (
  esClient: EsClient,
  spaceId: string,
  document: Record<string, unknown>
) => {
  const index = getObservedIndex(spaceId);
  await esClient.indices.delete({ index, ignore_unavailable: true });
  await esClient.indices.create({ index, mappings: OBSERVED_MAPPINGS });
  await esClient.index({
    index,
    refresh: true,
    document: { '@timestamp': new Date().toISOString(), ...document },
  });
};

/** One event for the host (and, when given, the user) with the observed host and user values. */
export const indexObservedEntityEvent = (
  esClient: EsClient,
  spaceId: string,
  { hostName, userName }: { hostName: string; userName?: string }
) =>
  indexObservedEvent(esClient, spaceId, {
    host: { name: hostName, ip: OBSERVED_HOST_IP, os: { name: OBSERVED_HOST_OS_NAME } },
    ...(userName ? { user: { name: userName, domain: OBSERVED_USER_DOMAIN } } : {}),
  });

/**
 * One event for `ip` with the observed network values. `host.ip` is the same IP, so the overview
 * shows the host rows too.
 */
export const indexObservedNetworkEvent = (esClient: EsClient, spaceId: string, ip: string) =>
  indexObservedEvent(esClient, spaceId, {
    source: {
      ip,
      geo: { city_name: OBSERVED_NETWORK.city, region_name: OBSERVED_NETWORK.region },
      as: {
        number: OBSERVED_NETWORK.asNumber,
        organization: { name: OBSERVED_NETWORK.asOrganization },
      },
    },
    host: { id: OBSERVED_NETWORK.hostId, name: OBSERVED_NETWORK.hostName, ip },
  });

/** One event for the service with the observed service values. */
export const indexObservedServiceEvent = (
  esClient: EsClient,
  spaceId: string,
  serviceName: string
) =>
  indexObservedEvent(esClient, spaceId, {
    service: { name: serviceName, ...OBSERVED_SERVICE },
  });

export const deleteObservedEvent = async (esClient: EsClient, spaceId: string) => {
  await esClient.indices.delete({ index: getObservedIndex(spaceId), ignore_unavailable: true });
};
