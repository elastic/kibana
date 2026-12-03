/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  BOOST_LIMITS_API_PATH,
  PROFILES_API_PATH,
  RULES_API_PATH,
  TARGETS_API_PATH,
  getProfileApiPath,
  getRuleApiPath,
} from '../../../../common/constants';

export { apiTest } from '@kbn/scout';

// `apiClient` expects a path relative to the Kibana base URL (no leading slash).
const toClientPath = (path: string) => path.replace(/^\//, '');

export const PROFILES_PATH = toClientPath(PROFILES_API_PATH);
export const RULES_PATH = toClientPath(RULES_API_PATH);
export const TARGETS_PATH = toClientPath(TARGETS_API_PATH);
export const BOOST_LIMITS_PATH = toClientPath(BOOST_LIMITS_API_PATH);

export const getProfilePath = (name: string) => toClientPath(getProfileApiPath(name));
export const getRulePath = (name: string) => toClientPath(getRuleApiPath(name));

export const COMMON_HEADERS = {
  'kbn-xsrf': 'some-xsrf-token',
  'x-elastic-internal-origin': 'kibana',
};
