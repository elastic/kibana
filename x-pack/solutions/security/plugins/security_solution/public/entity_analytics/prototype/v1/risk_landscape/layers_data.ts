/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Mock metadata for the Graph's Layers in the spotlight. Sources and asset criticality are the
 * entity's own; sub type, IP addresses and geolocation are made up, the same for an entity or a
 * connector every time it is drawn.
 */

const SUB_TYPES: Record<string, string[]> = {
  user: ['Employee', 'Employee', 'Contractor'],
  host: ['Workstation', 'Laptop', 'Server'],
  service: ['Web service', 'Database', 'API gateway', 'Message queue'],
};

/** Sub types a name gives away; the rest are picked from the lists above. */
const SUB_TYPE_HINTS: Record<string, Array<[RegExp, string]>> = {
  user: [
    [/admin|root/i, 'Administrator'],
    [/svc|service|bot/i, 'Service account'],
  ],
  host: [
    [/vm/i, 'Virtual machine'],
    [/gw|vpn|fw/i, 'Network gateway'],
    [/prod|db|srv|core|dc/i, 'Server'],
    [/lap|mac|mbp/i, 'Laptop'],
  ],
  service: [
    [/svc|deploy|bot/i, 'Service account'],
    [/db|sql|postgres/i, 'Database'],
  ],
};

const getSubType = (name: string, type: string, seed: number) => {
  const hint = SUB_TYPE_HINTS[type]?.find(([pattern]) => pattern.test(name));
  const subTypes = SUB_TYPES[type] ?? SUB_TYPES.service;
  return hint ? hint[1] : subTypes[seed % subTypes.length];
};

const COUNTRY_CODES = ['US', 'DE', 'GB', 'NL', 'UA', 'FR', 'CA', 'SG', 'BR', 'JP'];

/** First octets of the made-up addresses: private ranges first, then public-looking ones. */
const NETWORKS = ['10.12', '10.40', '172.16', '192.168', '34.107', '52.18', '185.220', '91.198'];

const hash = (text: string) => {
  let value = 0;
  for (let i = 0; i < text.length; i++) {
    value = (value * 31 + text.charCodeAt(i)) % 2147483647;
  }
  return value;
};

const pick = <T>(items: T[], seed: number, count = 1): T[] =>
  Array.from({ length: count }, (_, i) => items[(seed + i * 3) % items.length]);

const getIps = (seed: number, count: number) =>
  pick(NETWORKS, seed, count).map(
    (network, i) => `${network}.${(seed >> (3 + i)) % 250}.${((seed >> (7 + i)) % 250) + 2}`
  );

interface LayeredEntity {
  id: string;
  name: string;
  type: string;
  sources: string[];
  criticality?: string;
  watchlists?: string[];
  /** Known already, e.g. a record is what the entity it resolves to is. */
  subType?: string;
}

/** What the Entity metadata layers show for an entity. */
export const getEntityMetadata = ({
  id,
  name,
  type,
  sources,
  criticality,
  watchlists = [],
  subType,
}: LayeredEntity) => {
  const seed = hash(id);
  return {
    subType: subType ?? getSubType(name, type, seed),
    sources,
    ips: getIps(seed, 1 + (seed % 3 === 0 ? 1 : 0)),
    countryCodes: pick(COUNTRY_CODES, seed >> 2, 1 + (seed % 4 === 0 ? 1 : 0)),
    assetCriticality:
      criticality && criticality !== 'unassigned' ? [{ level: criticality, count: 1 }] : undefined,
    watchlists,
  };
};

/** The same, as the fields of the Graph's entity node. */
export const getEntityLayers = (entity: LayeredEntity) => {
  const { subType, sources, ...rest } = getEntityMetadata(entity);
  return { documentsData: [{ entity: { sub_type: subType, sources } }], ...rest };
};

/** Where the events behind a connector came from, for the Event metadata layers. */
export const getEventLayers = (id: string) => {
  const seed = hash(`event:${id}`);
  return {
    ips: getIps(seed, 1 + (seed % 3 === 0 ? 2 : 0)),
    countryCodes: pick(COUNTRY_CODES, seed >> 3, 1 + (seed % 2)),
  };
};
