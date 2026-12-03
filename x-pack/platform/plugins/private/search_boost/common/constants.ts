/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const SEARCH_BOOST_APP_ID = 'search_boost';

export const PROFILES_API_PATH = '/internal/search_boost/profiles';

export const RULES_API_PATH = '/internal/search_boost/rules';

export const TARGETS_API_PATH = '/internal/search_boost/targets';

export const BOOST_LIMITS_API_PATH = '/internal/search_boost/boost_limits';

export const getProfileApiPath = (profileName: string): string =>
  `${PROFILES_API_PATH}/${encodeURIComponent(profileName)}`;

export const getRuleApiPath = (ruleName: string): string =>
  `${RULES_API_PATH}/${encodeURIComponent(ruleName)}`;
