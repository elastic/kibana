/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Code shared by the UI capabilities suites that run with Elasticsearch security enabled
 * (`scout_ui_capabilities`) and disabled (`scout_ui_capabilities_spaces_only`). It lives outside
 * both Scout roots so neither depends on the other.
 */
export { ES_FEATURES, getExpectedCatalogue } from './catalogue';
export type {
  Feature,
  FooCapabilities,
  RolesCapabilities,
  UiCapabilitiesResponse,
} from './constants';
export {
  type BaseReadActions,
  getApplications,
  getBaseReadActions,
  getCapabilitiesPath,
  getCapabilitiesRequestOptions,
  getFeatures,
} from './helpers';
export {
  createNavLinksBuilder,
  type FeatureSelector,
  type NavLinksBuilder,
} from './nav_links_builder';
