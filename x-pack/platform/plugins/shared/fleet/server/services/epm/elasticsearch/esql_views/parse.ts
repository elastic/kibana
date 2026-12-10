/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';

/**
 * Parses an ES|QL view asset the way the installer does, so that anything that needs to know
 * which view a package will write (such as the upload preflight) reads the same name.
 */
export function parseEsqlViewAsset(
  path: string,
  content: string
): { name: string; query: string } {
  const data = path.endsWith('.yml') ? parse(content) : JSON.parse(content);

  return { name: data.name, query: data.query };
}
