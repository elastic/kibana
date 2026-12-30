/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';

// Well above what vendor specs use (Datadog's, the only one with aliases, is within yaml's
// default of 100), but bounded, so a spec can't expand aliases until the process runs out of memory.
const MAX_ALIAS_COUNT = 10_000;

/**
 * Parses a spec served as JSON or YAML. YAML is parsed leniently, since vendor specs break the
 * strict rules (Zendesk's has duplicate keys).
 */
export const parseSpecText = (text: string): unknown => {
  const trimmed = text.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return JSON.parse(trimmed);
  }
  return parse(text, { uniqueKeys: false, strict: false, maxAliasCount: MAX_ALIAS_COUNT });
};
