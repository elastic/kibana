/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import {
  type TaskManagerSetupContract,
  type TaskManagerStartContract,
  TaskCost,
  throwRetryableError,
  throwUnrecoverableError,
} from '@kbn/task-manager-plugin/server';
import { LockAcquisitionError } from '@kbn/lock-manager';
import { v4 as uuidv4 } from 'uuid';

import {
  FleetErrorWithStatusCode,
  PackageReinstallRequiredError,
  PackageInvalidArchiveError,
} from '../errors';
import { appContextService } from '../services/app_context';
import { getInstallationObject } from '../services/epm/packages/get';
import { setLogsdbColumnarChoice } from '../services/epm/packages/update_logsdb_columnar';

const TASK_TYPE = 'fleet:reconcile_columnar_writers';

interface RecoveryParams {
  spaceId: string;
  pkgName: string;
  version: string;
  startedAt: string;
}

// The delayed worker must not undo a slow request while its save is still in flight.
// Templates are shared across spaces, so key the lock by package.
export async function withColumnarLock<T>(pkgName: string, run: () => Promise<T>): Promise<T> {
  const locks = appContextService.getLockManagerService();
  if (!locks) throw new Error('Fleet lock manager unavailable');
  try {
    return await locks.withLock(`fleet:columnar:${pkgName}`, run);
  } catch (error) {
    if (error instanceof LockAcquisitionError) {
      throw new FleetErrorWithStatusCode(
        `A columnar update is in progress for ${pkgName}. Retry later.`,
        409
      );
    }
    throw error;
  }
}

// Enqueue first. The saved object store may be unavailable after a lost reply.
// Store only installation identity. A later operator's choice always takes precedence.
export async function scheduleColumnarRecovery(
  manager: TaskManagerStartContract,
  params: RecoveryParams
): Promise<void> {
  await manager.ensureScheduled({
    id: `${TASK_TYPE}:${uuidv4()}`,
    taskType: TASK_TYPE,
    scope: ['fleet'],
    params,
    runAt: new Date(Date.now() + 5 * 60 * 1000),
    state: {},
  });
}

export function registerColumnarRecovery(manager: TaskManagerSetupContract): void {
  manager.registerTaskDefinitions({
    [TASK_TYPE]: {
      title: 'Fleet verify columnar writers after an installation preference change',
      timeout: '15m',
      maxAttempts: 10,
      cost: TaskCost.Large,
      paramsSchema: schema.object({
        pkgName: schema.string(),
        spaceId: schema.string(),
        version: schema.string(),
        startedAt: schema.string(),
      }),
      createTaskRunner: ({ taskInstance, signal }) => ({
        async run() {
          const params = taskInstance.params as RecoveryParams;
          signal.throwIfAborted();
          try {
            await withColumnarLock(params.pkgName, () => reconcileWriters(params, signal));
          } catch (error) {
            signal.throwIfAborted();
            if (
              error instanceof PackageReinstallRequiredError ||
              error instanceof PackageInvalidArchiveError
            ) {
              throwUnrecoverableError(error);
            }
            // A busy package, a changed preference or an outage requires a fresh installation read.
            throwRetryableError(error, true);
          }
        },
      }),
    },
  });
}

async function reconcileWriters(params: RecoveryParams, signal: AbortSignal): Promise<void> {
  const { pkgName, version, startedAt, spaceId } = params;
  const savedObjectsClient = appContextService.getInternalUserSOClientForSpaceId(spaceId);
  const read = () =>
    getInstallationObject({
      savedObjectsClient,
      pkgName,
      failOnUnexpectedError: true,
    });
  const installation = await read();
  if (!installation) return;
  const attrs = installation.attributes;
  // Skip uninstall/reinstall and version transitions. The install path owns those assets.
  if (attrs.version !== version || attrs.install_started_at !== startedAt) return;
  if (attrs.install_status === 'install_failed') {
    throw new PackageReinstallRequiredError(
      `Installation failed for ${pkgName}. Reinstall the package.`,
      409
    );
  }
  if (attrs.install_status !== 'installed') {
    throw new Error(`Installation is not settled for ${pkgName}`);
  }
  // Package and template reads can take time. Recheck once immediately
  // before the first write, then again after reconciling the writers.
  const verifyCurrent = async () => {
    signal.throwIfAborted();
    const current = await read();
    signal.throwIfAborted();
    if (
      !current ||
      current.attributes.version !== version ||
      current.attributes.install_started_at !== startedAt ||
      current.attributes.install_status !== 'installed' ||
      current.attributes.logsdb_columnar_enabled !== attrs.logsdb_columnar_enabled
    ) {
      throw new Error(
        `Columnar choice or installation changed during reconciliation for ${pkgName}`
      );
    }
  };
  signal.throwIfAborted();
  await setLogsdbColumnarChoice({
    pkgName,
    savedObjectsClient,
    installation,
    logger: appContextService.getLogger(),
    esClient: appContextService.getInternalUserESClient(),
    enabled: attrs.logsdb_columnar_enabled === true,
    reconcileOnly: true,
    signal,
    beforeMutation: verifyCurrent,
  });
  await verifyCurrent();
}
