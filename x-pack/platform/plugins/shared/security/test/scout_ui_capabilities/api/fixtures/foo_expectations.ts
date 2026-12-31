/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FooCapabilities } from './constants';
import type { ScenarioId } from './roles';

// These users have a read/write view.
const READ_WRITE: FooCapabilities = { create: true, edit: true, delete: true, show: true };
// These users have a read only view.
const READ_ONLY: FooCapabilities = { create: false, edit: false, delete: false, show: true };
// The nothing_space has no features enabled, so even users with privileges to perform these
// actions can't. Users without privileges at the space they query get no access either.
const NONE: FooCapabilities = { create: false, edit: false, delete: false, show: false };

/** A `Record` over every scenario id, so adding a user or space fails to compile until covered. */
export const FOO_EXPECTATIONS: Record<ScenarioId, FooCapabilities> = {
  'no_kibana_privileges at everything_space': NONE,
  'no_kibana_privileges at nothing_space': NONE,
  'superuser at everything_space': READ_WRITE,
  'superuser at nothing_space': NONE,
  'legacy_all at everything_space': NONE,
  'legacy_all at nothing_space': NONE,
  'dual_privileges_all at everything_space': READ_WRITE,
  'dual_privileges_all at nothing_space': NONE,
  'dual_privileges_read at everything_space': READ_ONLY,
  'dual_privileges_read at nothing_space': NONE,
  'global_all at everything_space': READ_WRITE,
  'global_all at nothing_space': NONE,
  'global_read at everything_space': READ_ONLY,
  'global_read at nothing_space': NONE,
  'foo_all at everything_space': READ_WRITE,
  'foo_all at nothing_space': NONE,
  'foo_read at everything_space': READ_ONLY,
  'foo_read at nothing_space': NONE,
  'everything_space_all at everything_space': READ_WRITE,
  'everything_space_all at nothing_space': NONE,
  'everything_space_read at everything_space': READ_ONLY,
  'everything_space_read at nothing_space': NONE,
  'nothing_space_all at everything_space': NONE,
  'nothing_space_all at nothing_space': NONE,
  'nothing_space_read at everything_space': NONE,
  'nothing_space_read at nothing_space': NONE,
};
