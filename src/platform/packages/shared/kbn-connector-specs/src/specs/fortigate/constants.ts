/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Kibana connector type id. */
export const FORTIGATE_CONNECTOR_TYPE_ID = '.fortigate';

/** FortiOS exposes exactly one REST API version. */
export const API_PREFIX = '/api/v2';

/** Prefix of every address object this connector creates, used by the unblock clean-up rule. */
export const MANAGED_ADDRESS_PREFIX = 'kbn-block-';

/** FortiOS object name limit (79), minus the managed prefix. */
export const MAX_OBJECT_NAME = 79;
export const MAX_VDOM_NAME = 31;
export const MAX_FILTER = 256;
export const MAX_COMMENT = 255;
export const MAX_PAGE_SIZE = 1000;
/** Page size a list action asks for when the caller gives no count, so one result stays small. */
export const DEFAULT_LIST_COUNT = 100;
/** Longest IPv4 address in text form: 255.255.255.255. */
export const MAX_IPV4_TEXT = 15;
/** Longest FortiOS "address mask" subnet in text form: 255.255.255.255 255.255.255.255. */
export const MAX_SUBNET_TEXT = 31;
/** Longest fully qualified domain name: 253 characters, the limit the DNS name format allows. */
export const MAX_FQDN = 253;
export const MAX_START = 2_147_483_647;
export const MAX_POLICY_ID = 4_294_967_294;
/** kbn-block-<domain> must stay inside the 79-character object name limit. */
export const MAX_BLOCKED_DOMAIN = MAX_OBJECT_NAME - MANAGED_ADDRESS_PREFIX.length; // 69
/** Largest list a single action may send; one request is made per member. */
export const MAX_MEMBER_BATCH = 100;
/** Largest address list accepted by the quarantine actions. */
export const MAX_IP_BATCH = 100;

/**
 * FortiOS CLI error numbers that reach the REST API in the body's `error` field.
 * Write failures carry one (HTTP 500); read failures do not (HTTP 404 with no code),
 * so a missing object is recognised by the HTTP status (live-confirmed on FortiOS 8.0.2).
 */
export const FORTI_ERROR = {
  /** Entry not found. */
  NOT_FOUND: -3,
  /** Duplicate entry. FortiOS 8.0.2 returns -5; older builds return -15. */
  DUPLICATE: -5,
  DUPLICATE_LEGACY: -15,
  /** Entry is used: another group or policy still references it. */
  IN_USE: -23,
} as const;

/** Message used wherever a quarantine ban result is reported. */
export const BAN_VOLATILITY_NOTE =
  'Quarantine bans are held in the unit memory and are lost on a reboot or upgrade unless banned-ip-persistency is enabled on the unit. An address-group block is configuration and survives a restart.';
