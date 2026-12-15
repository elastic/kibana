/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExpectationMatcher } from './matchers';
import { getReadRestrictedApps } from './read_restricted';
import type { ScenarioId } from './roles';
import type { Feature, NavLinksBuilder } from '../../../scout_ui_capabilities_common';

interface NavLinksExpectation {
  matcher: ExpectationMatcher;
  links: Record<string, boolean>;
}

type NavLinksExpectationFactory = (context: {
  builder: NavLinksBuilder;
  features: Feature[];
}) => NavLinksExpectation;

/** The whole `navLinks` map is known. */
const exact =
  (build: (builder: NavLinksBuilder) => Record<string, boolean>): NavLinksExpectationFactory =>
  ({ builder }) => ({ matcher: 'toStrictEqual', links: build(builder) });

const ALL = exact((builder) => builder.all());
const ALL_EXCEPT_MONITORING = exact((builder) => builder.except('monitoring'));
const FOO_ONLY = exact((builder) => builder.only('kibana', 'foo', 'management'));
// The nothing_space has no features enabled, so even users with privileges only get management.
// Users without privileges at the space they query get management too.
const MANAGEMENT_ONLY = exact((builder) => builder.only('management'));

/**
 * Read-only users get most features, but which ones is decided by other teams' features (some can't
 * be granted read-only at all, others need cluster privileges), so only what this suite owns is
 * asserted: the apps of `foo`, `kibana` and `management` are reachable, and the apps only
 * read-restricted features provide are not.
 */
const READ_ONLY: NavLinksExpectationFactory = ({ builder, features }) => ({
  matcher: 'toMatchObject',
  links: {
    ...Object.fromEntries(
      Object.entries(builder.only('kibana', 'foo', 'management')).filter(([, enabled]) => enabled)
    ),
    ...Object.fromEntries(getReadRestrictedApps(features).map((app) => [app, false])),
  },
});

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
