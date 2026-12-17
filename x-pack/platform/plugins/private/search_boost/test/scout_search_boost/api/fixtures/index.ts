/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  BOOST_LIMITS_API_PATH,
  PROFILE_FIELD_ACCESS_API_PATH,
  PROFILES_API_PATH,
  RULES_API_PATH,
  SIMULATE_API_PATH,
  TARGETS_API_PATH,
} from '../../../../common/constants';
import {
  getDefaultRuleProfileApiPath,
  getProfileApiPath,
  getProfileDeletedRulesApiPath,
  getRuleApiPath,
  getRuleFallbacksApiPath,
} from '../../../../common/api_paths';

export { apiTest } from '@kbn/scout';

// `apiClient` expects a path relative to the Kibana base URL (no leading slash).
const toRelativePath = (path: string) => path.replace(/^\//, '');

export const PROFILES_PATH = toRelativePath(PROFILES_API_PATH);
export const RULES_PATH = toRelativePath(RULES_API_PATH);
export const TARGETS_PATH = toRelativePath(TARGETS_API_PATH);
export const BOOST_LIMITS_PATH = toRelativePath(BOOST_LIMITS_API_PATH);
export const PROFILE_FIELD_ACCESS_PATH = toRelativePath(PROFILE_FIELD_ACCESS_API_PATH);
export const SIMULATE_PATH = toRelativePath(SIMULATE_API_PATH);
export const getRulePath = (name: string) => toRelativePath(getRuleApiPath(name));
export const getProfilePath = (name: string) => toRelativePath(getProfileApiPath(name));
export const getDefaultRuleProfilePath = (name: string) =>
  toRelativePath(getDefaultRuleProfileApiPath(name));
export const getRuleFallbacksPath = (name: string) => toRelativePath(getRuleFallbacksApiPath(name));
export const getProfileDeletedRulesPath = (name: string) =>
  toRelativePath(getProfileDeletedRulesApiPath(name));

export const COMMON_HEADERS = {
  'kbn-xsrf': 'some-xsrf-token',
  'x-elastic-internal-origin': 'kibana',
};
