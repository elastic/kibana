/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Burst, Fields } from '../pack';
import { actor, OKTA_CLIENT } from './cloud_pack';
import { pin } from './thin_pack';
import type { ThinSpec } from './thin_pack';
import type { ThinRoutineStory } from './volume_pack';

const PEOPLE: Array<[first: string, last: string]> = [
  ['Amara', 'Okoye'],
  ['Bjorn', 'Halvorsen'],
  ['Carmen', 'Delgado'],
  ['Deepak', 'Menon'],
  ['Elif', 'Aydin'],
  ['Farid', 'Rahimi'],
  ['Grace', 'Whitaker'],
  ['Hiro', 'Matsuda'],
  ['Ines', 'Carvalho'],
  ['Jonas', 'Becker'],
  ['Kavya', 'Reddy'],
  ['Liam', 'Gallagher'],
  ['Mei', 'Zhou'],
  ['Nadia', 'Haddad'],
  ['Oscar', 'Lindholm'],
  ['Paula', 'Ferreira'],
  ['Quentin', 'Dubois'],
  ['Rosa', 'Jimenez'],
  ['Sven', 'Nyberg'],
  ['Tara', 'Mahoney'],
  ['Umar', 'Siddiqui'],
  ['Vera', 'Sokolova'],
  ['Wei', 'Tan'],
  ['Ximena', 'Rojas'],
  ['Yusuf', 'Demir'],
  ['Zoe', 'Papadakis'],
  ['Arjun', 'Kapoor'],
  ['Beatrix', 'Vogel'],
  ['Colm', 'Brennan'],
  ['Dalia', 'Mansour'],
  ['Emil', 'Kovac'],
  ['Freya', 'Andersen'],
  ['Goran', 'Petrovic'],
  ['Hana', 'Novotna'],
  ['Idris', 'Bello'],
  ['Julia', 'Kowalczyk'],
  ['Kofi', 'Mensah'],
  ['Lena', 'Fischer'],
  ['Mateo', 'Vargas'],
  ['Noor', 'Farouk'],
  ['Olga', 'Marin'],
  ['Pavel', 'Horak'],
  ['Rania', 'Suleiman'],
  ['Stellan', 'Berg'],
];

const person = (at: number): Fields => {
  const [first, last] = PEOPLE[at];
  const name = `${first}.${last}@corp.example.cloud`.toLowerCase();
  return {
    ...actor(name, `${first} ${last}`),
    'okta.actor.id': `00u${(0x3c5a91 + at * 7919).toString(16)}k4x7d2`,
    'client.user.name': name,
  };
};

const peopleFrom = (start: number, count: number): Fields[] =>
  Array.from({ length: count }, (_unused, at) => person(start + at));

const SESSION_START = {
  'event.action': 'user.session.start',
  'okta.event_type': 'user.session.start',
  'okta.security_context.is_proxy': false,
};

const countries = (...names: string[]): Burst => ({
  count: names.length,
  spreadSeconds: 1500,
  cycle: { 'client.geo.country_name': names },
});

const GEO_DESCRIPTION = 'rule description: sessions of one Okta user from more than one country';

export const OKTA_GEOLOCATIONS: ThinSpec = {
  slug: 'okta-sessions-different-geolocations',
  rule: pin('2e56e1bc-867a-11ee-b13e-f661ea17fbcd', 314, 'okta', 'esql', true),
  builder: 'okta',
  limits: { minCount: 2, maxSpreadSeconds: 1800 },
  attributeBy: 'okta.actor.id',
  base: SESSION_START,
  alertKeys: {
    'okta.actor.id': 'okta.actor.id',
    'okta.actor.alternate_id': 'okta.actor.alternate_id',
  },
  countKey: 'Esql.client_geo_country_name_count_distinct',
  profiles: {
    attack: {
      hour: 3,
      fields: {},
      burst: countries('United States', 'Romania'),
      variants: peopleFrom(0, 3),
    },
    stealth: {
      hour: 22,
      fields: {},
      burst: countries('United States', 'Canada'),
      variants: peopleFrom(3, 3),
    },
    lookalike: {
      hour: 13,
      fields: {},
      burst: countries('United States', 'Germany'),
      variants: peopleFrom(6, 2),
    },
    routine_admin: {
      hour: 10,
      fields: {},
      burst: countries('United States', 'Netherlands'),
      variants: peopleFrom(8, 2),
    },
    benign_but_alarming: {
      hour: 5,
      fields: {},
      burst: countries('United States', 'Nigeria', 'United Arab Emirates'),
      variants: peopleFrom(10, 2),
    },
  },
};

