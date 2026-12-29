/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const F5_BIG_IP_CONNECTOR_TYPE_ID = '.f5_big_ip';

export const DEFAULT_PARTITION = 'Common';

/** Page size sent as $top when the caller sets none, and the largest one accepted. */
export const PAGE_SIZE_DEFAULT = 100;
export const PAGE_SIZE_MAX = 1000;
export const SKIP_MAX = 1_000_000;

export const LOGIN_PATH = '/mgmt/shared/authn/login';
export const TOKENS_PATH = '/mgmt/shared/authz/tokens';
export const TOKEN_HEADER = 'X-F5-Auth-Token';
/** The BIG-IP login provider of local and remote (LDAP, RADIUS, TACACS+) users. */
export const LOGIN_PROVIDER = 'tmos';
/** How long the shared token is reused; BIG-IP ends a token after 20 minutes. */
export const SESSION_LIFETIME_SEC = 15 * 60;

export const ADDRESS_LIST_PATH = '/mgmt/tm/security/firewall/address-list';
export const FIREWALL_POLICY_PATH = '/mgmt/tm/security/firewall/policy';
export const DEVICE_PATH = '/mgmt/tm/cm/device';
export const POOL_PATH = '/mgmt/tm/ltm/pool';
export const ASM_POLICIES_PATH = '/mgmt/tm/asm/policies';
export const ASM_APPLY_POLICY_PATH = '/mgmt/tm/asm/tasks/apply-policy';

export const DEVICE_FIELDS =
  'name,hostname,version,build,platformId,marketingName,edition,failoverState';
export const ASM_POLICY_FIELDS = 'id,name,fullPath,active,enforcementMode,type,virtualServers';

export const BLOCK_REQUESTS = ['policy-default', 'always', 'never'] as const;
