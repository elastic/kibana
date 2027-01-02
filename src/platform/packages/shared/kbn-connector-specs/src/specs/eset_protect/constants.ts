/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** The regions of ESET PROTECT, as they appear in every host name of ESET Connect. */
export const REGIONS = ['eu', 'de', 'us', 'jpn', 'ca'] as const;
export const DEFAULT_REGION = 'eu';

export const tokenUrlOf = (region: string): string =>
  `https://${region}.business-account.iam.eset.systems/oauth/token`;

export const TOKEN_URLS = REGIONS.map(tokenUrlOf);
