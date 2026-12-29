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

/** The `host` of a Swagger 2 document, when it is served over https; a templated host is skipped. */
export const swagger2Host: EndpointExtractor = (text) => {
  let document: unknown;
  try {
    document = parseSpecText(text);
  } catch (error) {
    return { error: `The document didn't parse: ${(error as Error).message}` };
  }
  if (!isRecord(document) || typeof document.host !== 'string') {
    return { error: 'The document names no host.' };
  }
  const { schemes } = document;
  if (Array.isArray(schemes) && !schemes.includes('https')) {
    return { error: 'The document is not served over https.' };
  }
  const host = hostOfUrl(`https://${document.host}`);
  return host ? { hosts: [{ key: host, host }] } : { error: 'The document names no fixed host.' };
};
