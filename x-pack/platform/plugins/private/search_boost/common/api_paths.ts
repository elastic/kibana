/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { PROFILES_API_PATH, RULES_API_PATH } from './constants';

// The routes of one rule or profile, which the server registers and the paths below fill in.
export const RULE_API_ROUTE = `${RULES_API_PATH}/{name}`;

export const PROFILE_API_ROUTE = `${PROFILES_API_PATH}/{name}`;

export const RULE_FALLBACKS_API_ROUTE = `${RULE_API_ROUTE}/fallbacks`;

/** Changes the boost profile of a default rule, the only setting of it that can change. */
export const DEFAULT_RULE_PROFILE_API_ROUTE = `${RULE_API_ROUTE}/boost_profile`;

export const PROFILE_DELETED_RULES_API_ROUTE = `${PROFILE_API_ROUTE}/deleted_rules`;

const withName = (route: string, name: string) =>
  route.replace('{name}', () => encodeURIComponent(name));

export const getRuleApiPath = (name: string) => withName(RULE_API_ROUTE, name);

export const getProfileApiPath = (name: string) => withName(PROFILE_API_ROUTE, name);

export const getRuleFallbacksApiPath = (name: string) => withName(RULE_FALLBACKS_API_ROUTE, name);

export const getDefaultRuleProfileApiPath = (name: string) =>
  withName(DEFAULT_RULE_PROFILE_API_ROUTE, name);

export const getProfileDeletedRulesApiPath = (name: string) =>
  withName(PROFILE_DELETED_RULES_API_ROUTE, name);
