/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const PINGONE_CONNECTOR_TYPE_ID = '.pingone';
export const VENDOR = 'PingOne';

/** North America, the default region of the PingOne Platform API servers. */
export const DEFAULT_API_URL = 'https://api.pingone.com';

/** The regional PingOne Platform API hosts, from the PingOne API request conventions. */
export const REGION_API_HOSTS: Readonly<Record<string, string>> = {
  'North America': 'api.pingone.com',
  Canada: 'api.pingone.ca',
  'European Union': 'api.pingone.eu',
  Australia: 'api.pingone.com.au',
  Singapore: 'api.pingone.sg',
  'Asia-Pacific': 'api.pingone.asia',
};

export const API_PREFIX = '/v1';

/** Longest wait for one request (capped by the configured Actions timeout). */
export const REQUEST_TIMEOUT_MS = 60_000;

export const UUID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
/** Audit action types, for example USER.ACCESS_ALLOWED. */
export const ACTION_TYPE_PATTERN = /^[A-Z0-9_.]+$/;
/** Session IDs read from PingOne before they are put in a URL path. */
export const SESSION_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

/** Connector input guard for a username or email lookup (not a PingOne limit). */
export const LOOKUP_VALUE_MAX = 256;
export const NEXT_LINK_MAX = 2048;
/** Documented page size range of a user's group memberships. */
export const GROUP_PAGE_MAX = 1000;
/** Bounds an ISO 8601 date-time input. */
export const DATE_TIME_MAX = 40;
export const ACTION_TYPE_MAX = 100;

/** The PingOne permission each action needs, named in 403 errors. */
export const PERMISSIONS: Readonly<Record<string, string>> = {
  test: 'dir:read:user',
  getUser: 'dir:read:user (and dir:read:userPassword for the password state)',
  disableUser: 'dir:update:userEnabled',
  enableUser: 'dir:update:userEnabled',
  listUserSessions: 'authn:read:sessions',
  revokeUserSessions: 'authn:read:sessions and authn:delete:sessions',
  forcePasswordChange: 'dir:forceChange:userPassword',
  unlockUserPassword: 'dir:unlock:userPassword',
  unlockUserAccount: 'dir:unlock:userAccount',
  getUserGroups: 'dir:read:groupMembership',
  addUserToGroup: 'dir:create:groupMembership',
  removeUserFromGroup: 'dir:delete:groupMembership',
  listMfaDevices: 'mfa:read:device',
  deleteMfaDevice: 'mfa:delete:device',
  searchAuditActivities: 'audit_reporting:read:activity',
};

/** Media types that select a PingOne operation on a shared path; sent with an empty body. */
export const MEDIA_TYPES = {
  forceChange: 'application/vnd.pingidentity.password.forceChange',
  passwordUnlock: 'application/vnd.pingidentity.password.unlock',
  accountUnlock: 'application/vnd.pingidentity.account.unlock+json',
} as const;
