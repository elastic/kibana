/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { defineEndpoints, serverUrl } from '../../endpoints/resolve_endpoints';
import endpointsJson from './endpoints.json';

export const ENDPOINTS = defineEndpoints(endpointsJson);

export const ZSCALER_CONNECTOR_TYPE_ID = '.zscaler';

/** Base path of the ZIA API on OneAPI. */
export const ZIA_PATH = '/zia/api/v1';

/** Path of the Authentication Service token endpoint. */
export const TOKEN_PATH = '/oauth2/v1/token';

/** Audience that Zscaler documents for OneAPI token requests. */
export const ZSCALER_AUDIENCE = serverUrl(ENDPOINTS, 'audience');

/** Schema bound for the list edit inputs: the documented capacity of 25,000 custom URLs and IPs. */
export const MAX_LIST_ENTRIES = 25000;

/** URLs per URL lookup request (documented). */
export const MAX_LOOKUP_URLS = 100;

/** Longest URL ZIA accepts (documented). */
export const MAX_URL_LENGTH = 1024;
