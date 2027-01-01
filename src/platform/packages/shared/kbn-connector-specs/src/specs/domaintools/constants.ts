/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const DOMAINTOOLS_CONNECTOR_TYPE_ID = '.domaintools';

/** DomainTools serves every product from one global host. */
export const API_ORIGIN = 'https://api.domaintools.com';

/** Iris Detect risk score bands accepted by risk_score_ranges[]. */
export const RISK_SCORE_RANGES = ['0-0', '1-39', '40-69', '70-99', '100-100'] as const;

/** Iris Investigate search parameters that `irisPivot` can pivot on. */
export const PIVOT_TYPES = [
  'ip',
  'email',
  'ssl_hash',
  'nameserver_host',
  'nameserver_domain',
  'nameserver_ip',
  'registrant_org',
  'mailserver_host',
  'redirect_domain',
] as const;
