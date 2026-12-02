/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const SEARCH_BOOST_APP_ID = 'search_boost';

export const PROFILES_API_PATH = '/internal/search_boost/profiles';

export const RULES_API_PATH = '/internal/search_boost/rules';

// The routes of one rule or profile, which the server registers and the paths below fill in.
export const RULE_API_ROUTE = `${RULES_API_PATH}/{name}`;

export const PROFILE_API_ROUTE = `${PROFILES_API_PATH}/{name}`;

export const RULE_FALLBACKS_API_ROUTE = `${RULE_API_ROUTE}/fallbacks`;

export const PROFILE_DELETED_RULES_API_ROUTE = `${PROFILE_API_ROUTE}/deleted_rules`;

const withName = (route: string, name: string) =>
  route.replace('{name}', () => encodeURIComponent(name));

export const getRuleApiPath = (name: string) => withName(RULE_API_ROUTE, name);

export const getProfileApiPath = (name: string) => withName(PROFILE_API_ROUTE, name);

export const getRuleFallbacksApiPath = (name: string) => withName(RULE_FALLBACKS_API_ROUTE, name);

export const getProfileDeletedRulesApiPath = (name: string) =>
  withName(PROFILE_DELETED_RULES_API_ROUTE, name);
