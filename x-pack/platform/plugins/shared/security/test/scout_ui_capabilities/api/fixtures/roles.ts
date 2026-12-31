/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRole } from '@kbn/scout';

import type { SpaceId } from './constants';
import { EVERYTHING_SPACE_ID, NOTHING_SPACE_ID, SPACE_IDS } from './constants';

/**
 * Roles the UI capabilities suites authenticate as. Every role is the subject of the tests, so
 * each keeps its original privilege definition instead of being swapped for a built-in role.
 * `superuser` maps to the built-in `admin` role, which resolves identically to a native superuser.
 * A custom role can't emulate it: it resolves differently for monitoring, advanced settings and
 * several other capabilities.
 *
 * Specs authenticate these roles with `samlAuth.asInteractiveUser` (a session cookie), not with API
 * keys, even though `/api/core/capabilities` is a public API. An API key resolves extra access for
 * roles without Kibana privileges (`no_kibana_privileges`, `legacy_all`), so its capabilities differ
 * from those of the native users the original FTR suite used. A cookie session matches them.
 */
export type ScoutUserRole = KibanaRole | 'admin';

const kibanaPrivilege = (
  base: string[],
  spaces: string[],
  feature: Record<string, string[]> = {}
) => ({ base, feature, spaces });

export const USER_NAMES = [
  'no_kibana_privileges',
  'superuser',
  'legacy_all',
  'dual_privileges_all',
  'dual_privileges_read',
  'global_all',
  'global_read',
  'foo_all',
  'foo_read',
  'everything_space_all',
  'everything_space_read',
  'nothing_space_all',
  'nothing_space_read',
] as const;

export type UserName = (typeof USER_NAMES)[number];

export const USER_ROLES: Record<UserName, ScoutUserRole> = {
  no_kibana_privileges: {
    elasticsearch: { cluster: [], indices: [{ names: ['foo'], privileges: ['all'] }] },
    kibana: [],
  },
  superuser: 'admin',
  legacy_all: {
    elasticsearch: { cluster: [], indices: [{ names: ['.kibana*'], privileges: ['all'] }] },
    kibana: [],
  },
  dual_privileges_all: {
    elasticsearch: { cluster: [], indices: [{ names: ['.kibana*'], privileges: ['all'] }] },
    kibana: [kibanaPrivilege(['all'], ['*'])],
  },
  dual_privileges_read: {
    elasticsearch: { cluster: [], indices: [{ names: ['.kibana*'], privileges: ['read'] }] },
    kibana: [kibanaPrivilege(['read'], ['*'])],
  },
  global_all: {
    elasticsearch: { cluster: [] },
    kibana: [kibanaPrivilege(['all'], ['*'])],
  },
  global_read: {
    elasticsearch: { cluster: [] },
    kibana: [kibanaPrivilege(['read'], ['*'])],
  },
  foo_all: {
    elasticsearch: { cluster: [] },
    kibana: [kibanaPrivilege([], ['*'], { foo: ['all'] })],
  },
  foo_read: {
    elasticsearch: { cluster: [] },
    kibana: [kibanaPrivilege([], ['*'], { foo: ['read'] })],
  },
  everything_space_all: {
    elasticsearch: { cluster: [] },
    kibana: [kibanaPrivilege(['all'], [EVERYTHING_SPACE_ID])],
  },
  everything_space_read: {
    elasticsearch: { cluster: [] },
    kibana: [kibanaPrivilege(['read'], [EVERYTHING_SPACE_ID])],
  },
  nothing_space_all: {
    elasticsearch: { cluster: [] },
    kibana: [kibanaPrivilege(['all'], [NOTHING_SPACE_ID])],
  },
  nothing_space_read: {
    elasticsearch: { cluster: [] },
    kibana: [kibanaPrivilege(['read'], [NOTHING_SPACE_ID])],
  },
};

/** Users that only appear in the role management suite, where the cluster privilege is under test. */
export const READ_SECURITY_ROLE: KibanaRole = {
  elasticsearch: { cluster: ['read_security'], indices: [] },
  kibana: [kibanaPrivilege(['all'], ['*'])],
};

export const MANAGE_SECURITY_ROLE: KibanaRole = {
  elasticsearch: { cluster: ['manage_security'] },
  kibana: [kibanaPrivilege(['all'], ['*'])],
};

export type ScenarioId = `${UserName} at ${SpaceId}`;

const getScenarioId = (user: UserName, space: SpaceId): ScenarioId => `${user} at ${space}`;

/** Every user at both spaces, in the original suite's order. */
export const SCENARIOS: ReadonlyArray<{ id: ScenarioId; user: UserName; space: SpaceId }> =
  USER_NAMES.flatMap((user) =>
    SPACE_IDS.map((space) => ({ id: getScenarioId(user, space), user, space }))
  );
