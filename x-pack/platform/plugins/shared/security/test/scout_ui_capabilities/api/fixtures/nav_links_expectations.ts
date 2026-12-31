/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScenarioId } from './roles';
import type { BaseReadActions, NavLinksBuilder } from '../../../scout_ui_capabilities_common';

type NavLinksExpectationFactory = (context: {
  builder: NavLinksBuilder;
  baseReadActions: BaseReadActions;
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
 * Read-only users get the apps whose `ui:navLinks/<app>` action the base `read` privilege grants,
 * as Kibana resolves it, plus stack management. Kibana applies its own rules when it resolves the
 * privilege (hidden features, sub-feature privileges included in `read`, composed privileges), so
 * features that other teams add or change are covered without naming them here, and without
 * repeating those rules. This checks that the capabilities follow the privileges. How the base
 * privilege is composed is covered by the tests of the authorization code.
 */
const readOnlyFrom =
  (source: keyof BaseReadActions): NavLinksExpectationFactory =>
  ({ builder, baseReadActions }) =>
    builder.onlyApps([
      ...Object.keys(builder.all()).filter((app) =>
        baseReadActions[source].has(`ui:navLinks/${app}`)
      ),
      'kibana:stack_management',
    ]);
// `read` at all spaces, and `read` at one space.
const READ_ONLY_GLOBAL = readOnlyFrom('global');
const READ_ONLY_SPACE = readOnlyFrom('space');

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
  'dual_privileges_read at everything_space': READ_ONLY_GLOBAL,
  'dual_privileges_read at nothing_space': MANAGEMENT_ONLY,
  'global_all at everything_space': ALL_EXCEPT_MONITORING,
  'global_all at nothing_space': MANAGEMENT_ONLY,
  'global_read at everything_space': READ_ONLY_GLOBAL,
  'global_read at nothing_space': MANAGEMENT_ONLY,
  'foo_all at everything_space': FOO_ONLY,
  'foo_all at nothing_space': MANAGEMENT_ONLY,
  'foo_read at everything_space': FOO_ONLY,
  'foo_read at nothing_space': MANAGEMENT_ONLY,
  'everything_space_all at everything_space': ALL_EXCEPT_MONITORING,
  'everything_space_all at nothing_space': MANAGEMENT_ONLY,
  'everything_space_read at everything_space': READ_ONLY_SPACE,
  'everything_space_read at nothing_space': MANAGEMENT_ONLY,
  'nothing_space_all at everything_space': MANAGEMENT_ONLY,
  'nothing_space_all at nothing_space': MANAGEMENT_ONLY,
  'nothing_space_read at everything_space': MANAGEMENT_ONLY,
  'nothing_space_read at nothing_space': MANAGEMENT_ONLY,
};
