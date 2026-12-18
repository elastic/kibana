/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, resolve } from 'path';

import { COMMON_ROLES_PATH, PROJECT_ROLES_MAPPINGS, SERVERLESS_ROLES_ROOT_PATH } from '@kbn/es';

import { generateRolesFile } from './generate_roles_file';

/** Location of the role definitions inside an elasticsearch-controller checkout. */
export const CONTROLLER_ROLES_DIR = 'internal/config/roles';

/** Accepts either the repository root or the role directory inside it. */
const resolveControllerRolesDir = (controllerPath: string): string => {
  const nested = resolve(controllerPath, CONTROLLER_ROLES_DIR);
  const rolesDir = existsSync(nested) ? nested : controllerPath;

  if (!existsSync(rolesDir)) {
    throw new Error(`${controllerPath} does not exist`);
  }

  return rolesDir;
};

const assertSourcesMatchMappings = (rolesDir: string) => {
  const sources = readdirSync(rolesDir).filter((name) => name.endsWith('.yaml'));
  const mapped = PROJECT_ROLES_MAPPINGS.map(({ source }) => source);

  if (sources.length === 0) {
    throw new Error(
      `${rolesDir} holds no role definitions. Point --controller-path at an ` +
        `elasticsearch-controller checkout or at its ${CONTROLLER_ROLES_DIR} directory.`
    );
  }

  const unmapped = sources.filter((name) => !mapped.includes(name));
  if (unmapped.length > 0) {
    throw new Error(
      `elasticsearch-controller defines roles Kibana does not map: ${unmapped.join(', ')}. Add ` +
        `them to PROJECT_ROLES_MAPPINGS in @kbn/es along with the matching project_roles directory.`
    );
  }

  const missing = mapped.filter((name) => !sources.includes(name));
  if (missing.length > 0) {
    throw new Error(
      `elasticsearch-controller no longer defines ${missing.join(', ')}. Drop the entry from ` +
        `PROJECT_ROLES_MAPPINGS in @kbn/es and delete the roles.yml it generated.`
    );
  }
};

export interface SyncedRoleFile {
  /** Target path, relative to the `project_roles` directory. */
  readonly target: string;
  readonly changed: boolean;
}

/**
 * Regenerates every Kibana `roles.yml` from an elasticsearch-controller checkout, reporting which
 * ones changed. With `check`, nothing is written and the result only reports the drift.
 */
export const syncServerlessRoles = ({
  controllerPath,
  check = false,
}: {
  controllerPath: string;
  check?: boolean;
}): SyncedRoleFile[] => {
  const rolesDir = resolveControllerRolesDir(controllerPath);
  assertSourcesMatchMappings(rolesDir);

  const commonRolesContents = readFileSync(COMMON_ROLES_PATH, 'utf8');

  return PROJECT_ROLES_MAPPINGS.map(({ source, target }) => {
    const sourceContents = readFileSync(resolve(rolesDir, source), 'utf8');
    const generated = generateRolesFile({ source, sourceContents, commonRolesContents });

    const targetPath = resolve(SERVERLESS_ROLES_ROOT_PATH, target);
    const current = existsSync(targetPath) ? readFileSync(targetPath, 'utf8') : undefined;
    const changed = current !== generated;

    if (changed && !check) {
      mkdirSync(dirname(targetPath), { recursive: true });
      writeFileSync(targetPath, generated);
    }

    return { target, changed };
  });
};
