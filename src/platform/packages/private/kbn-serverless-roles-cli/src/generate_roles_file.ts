/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { buildHeader } from '@kbn/es';
import { parse as parseYaml } from 'yaml';

const parseRoleNames = (contents: string, description: string): string[] => {
  let parsed: unknown;
  try {
    parsed = parseYaml(contents);
  } catch (error) {
    throw new Error(`Failed to parse ${description}: ${error.message}`);
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Expected ${description} to contain a map of role definitions`);
  }

  return Object.keys(parsed);
};

/**
 * Builds a Kibana `roles.yml`: the controller file verbatim, then the common roles. Concatenating
 * rather than re-serializing keeps a Kibana diff line for line identical to the controller diff
 * that caused it.
 */
export const generateRolesFile = ({
  source,
  sourceContents,
  commonRolesContents,
}: {
  source: string;
  sourceContents: string;
  commonRolesContents: string;
}): string => {
  const sourceRoles = parseRoleNames(sourceContents, source);
  const commonRoles = parseRoleNames(commonRolesContents, 'common_roles.yml');
  const collisions = commonRoles.filter((role) => sourceRoles.includes(role));

  if (collisions.length > 0) {
    throw new Error(
      `${source} now defines ${collisions.join(', ')}, which common_roles.yml also defines. ` +
        `Remove the role from common_roles.yml so the controller's definition is used.`
    );
  }

  return `${[buildHeader(source), sourceContents.trim(), commonRolesContents.trim()].join(
    '\n\n'
  )}\n`;
};
