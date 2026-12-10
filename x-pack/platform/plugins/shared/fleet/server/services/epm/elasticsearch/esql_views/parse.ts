/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';

import { PackageInvalidArchiveError } from '../../../../errors';

/**
 * Parses an ES|QL view asset the way the installer does, so that anything that needs to know
 * which view a package will write (such as the upload preflight) reads the same name.
 *
 * A view without a name is rejected: the installer would otherwise request
 * `/_query/view/undefined` and create a view called "undefined".
 */
export function parseEsqlViewAsset(
  path: string,
  content: string
): { name: string; query: string } {
  const data = path.endsWith('.yml') ? parse(content) : JSON.parse(content);

  if (typeof data?.name !== 'string' || data.name.length === 0) {
    throw new PackageInvalidArchiveError(`ES|QL view "${path}" must have a name.`);
  }

  return { name: data.name, query: data.query };
}
