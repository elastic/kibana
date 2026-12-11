/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const CISCO_FMC_CONNECTOR_TYPE_ID = '.cisco_fmc';

export const LOGIN_PATH = '/api/fmc_platform/v1/auth/generatetoken';
export const ACCESS_TOKEN_HEADER = 'X-auth-access-token';
export const CONFIG_PATH = '/api/fmc_config/v1/domain';
export const DOMAIN_INFO_PATH = '/api/fmc_platform/v1/info/domain';
export const SERVER_VERSION_PATH = '/api/fmc_platform/v1/info/serverversion';
export const GLOBAL_DOMAIN_NAME = 'Global';

export const PAGE_SIZE_MAX = 1000;
/** Connector safety cap on the devices of one deployment (not an FMC limit). */
export const DEPLOY_DEVICES_MAX = 50;

/** Network object types and the FMC collection and body type of each. */
export const NETWORK_OBJECT_TYPES = {
  host: { collection: 'hosts', type: 'Host' },
  network: { collection: 'networks', type: 'Network' },
  range: { collection: 'ranges', type: 'Range' },
  fqdn: { collection: 'fqdns', type: 'FQDN' },
} as const;
export type NetworkObjectType = keyof typeof NETWORK_OBJECT_TYPES;
export const NETWORK_OBJECT_TYPE_NAMES = ['host', 'network', 'range', 'fqdn'] as const;

export const GROUP_MEMBER_TYPES = ['Host', 'Network', 'Range', 'FQDN', 'NetworkGroup'] as const;
export const DNS_RESOLUTIONS = ['IPV4_ONLY', 'IPV6_ONLY', 'IPV4_AND_IPV6'] as const;
export const DEFAULT_DNS_RESOLUTION = 'IPV4_AND_IPV6';
export const RULE_ACTIONS = [
  'ALLOW',
  'TRUST',
  'BLOCK',
  'MONITOR',
  'BLOCK_RESET',
  'BLOCK_INTERACTIVE',
  'BLOCK_RESET_INTERACTIVE',
] as const;
export const RULE_SECTIONS = ['mandatory', 'default'] as const;
