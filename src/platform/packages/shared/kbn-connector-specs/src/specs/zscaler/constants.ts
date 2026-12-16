/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const ZSCALER_CONNECTOR_TYPE_ID = '.zscaler';

/** Zscaler clouds: the OneAPI host of each, and the Authentication Service login domain. */
export const CLOUDS = {
  production: { apiHost: 'api.zsapi.net', loginDomain: 'zslogin.net' },
  beta: { apiHost: 'api.beta.zsapi.net', loginDomain: 'zsloginbeta.net' },
} as const;
export type Cloud = keyof typeof CLOUDS;
export const CLOUD_IDS = Object.keys(CLOUDS) as [Cloud, ...Cloud[]];
export const DEFAULT_CLOUD: Cloud = 'production';

/** Base path of the ZIA API on OneAPI. */
export const ZIA_PATH = '/zia/api/v1';

/** Path of the Authentication Service token endpoint. */
export const TOKEN_PATH = '/oauth2/v1/token';

/** Audience that Zscaler documents for OneAPI token requests. */
export const ZSCALER_AUDIENCE = 'https://api.zscaler.com';

/** Schema bound for the list edit inputs: the documented capacity of 25,000 custom URLs and IPs. */
export const MAX_LIST_ENTRIES = 25000;

/** URLs per URL lookup request (documented). */
export const MAX_LOOKUP_URLS = 100;

/** Longest URL ZIA accepts (documented). */
export const MAX_URL_LENGTH = 1024;