const geoStory = (name: string, hour: number, start: number, burst: Burst): ThinRoutineStory => ({
  name,
  source: GEO_DESCRIPTION,
  hour,
  fields: {},
  burst,
  variants: peopleFrom(start, 6),
});

export const OKTA_GEOLOCATIONS_ROUTINE: ThinRoutineStory[] = [
  geoStory('business_travel', 9, 12, countries('United States', 'United Kingdom')),
  geoStory('vpn_exit_country', 11, 18, countries('United States', 'Netherlands')),
  geoStory('mobile_roaming', 16, 24, countries('Germany', 'Austria')),
  geoStory('cross_border_commute', 8, 30, countries('Sweden', 'Denmark')),
  geoStory('multi_leg_trip', 14, 36, countries('United States', 'Ireland', 'Portugal')),
];

const SSO_BASE = {
  'event.action': 'user.authentication.sso',
  'okta.event_type': 'user.authentication.sso',
};

interface Network {
  asn: number;
  org: string;
  domain: string;
}

// The documentation address ranges have no GeoIP or ASN records, so these networks are authored.
// The AS numbers come from the private-use range.
const HOSTING: Network = { asn: 64496, org: 'Example Hosting Ltd', domain: 'example-hosting.example' };
const CLOUD_COMPUTE: Network = { asn: 64497, org: 'Example Cloud Compute', domain: 'example-compute.example' };
const BROADBAND: Network = { asn: 64498, org: 'Example Broadband', domain: 'example-broadband.example' };
const CORPORATE: Network = { asn: 64499, org: 'Example Corporate Networks', domain: 'corp.example.cloud' };
const MOBILE: Network = { asn: 64500, org: 'Example Mobile', domain: 'example-mobile.example' };
const TRANSIT: Network = { asn: 64501, org: 'Example Transit Services', domain: 'example-transit.example' };

interface Novelty {
  ip: boolean;
  city: boolean;
  country: boolean;
}

const NONE: Novelty = { ip: false, city: false, country: false };
const NEW_ADDRESS: Novelty = { ip: true, city: false, country: false };
const NEW_CITY: Novelty = { ip: true, city: true, country: false };
const NEW_COUNTRY: Novelty = { ip: true, city: true, country: true };

const behavior = (novel: boolean): string => (novel ? 'POSITIVE' : 'NEGATIVE');

// Okta derives the risk level from the address, city and country behaviors. The device is always
// new because the rule fires on a user agent the user has not used before.
const signals = (network: Network, novelty: Novelty): Fields => {
  const novel = [novelty.ip, novelty.city, novelty.country].filter(Boolean).length;
  return {
    'okta.debug_context.debug_data.behaviors.New_Device': 'POSITIVE',
    'okta.debug_context.debug_data.behaviors.New_IP': behavior(novelty.ip),
    'okta.debug_context.debug_data.behaviors.New_City': behavior(novelty.city),
    'okta.debug_context.debug_data.behaviors.New_Country': behavior(novelty.country),
    'okta.debug_context.debug_data.risk_level': ['LOW', 'MEDIUM', 'MEDIUM', 'HIGH'][novel],
    'okta.security_context.as.number': network.asn,
    'okta.security_context.as.organization.name': network.org,
    'okta.security_context.isp': network.org,
    'okta.security_context.domain': network.domain,
    'okta.client.zone': 'null',
    'okta.authentication_context.credential_type': 'ASSERTION',
  };
};

