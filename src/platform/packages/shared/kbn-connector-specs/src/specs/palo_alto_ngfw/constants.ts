/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Kibana connector type id. */
export const PALO_ALTO_NGFW_CONNECTOR_TYPE_ID = '.palo_alto_ngfw';

/** The XML API endpoint, below the configured management URL. */
export const API_PATH = '/api/';

/** Every PAN-OS device addresses its own configuration under this device entry. */
export const DEVICE_XPATH = "/config/devices/entry[@name='localhost.localdomain']";
export const SHARED_XPATH = '/config/shared';
export const PREDEFINED_APPLICATION_XPATH = '/config/predefined/application';

export const DEFAULT_VSYS = 'vsys1';

/*
 * Input-size caps. PAN-OS validates names and values itself; these bound what one call may
 * send. The vendor-stated ranges are the tag timeout and the IP protocol number.
 */
export const MAX_NAME = 256;
/** Longest address object value: an fqdn can be a full DNS name of 255 characters. */
export const MAX_ADDRESS = 255;
/** Longest text of one IPv6 address (IPv4-mapped form) and of an IPv6 CIDR. */
export const MAX_IP = 45;
export const MAX_IP_CIDR = 49;
export const MAX_URL = 2048;
/** PAN-OS 11.2 refuses a custom URL category entry or an external dynamic list URL over 255 characters. */
export const MAX_URL_ENTRY = 255;
/** PAN-OS 11.2 refuses a predefined-ip list name (the url of a predefined-ip list) over 31 characters. */
export const MAX_PREDEFINED_LIST = 31;
export const MAX_TEXT = 4096;
export const MAX_ITEMS = 1000;
export const MAX_JOB_ID = 20;
/** 30 days, the longest registration timeout the User-ID API accepts. */
export const MAX_TAG_TIMEOUT = 2_592_000;
/**
 * Most traffic logs one queryTrafficLogs call asks for: one log is about 3.6 KB of XML on PAN-OS
 * 11.2, so the default of 10 keeps an agent tool result small and 50 logs stay well below the
 * 1 MiB response limit of the Kibana actions client.
 */
export const MAX_NLOGS = 50;
export const DEFAULT_NLOGS = 10;
export const MAX_SKIP = 2_147_483_647;
/**
 * Entries a list action returns when the caller sends no limit; the most it returns is MAX_ITEMS.
 * One rule is about 0.6 KB, so 25 entries keep an agent tool result small.
 */
export const DEFAULT_LIST_LIMIT = 25;
/**
 * Most registrations one listRegisteredIps or listRegisteredUsers call returns: PAN-OS answers at
 * most about 500 at a time, and one more than the limit is needed, to tell whether more follow.
 */
export const MAX_REGISTRATIONS = 499;
/**
 * Most applications one listApplications call returns: a predefined application is about 2.5 KB of
 * XML, so 200 stay well below the 1 MiB response limit of the Kibana actions client.
 */
export const MAX_APPLICATIONS = 200;
/** Applications listApplications returns when the caller sends no limit, to keep an agent tool result small. */
export const DEFAULT_APPLICATIONS = 10;

/** PAN-OS response codes that mean the object named by the request does not exist. */
export const NOT_FOUND_CODES = ['7', '13'];
/** Response code of an operation that is not possible, such as a move to where the rule already is. */
export const NOT_POSSIBLE_CODE = '14';

export const ADDRESS_TYPES = ['ip-netmask', 'ip-range', 'ip-wildcard', 'fqdn'] as const;
export const EDL_TYPES = ['ip', 'domain', 'url', 'predefined-ip'] as const;
/** Refresh intervals the connector can build; daily, weekly and monthly also need a time and day. */
export const EDL_INTERVALS = ['five-minute', 'hourly'] as const;
export const RULE_ACTIONS = [
  'allow',
  'deny',
  'drop',
  'reset-client',
  'reset-server',
  'reset-both',
] as const;
export const RULEBASES = ['pre', 'post'] as const;
/** Rule fields editRule can change; the list fields hold <member> elements. */
export const RULE_LIST_FIELDS = [
  'source',
  'destination',
  'application',
  'service',
  'category',
  'from',
  'to',
] as const;
export const RULE_SCALAR_FIELDS = ['disabled', 'action', 'description'] as const;

/** Prefix of the address object blockIp creates when no objectName is given. */
export const BLOCK_OBJECT_PREFIX = 'blk-';
