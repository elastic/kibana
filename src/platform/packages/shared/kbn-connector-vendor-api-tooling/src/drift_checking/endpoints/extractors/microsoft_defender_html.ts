/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { EndpointExtractor } from '../extractors';

const DEFENDER_API_HOST = /\b(?:[a-z]{2,3}\.)?api\.security\.microsoft\.com\b/gi;

const keyOf = (host: string): string => {
  const [region] = host.split('.api.');
  return region === 'api' || host.startsWith('api.') ? 'commercial' : `commercial-${region}`;
};

/**
 * The "Supported Microsoft Defender for Endpoint APIs" page: the global API host and the regional
 * hosts it lists in a tip, each of the form `[<region>.]api.security.microsoft.com`. A host is named
 * as the connector names its cloud: `commercial`, or `commercial-<region>`.
 */
export const microsoftDefenderHtml: EndpointExtractor = (html) => {
  const found = new Set([...html.matchAll(DEFENDER_API_HOST)].map(([host]) => host.toLowerCase()));
  return found.size > 0
    ? { hosts: [...found].map((host) => ({ key: keyOf(host), host })) }
    : { error: 'No api.security.microsoft.com host was found on the page.' };
};