const sso = (
  at: number,
  agent: string,
  ip: string,
  country: string,
  city: string,
  context: Fields,
  device = 'Unknown'
): Fields => ({
  ...person(at),
  ...OKTA_CLIENT(ip, country, city, false, agent),
  ...context,
  'okta.client.user_agent.raw_user_agent': agent,
  'okta.client.device': device,
});

const earlierAgent = (agent: string): Fields => ({
  'okta.client.user_agent.raw_user_agent': agent,
  'user_agent.original': agent,
});

const SLACK = (version: string): string =>
  `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Slack/${version} Chrome/120.0.6099.291 Electron/28.2.10 Safari/537.36`;
const ZOOM = (version: string): string =>
  `ZoomWebKit/537.36 (KHTML, like Gecko) ZoomApps/${version}`;
const OUTLOOK_IOS = (version: string): string => `Outlook-iOS/2.0 (${version})`;
const REQUESTS = (version: string): string => `python-requests/${version}`;
const SAML2AWS = (version: string): string => `saml2aws/${version} (darwin arm64)`;
const DUCKDUCKGO = (version: string): string => `ddg_mac/${version} (com.duckduckgo.macos.browser)`;

const SSO_DESCRIPTION =
  'rule description: sign-on from a client whose user agent Okta cannot classify';

export const OKTA_SSO_UNKNOWN_DEVICE: ThinSpec = {
  slug: 'okta-sso-rare-unknown-client-device',
  rule: pin('1502a836-84b2-11ef-b026-f661ea17fbcc', 210, 'okta', 'new_terms'),
  builder: 'okta',
  base: SSO_BASE,
  repeatFields: {
    'okta.client.user_agent.raw_user_agent': '{value} (build {slot}.{n})',
    'user_agent.original': '{value} (build {slot}.{n})',
  },
  profiles: {
    attack: {
      hour: 3,
      fields: {},
      variants: [
        sso(0, REQUESTS('2.31.0'), '198.51.100.130', 'RO', 'Bucharest', signals(HOSTING, NEW_COUNTRY)),
        sso(1, 'Go-http-client/2.0', '198.51.100.131', 'MD', 'Chisinau', signals(HOSTING, NEW_COUNTRY)),
        sso(2, REQUESTS('2.32.3'), '198.51.100.132', 'BR', 'Sao Paulo', signals(CLOUD_COMPUTE, NEW_COUNTRY), 'unknown'),
      ],
      history: [SLACK('4.36.140'), SLACK('4.36.140'), ZOOM('5.17.5')].map(earlierAgent),
    },
    stealth: {
      hour: 22,
      fields: {},
      variants: [
        sso(3, SLACK('4.37.101'), '203.0.113.220', 'US', 'Columbus', signals(BROADBAND, NEW_ADDRESS)),
        sso(4, ZOOM('5.17.11'), '203.0.113.221', 'US', 'Dayton', signals(BROADBAND, NEW_ADDRESS)),
        sso(5, OUTLOOK_IOS('4.2412.0'), '203.0.113.222', 'US', 'Akron', signals(MOBILE, NEW_CITY), 'unknown'),
        sso(42, SLACK('4.37.104'), '203.0.113.240', 'US', 'Toledo', signals(BROADBAND, NEW_ADDRESS)),
        sso(43, ZOOM('5.17.12'), '203.0.113.241', 'US', 'Canton', signals(BROADBAND, NEW_ADDRESS), 'unknown'),
      ],
      history: [
        SLACK('4.36.140'),
        ZOOM('5.17.5'),
        OUTLOOK_IOS('4.2410.1'),
        SLACK('4.36.140'),
        ZOOM('5.17.5'),
      ].map(earlierAgent),
    },
    lookalike: {
      hour: 13,
      fields: {},
      variants: [
        sso(6, REQUESTS('2.31.0'), '192.0.2.170', 'US', 'Austin', signals(CORPORATE, NONE)),
        sso(7, 'Go-http-client/2.0', '192.0.2.171', 'US', 'Austin', signals(CORPORATE, NEW_ADDRESS), 'unknown'),
      ],
      history: [SLACK('4.36.140'), ZOOM('5.17.5')].map(earlierAgent),
    },
    routine_admin: {
      hour: 10,
      fields: {},
      variants: [
        sso(8, 'okta-aws-cli/2.1.2', '192.0.2.172', 'US', 'Austin', signals(CORPORATE, NONE)),
        sso(9, SAML2AWS('2.36.13'), '192.0.2.173', 'US', 'Austin', signals(CORPORATE, NONE)),
      ],
      history: [SAML2AWS('2.36.10'), SAML2AWS('2.36.10')].map(earlierAgent),
    },
    benign_but_alarming: {
      hour: 5,
      fields: {},
      variants: [
        sso(10, 'curl/8.4.0', '203.0.113.223', 'DE', 'Frankfurt', signals(TRANSIT, NEW_COUNTRY)),
        sso(11, REQUESTS('2.32.3'), '203.0.113.224', 'PT', 'Lisbon', signals(CLOUD_COMPUTE, NEW_COUNTRY), 'unknown'),
      ],
      history: [SLACK('4.36.140'), ZOOM('5.17.5')].map(earlierAgent),
    },
  },
};

