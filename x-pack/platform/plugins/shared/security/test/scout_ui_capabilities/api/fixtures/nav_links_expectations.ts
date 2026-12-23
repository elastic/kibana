/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getReadGrantedApps } from './read_granted';
import type { ScenarioId } from './roles';
import type { Feature, NavLinksBuilder } from '../../../scout_ui_capabilities_common';

type NavLinksExpectationFactory = (context: {
  builder: NavLinksBuilder;
  features: Feature[];
}) => Record<string, boolean>;

const ALL: NavLinksExpectationFactory = ({ builder }) => builder.all();
const ALL_EXCEPT_MONITORING: NavLinksExpectationFactory = ({ builder }) =>
  builder.except('monitoring');
const FOO_ONLY: NavLinksExpectationFactory = ({ builder }) =>
  builder.only('kibana', 'foo', 'management');
// The nothing_space has no features enabled, so even users with privileges only get management.
// Users without privileges at the space they query get management too.
const MANAGEMENT_ONLY: NavLinksExpectationFactory = ({ builder }) => builder.only('management');

/**
 * Read-only users get the apps that the `read` privilege of each feature lists, plus stack
 * management. The lists come from `GET /api/features`, so features other teams add or change are
 * covered without naming them here. This fails if a read-only user gets an app that no `read`
 * privilege lists, or loses one that a `read` privilege lists.
 */
const READ_ONLY: NavLinksExpectationFactory = ({ builder, features }) =>
  builder.onlyApps([...getReadGrantedApps(features), 'kibana:stack_management']);

/** A `Record` over every scenario id, so adding a user or space fails to compile until covered. */
export const NAV_LINKS_EXPECTATIONS: Record<ScenarioId, NavLinksExpectationFactory> = {
  'no_kibana_privileges at everything_space': MANAGEMENT_ONLY,
  'no_kibana_privileges at nothing_space': MANAGEMENT_ONLY,
  'superuser at everything_space': ALL,
  'superuser at nothing_space': MANAGEMENT_ONLY,
  'legacy_all at everything_space': MANAGEMENT_ONLY,
  'legacy_all at nothing_space': MANAGEMENT_ONLY,
  'dual_privileges_all at everything_space': ALL_EXCEPT_MONITORING,
  'dual_privileges_all at nothing_space': MANAGEMENT_ONLY,
  'dual_privileges_read at everything_space': READ_ONLY,
  'dual_privileges_read at nothing_space': MANAGEMENT_ONLY,
  'global_all at everything_space': ALL_EXCEPT_MONITORING,
  'global_all at nothing_space': MANAGEMENT_ONLY,
  'global_read at everything_space': READ_ONLY,
  'global_read at nothing_space': MANAGEMENT_ONLY,
  'foo_all at everything_space': FOO_ONLY,
  'foo_all at nothing_space': MANAGEMENT_ONLY,
  'foo_read at everything_space': FOO_ONLY,
  'foo_read at nothing_space': MANAGEMENT_ONLY,
  'everything_space_all at everything_space': ALL_EXCEPT_MONITORING,
  'everything_space_all at nothing_space': MANAGEMENT_ONLY,
  'everything_space_read at everything_space': READ_ONLY,
  'everything_space_read at nothing_space': MANAGEMENT_ONLY,
  'nothing_space_all at everything_space': MANAGEMENT_ONLY,
  'nothing_space_all at nothing_space': MANAGEMENT_ONLY,
  'nothing_space_read at everything_space': MANAGEMENT_ONLY,
  'nothing_space_read at nothing_space': MANAGEMENT_ONLY,
};
