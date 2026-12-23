/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScenarioId } from './roles';
import { type BaseReadActions, ES_FEATURES } from '../../../scout_ui_capabilities_common';

/** Whether the given catalogue entry is expected to be enabled. */
type CatalogueExpectation = (catalogueId: string) => boolean;

type CatalogueExpectationFactory = (context: {
  baseReadActions: BaseReadActions;
}) => CatalogueExpectation;

const ALL_ENABLED: CatalogueExpectationFactory = () => () => true;
const NONE_ENABLED: CatalogueExpectationFactory = () => () => false;
const allExcept =
  (...catalogueIds: string[]): CatalogueExpectationFactory =>
  () =>
  (catalogueId) =>
    !catalogueIds.includes(catalogueId);
const onlyEnabled =
  (...catalogueIds: string[]): CatalogueExpectationFactory =>
  () =>
  (catalogueId) =>
    catalogueIds.includes(catalogueId);

// Everything except monitoring and the Elasticsearch features.
const GLOBAL_ALL = allExcept('monitoring', ...ES_FEATURES);
const FOO_ONLY = onlyEnabled('foo');
// The nothing_space has no Kibana features enabled. Spaces management stays enabled for users with
// global privileges.
const NOTHING_SPACE_GLOBAL_ALL = onlyEnabled('spaces');

/**
 * Read-only users get the catalogue entries whose `ui:catalogue/<id>` action the base `read`
 * privilege grants, as Kibana resolves it. Kibana applies its own rules when it resolves the
 * privilege, so features that other teams add or change are covered without naming them here, and
 * without repeating those rules. Spaces management and the Elasticsearch features are not granted
 * by `read`, so they stay disabled.
 */
const readOnlyFrom =
  (source: keyof BaseReadActions): CatalogueExpectationFactory =>
  ({ baseReadActions }) =>
  (catalogueId) =>
    baseReadActions[source].has(`ui:catalogue/${catalogueId}`);
// `read` at all spaces, and `read` at one space.
const READ_ONLY_GLOBAL = readOnlyFrom('global');
const READ_ONLY_SPACE = readOnlyFrom('space');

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
  'dual_privileges_read at everything_space': READ_ONLY_GLOBAL,
  'dual_privileges_read at nothing_space': NONE_ENABLED,
  'global_all at everything_space': GLOBAL_ALL,
  'global_all at nothing_space': NOTHING_SPACE_GLOBAL_ALL,
  'global_read at everything_space': READ_ONLY_GLOBAL,
  'global_read at nothing_space': NONE_ENABLED,
  'foo_all at everything_space': FOO_ONLY,
  'foo_all at nothing_space': NONE_ENABLED,
  'foo_read at everything_space': FOO_ONLY,
  'foo_read at nothing_space': NONE_ENABLED,
  // Everything except spaces, monitoring and the Elasticsearch features: all "proper" Kibana features.
  'everything_space_all at everything_space': allExcept('monitoring', 'spaces', ...ES_FEATURES),
  'everything_space_all at nothing_space': NONE_ENABLED,
  'everything_space_read at everything_space': READ_ONLY_SPACE,
  'everything_space_read at nothing_space': NONE_ENABLED,
  'nothing_space_all at everything_space': NONE_ENABLED,
  'nothing_space_all at nothing_space': NONE_ENABLED,
  'nothing_space_read at everything_space': NONE_ENABLED,
  'nothing_space_read at nothing_space': NONE_ENABLED,
};