const CITIES = ['Austin', 'Columbus', 'Denver', 'Dayton', 'Raleigh', 'Akron'];

const ssoStory = (
  name: string,
  hour: number,
  start: number,
  agentOf: (at: number) => string,
  earlier: string,
  addressOf: (at: number) => string,
  network: Network,
  novelty: (at: number) => Novelty
): ThinRoutineStory => ({
  name,
  source: SSO_DESCRIPTION,
  hour,
  fields: {},
  variants: Array.from({ length: 6 }, (_unused, at) =>
    sso(start + at, agentOf(at), addressOf(at), 'US', CITIES[at], signals(network, novelty(at)), at % 2 ? 'unknown' : 'Unknown')
  ),
  history: Array.from({ length: 6 }, () => earlierAgent(earlier)),
});

export const OKTA_SSO_UNKNOWN_DEVICE_ROUTINE: ThinRoutineStory[] = [
  ssoStory(
    'desktop_chat_app_update',
    9,
    12,
    (at) => SLACK(['4.37.101', '4.38.115', '4.38.121'][at % 3]),
    SLACK('4.36.140'),
    (at) => `192.0.2.${174 + at}`,
    BROADBAND,
    (at) => (at % 3 ? NONE : NEW_ADDRESS)
  ),
  ssoStory(
    'meeting_app_update',
    10,
    18,
    (at) => ZOOM(['5.17.11', '6.0.2'][at % 2]),
    ZOOM('5.17.5'),
    (at) => `192.0.2.${180 + at}`,
    BROADBAND,
    (at) => (at % 3 ? NONE : NEW_ADDRESS)
  ),
  ssoStory(
    'mobile_mail_app_update',
    8,
    24,
    (at) => OUTLOOK_IOS(['4.2412.0', '4.2413.0', '4.2414.1'][at % 3]),
    OUTLOOK_IOS('4.2410.1'),
    (at) => `203.0.113.${225 + at}`,
    MOBILE,
    (at) => (at % 3 ? NEW_ADDRESS : NEW_CITY)
  ),
  ssoStory(
    'command_line_sign_on_tool',
    14,
    30,
    (at) => [SAML2AWS('2.36.13'), 'okta-aws-cli/2.1.2', REQUESTS('2.31.0')][at % 3],
    SAML2AWS('2.36.10'),
    (at) => `192.0.2.${186 + at}`,
    CORPORATE,
    () => NONE
  ),
  ssoStory(
    'privacy_browser',
    16,
    36,
    (at) => DUCKDUCKGO(['1.118.0', '1.119.0'][at % 2]),
    DUCKDUCKGO('1.117.0'),
    (at) => `203.0.113.${231 + at}`,
    BROADBAND,
    (at) => (at % 2 ? NEW_ADDRESS : NEW_COUNTRY)
  ),
];
