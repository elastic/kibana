/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createFailError } from '@kbn/dev-cli-errors';
import { run } from '@kbn/dev-cli-runner';

import { syncServerlessRoles, type SyncedRoleFile } from './sync_serverless_roles';

const CONTROLLER_PATH_ENV_VAR = 'ELASTICSEARCH_CONTROLLER_PATH';

export const runSyncServerlessRolesCli = () => {
  run(
    async ({ log, flags }) => {
      const controllerPath =
        (flags['controller-path'] as string | undefined) || process.env[CONTROLLER_PATH_ENV_VAR];

      if (!controllerPath) {
        throw createFailError(
          `Pass --controller-path <dir> or set ${CONTROLLER_PATH_ENV_VAR} to a local ` +
            `elasticsearch-controller checkout.`
        );
      }

      const check = Boolean(flags.check);

      // Everything this throws is bad input rather than a bug, so report it without a stack.
      let results: SyncedRoleFile[];
      try {
        results = syncServerlessRoles({ controllerPath, check });
      } catch (error) {
        throw createFailError(error.message);
      }

      const changed = results.filter(({ changed: isChanged }) => isChanged);

      if (changed.length === 0) {
        log.success('Serverless project roles are up to date with elasticsearch-controller');
        return;
      }

      if (check) {
        throw createFailError(
          `Serverless project roles are out of sync with elasticsearch-controller:\n` +
            changed.map(({ target }) => `  - ${target}`).join('\n') +
            `\n\nRun 'node scripts/sync_serverless_roles --controller-path <dir>' to update them.`
        );
      }

      log.success(`Updated ${changed.length} role file(s):`);
      for (const { target } of changed) {
        log.info(`  - ${target}`);
      }
    },
    {
      description:
        'Regenerate the serverless project roles in @kbn/es from an elasticsearch-controller checkout.',
      flags: {
        string: ['controller-path'],
        boolean: ['check'],
        help: `
          --controller-path  Path to a local elasticsearch-controller checkout. Defaults to
                             $${CONTROLLER_PATH_ENV_VAR}.
          --check            Report drift without writing any file, and exit non-zero if found.
        `,
      },
    }
  );
};
