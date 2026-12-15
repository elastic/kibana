/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExpectationMatcher } from './matchers';
import { getReadRestrictedCatalogue } from './read_restricted';
import type { ScenarioId } from './roles';
import {
  ES_FEATURES,
  type Feature,
  getExpectedCatalogue,
} from '../../../scout_ui_capabilities_common';

interface CatalogueExpectation {
  matcher: ExpectationMatcher;
  getExpected: (catalogue: Record<string, boolean>) => Record<string, boolean>;
}

type CatalogueExpectationFactory = (context: { features: Feature[] }) => CatalogueExpectation;

/** Every entry the API returned is expected to be enabled or not, according to `isEnabled`. */
const exact =
  (isEnabled: (catalogueId: string) => boolean): CatalogueExpectationFactory =>
  () => ({
    matcher: 'toStrictEqual',
    getExpected: (catalogue) => getExpectedCatalogue(catalogue, isEnabled),
  });

const ALL_ENABLED = exact(() => true);
const NONE_ENABLED = exact(() => false);
const allExcept = (...catalogueIds: string[]) =>
  exact((catalogueId) => !catalogueIds.includes(catalogueId));
const onlyEnabled = (...catalogueIds: string[]) =>
  exact((catalogueId) => catalogueIds.includes(catalogueId));

// Everything except monitoring and the Elasticsearch features.
const GLOBAL_ALL = allExcept('monitoring', ...ES_FEATURES);
const FOO_ONLY = onlyEnabled('foo');
// The nothing_space has no Kibana features enabled. Spaces management stays enabled for users with
// global privileges.
const NOTHING_SPACE_GLOBAL_ALL = onlyEnabled('spaces');

/**
 * Read-only users get most features, but which ones is decided by other teams' features (some can't
 * be granted read-only at all, others need cluster privileges), so only what this suite owns is
 * asserted: `foo` is reachable, and the entries only read-restricted features provide, spaces
 * management and the Elasticsearch features are not.
 */
const READ_ONLY: CatalogueExpectationFactory = ({ features }) => ({
  matcher: 'toMatchObject',
  // Like the other expectations, only the entries the API returned are asserted: an entry it
  // doesn't return (for example \`reporting\`, which depends on the license) isn't reachable either.
  getExpected: (catalogue) => ({
    foo: true,
    ...Object.fromEntries(
      [...getReadRestrictedCatalogue(features), 'spaces', ...ES_FEATURES]
        .filter((id) => id in catalogue)
        .map((id) => [id, false])
    ),
  }),
});

/** A `Record` over every scenario id, so adding a user or space fails to compile until covered. */
export const CATALOGUE_EXPECTATIONS: Record<ScenarioId, CatalogueExpectationFactory> = {
  'no_kibana_privileges at everything_space': NONE_ENABLED,
  'no_kibana_privileges at nothing_space': NONE_ENABLED,
  'superuser at everything_space': ALL_ENABLED,
  // Elasticsearch features can't be disabled at the space level, so they stay enabled for users
  // with the cluster privileges.
  'superuser at nothing_space': onlyEnabled('spaces', ...ES_FEATURES),
  'legacy_all at everything_space': NONE_ENABLED,
  'legacy_all at nothing_space': NONE_ENABLED,
  'dual_privileges_all at everything_space': GLOBAL_ALL,
  'dual_privileges_all at nothing_space': NOTHING_SPACE_GLOBAL_ALL,
  'dual_privileges_read at everything_space': READ_ONLY,
  'dual_privileges_read at nothing_space': NONE_ENABLED,
  'global_all at everything_space': GLOBAL_ALL,
  'global_all at nothing_space': NOTHING_SPACE_GLOBAL_ALL,
  'global_read at everything_space': READ_ONLY,
  'global_read at nothing_space': NONE_ENABLED,
  'foo_all at everything_space': FOO_ONLY,
  'foo_all at nothing_space': NONE_ENABLED,
  'foo_read at everything_space': FOO_ONLY,
  'foo_read at nothing_space': NONE_ENABLED,
  // Everything except spaces, monitoring and the Elasticsearch features: all "proper" Kibana features.
  'everything_space_all at everything_space': allExcept('monitoring', 'spaces', ...ES_FEATURES),
  'everything_space_all at nothing_space': NONE_ENABLED,
  'everything_space_read at everything_space': READ_ONLY,
  'everything_space_read at nothing_space': NONE_ENABLED,
  'nothing_space_all at everything_space': NONE_ENABLED,
  'nothing_space_all at nothing_space': NONE_ENABLED,
  'nothing_space_read at everything_space': NONE_ENABLED,
  'nothing_space_read at nothing_space': NONE_ENABLED,
};
