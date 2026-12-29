/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parseSpecText } from '../../../shared/spec/parse_spec_text';
import { isRecord } from '../../../emulator/schema/schema_walk';
import type { EndpointExtractor } from '../extractors';
import { hostOfUrl } from './host_of_url';

/**
 * The global API host of a Google discovery document (its `rootUrl`). Regional (`rep`) and mTLS
 * endpoints are alternatives to it, not hosts the connector must declare.
 */
export const googleDiscoveryRoot: EndpointExtractor = (text) => {
  let document: unknown;
  try {
    document = parseSpecText(text);
  } catch (error) {
    return { error: `The document didn't parse: ${(error as Error).message}` };
  }
  const host =
    isRecord(document) && typeof document.rootUrl === 'string'
      ? hostOfUrl(document.rootUrl)
      : undefined;
  return host ? { hosts: [{ key: host, host }] } : { error: 'The document has no rootUrl host.' };
};
