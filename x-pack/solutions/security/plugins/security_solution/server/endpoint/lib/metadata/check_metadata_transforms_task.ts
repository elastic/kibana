/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { TransportResult } from '@elastic/elasticsearch';
import type {
  TransformGetTransformStatsResponse,
  TransformGetTransformStatsTransformStats,
} from '@elastic/elasticsearch/lib/api/types';
import { castArray } from 'lodash';
import type { CoreSetup, ElasticsearchClient, Logger } from '@kbn/core/server';
import { isNonLocalIndexName } from '@kbn/es-query';
import type {
  ConcreteTaskInstance,
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import { getDeleteTaskRunResult } from '@kbn/task-manager-plugin/server/task';
import {
  ElasticsearchAssetType,
  FLEET_ENDPOINT_PACKAGE,
  TRANSFORM_REMOVED_REMOTE_SOURCE_INDICES_META_KEY,
} from '@kbn/fleet-plugin/common';
import type { Installation } from '@kbn/fleet-plugin/common';
import type { EndpointAppContext } from '../../types';
import {
  METADATA_TRANSFORMS_PATTERN,
  METADATA_UNITED_TRANSFORM,
} from '../../../../common/endpoint/constants';
import { WARNING_TRANSFORM_STATES } from '../../../../common/constants';
import { wrapErrorIfNeeded } from '../../utils';
import { hasRemoteClusters } from '../../utils/ccs_utils';
import { stateSchemaByVersion, emptyState, type LatestTaskStateSchema } from './task_state';
import { isEndpointPackageV2 } from '../../../../common/endpoint/utils/package_v2';

const SCOPE = ['securitySolution'];
const INTERVAL_HOURS = 2;
const INTERVAL = `${INTERVAL_HOURS}h`;
const INTERVAL_MS = INTERVAL_HOURS * 60 * 60 * 1000;
const TIMEOUT = '4m';
export const TYPE = 'endpoint:metadata-check-transforms-task';
export const VERSION = '0.0.1';
export const CHECK_METADATA_TRANSFORMS_TASK_ID = `${TYPE}:${VERSION}`;
const MAX_ATTEMPTS = 5;
export const BASE_NEXT_ATTEMPT_DELAY = 5; // minutes

// transform stats are only requested for METADATA_TRANSFORMS_PATTERN, so the expected transforms
// have to be narrowed to the same pattern to stay comparable with the stats response
const METADATA_TRANSFORM_ID_PREFIX = METADATA_TRANSFORMS_PATTERN.replace(/\*$/, '');

/** Whether a backoff time (ISO string) kept in the task state has not passed yet */
const isPending = (runAt: string | undefined): boolean =>
  runAt !== undefined && new Date(runAt).getTime() > Date.now();

/**
 * Whether the task was stored before task state v2 while backing off a failed missing transforms
 * reinstall. That backoff only lives in the task's `runAt`, which a requested run would overwrite
 * and so retry early, using up an attempt. Left alone, the retry reinstalls every transform, which
 * also fixes the united transform source. A restart backoff is not held back: a requested run is
 * what repairs a source that fails the transform, and a successful repair resets the restarts.
 */
export const isBackingOffReinstallBeforeV2 = ({
  stateVersion,
  state,
  runAt,
}: ConcreteTaskInstance): boolean => {
  const { reinstallAttempts = 0 } = state as Partial<LatestTaskStateSchema>;
  return (
    (stateVersion ?? 0) < 2 &&
    reinstallAttempts > 0 &&
    reinstallAttempts <= MAX_ATTEMPTS &&
    runAt.getTime() > Date.now()
  );
};

export interface CheckMetadataTransformsTaskSetupContract {
  endpointAppContext: EndpointAppContext;
  core: CoreSetup;
  taskManager: TaskManagerSetupContract;
}

export interface CheckMetadataTransformsTaskStartContract {
  taskManager: TaskManagerStartContract;
}

export class CheckMetadataTransformsTask {
  private endpointAppContext: EndpointAppContext;
  private logger: Logger;
  private wasStarted: boolean = false;
  private taskManagerStart: TaskManagerStartContract | undefined;

  constructor(setupContract: CheckMetadataTransformsTaskSetupContract) {
    const { endpointAppContext, core, taskManager } = setupContract;
    this.endpointAppContext = endpointAppContext;
    this.logger = endpointAppContext.logFactory.get(this.getTaskId());
    taskManager.registerTaskDefinitions({
      [TYPE]: {
        title: 'Security Solution Endpoint Metadata Periodic Tasks',
        timeout: TIMEOUT,
        stateSchemaByVersion,
        createTaskRunner: ({ taskInstance }: { taskInstance: ConcreteTaskInstance }) => {
          return {
            run: async () => {
              return this.runTask(taskInstance, core);
            },
            cancel: async () => {},
          };
        },
      },
    });
  }

  public start = async ({ taskManager }: CheckMetadataTransformsTaskStartContract) => {
    if (!taskManager) {
      this.logger.error('missing required service during start');
      return;
    }

    this.wasStarted = true;
    this.taskManagerStart = taskManager;

    try {
      await taskManager.ensureScheduled({
        id: this.getTaskId(),
        taskType: TYPE,
        scope: SCOPE,
        schedule: {
          interval: INTERVAL,
        },
        state: emptyState,
        params: { version: VERSION },
      });
    } catch (e) {
      this.logger.debug(`Error scheduling task, received ${e.message}`);
      return;
    }

    // an upgrade that keeps the package version never reinstalls the transforms, so a united
    // transform source that disagrees with the current outputs is checked soon instead of waiting
    // for the next interval. The service retries the request while a run claimed before this start
    // (which skips every check) is still running, and leaves a task backing off a reinstall since
    // before task state v2 to its retry time
    this.endpointAppContext.service.requestMetadataTransformsCheck();
  };

  private runTask = async (taskInstance: ConcreteTaskInstance, core: CoreSetup) => {
    // if task was not `.start()`'d yet, then exit
    if (!this.wasStarted) {
      this.logger.debug('[runTask()] Aborted. MetadataTask not started yet');
      return { state: taskInstance.state };
    }

    // Check that this task is current
    if (taskInstance.id !== this.getTaskId()) {
      // old task, die
      this.logger.info(
        `Outdated task version: Got [${
          taskInstance.id
        }] from task instance. Current version is [${this.getTaskId()}]`
      );
      return getDeleteTaskRunResult();
    }

    const [{ elasticsearch }] = await core.getStartServices();
    const esClient = elasticsearch.client.asInternalUser;

    const packageClient = this.endpointAppContext.service.getInternalFleetServices().packages;
    const installation = await packageClient.getInstallation(FLEET_ENDPOINT_PACKAGE);
    if (!installation) {
      this.logger.info('no endpoint installation found');
      return { state: taskInstance.state };
    }

    if (isEndpointPackageV2(installation.version)) {
      this.logger.debug('endpoint package spec v2 detected, stopping health checks');
      await this.taskManagerStart?.bulkDisable([taskInstance.id]);
      return { state: taskInstance.state };
    }

    // the source is checked on every run, so a drift that went away resets its attempts even when
    // a later step fails; the reinstall itself waits for the end of the run
    const unitedTransformDrift = await this.getUnitedTransformSourceDrift(esClient, installation);
    let { driftReinstallAttempts, driftReinstallRunAt } = this.getDriftReinstallState(
      unitedTransformDrift,
      taskInstance.state as LatestTaskStateSchema
    );
    let { reinstallAttempts, reinstallRunAt, restartRunAt } =
      taskInstance.state as LatestTaskStateSchema;
    let runAt: Date | undefined;

    let transformStatsResponse: TransportResult<TransformGetTransformStatsResponse>;
    try {
      transformStatsResponse = await esClient?.transform.getTransformStats(
        {
          transform_id: METADATA_TRANSFORMS_PATTERN,
        },
        { meta: true }
      );
    } catch (e) {
      const err = wrapErrorIfNeeded(e);
      const errMessage = `failed to get transform stats with error: ${err}`;
      this.logger.error(errMessage);

      const nextRunAt = this.getPendingRunAt(undefined, [
        reinstallRunAt,
        restartRunAt,
        driftReinstallRunAt,
      ]);
      return {
        state: { ...taskInstance.state, driftReinstallAttempts, driftReinstallRunAt },
        ...(nextRunAt ? { runAt: nextRunAt } : {}),
      };
    }

    const expectedTransformIds = new Set(
      installation.installed_es
        .filter(
          (asset) =>
            asset.type === ElasticsearchAssetType.transform &&
            asset.id.startsWith(METADATA_TRANSFORM_ID_PREFIX)
        )
        .map(({ id }) => id)
    );

    const { transforms } = transformStatsResponse.body;

    if (!expectedTransformIds.size) {
      // a same version package reinstall can strip the transform references from the installation,
      // see https://github.com/elastic/kibana/issues/217503. Without them there is no expected set
      // to compare against, and acting on transforms of unknown provenance is what turns this task
      // destructive: reinstalling deletes and recreates the transform destination indices.
      this.logger.warn(
        `no metadata transforms are registered on the [${FLEET_ENDPOINT_PACKAGE}] package installation [${installation.version}], skipping transform health checks`
      );
      return this.buildNextTask({ reinstallAttempts, driftReinstallAttempts, driftReinstallRunAt });
    }

    const installedTransformIds = new Set(transforms.map(({ id }) => id));
    const missingTransformIds = [...expectedTransformIds].filter(
      (id) => !installedTransformIds.has(id)
    );

    if (missingTransformIds.length) {
      if (isPending(reinstallRunAt)) {
        this.logger.debug(
          `missing endpoint transforms [${missingTransformIds.join(
            ', '
          )}] found, next reinstall attempt at [${reinstallRunAt}]`
        );
      } else {
        const { attempts, didReinstallFail } = await this.reinstallMissingTransformsIfNeeded(
          installation.version,
          missingTransformIds,
          reinstallAttempts
        );
        reinstallAttempts = attempts;

        // only a failed reinstall backs off, a successful one returns to the regular interval
        runAt = didReinstallFail ? this.getNextRunAt(reinstallAttempts) : undefined;
        reinstallRunAt = runAt?.toISOString();
      }

      return this.buildNextTask({
        reinstallAttempts,
        reinstallRunAt,
        driftReinstallAttempts,
        driftReinstallRunAt,
        runAt: this.getPendingRunAt(runAt, [reinstallRunAt]),
      });
    }

    // transforms of other package versions can linger in Elasticsearch, only the ones this
    // installation owns should be restarted
    const monitoredTransforms = transforms.filter(({ id }) => expectedTransformIds.has(id));

    let restartAttempts: LatestTaskStateSchema['restartAttempts'] = {
      ...taskInstance.state.restartAttempts,
    };

    if (isPending(restartRunAt)) {
      this.logger.debug(`next transform restart check at [${restartRunAt}]`);
    } else {
      let didAttemptRestart: boolean = false;
      let highestAttempt: number = 0;

      for (const transform of monitoredTransforms) {
        const restartedTransform = await this.restartTransformIfNeeded(
          esClient,
          transform,
          restartAttempts[transform.id]
        );
        if (restartedTransform.didAttemptRestart) {
          didAttemptRestart = true;
        }
        restartAttempts[transform.id] = restartedTransform.attempts;
        highestAttempt = Math.max(restartAttempts[transform.id], highestAttempt);
      }

      // after a restart attempt next check sooner with exponential backoff
      runAt = didAttemptRestart ? this.getNextRunAt(highestAttempt) : undefined;
      restartRunAt = runAt?.toISOString();
    }

    // the drift is reinstalled after the restarts, so neither its failure nor its backoff holds
    // back the health checks of the other transforms
    ({ driftReinstallAttempts, driftReinstallRunAt, restartAttempts, restartRunAt } =
      await this.reinstallDriftedTransformsIfNeeded(unitedTransformDrift, installation.version, {
        driftReinstallAttempts,
        driftReinstallRunAt,
        restartAttempts,
        restartRunAt,
      }));

    // every expected transform is present, so the missing transforms count starts over
    return this.buildNextTask({
      restartAttempts,
      restartRunAt,
      driftReinstallAttempts,
      driftReinstallRunAt,
      // a drift reinstall that recreated the transforms also drops the backoff of their restarts
      runAt: this.getPendingRunAt(restartRunAt ? runAt : undefined, [
        restartRunAt,
        driftReinstallRunAt,
      ]),
    });
  };

  /**
   * Brings the next run forward to the earliest pending retry time: a run requested before a
   * backoff passed skips the step, so the retry has to stay on time. A pending time never holds
   * the next run back past the regular interval, and a time already passed (kept when the source
   * could not be checked) is ignored, as it would make the task run in a loop.
   */
  private getPendingRunAt(
    runAt: Date | undefined,
    pendingRunAts: Array<string | undefined>
  ): Date | undefined {
    const now = Date.now();
    let nextRunAt = runAt;
    for (const pendingRunAt of pendingRunAts) {
      if (pendingRunAt) {
        const pendingDate = new Date(pendingRunAt);
        if (
          pendingDate.getTime() > now &&
          pendingDate < (nextRunAt ?? new Date(now + INTERVAL_MS))
        ) {
          nextRunAt = pendingDate;
        }
      }
    }
    return nextRunAt;
  }

  private restartTransformIfNeeded = async (
    esClient: ElasticsearchClient,
    transform: TransformGetTransformStatsTransformStats,
    currentAttempts: number = 0
  ) => {
    let attempts = currentAttempts;
    let didAttemptRestart = false;

    if (!WARNING_TRANSFORM_STATES.has(transform.state)) {
      return {
        attempts,
        didAttemptRestart,
      };
    }

    if (attempts > MAX_ATTEMPTS) {
      this.logger.warn(
        `Transform ${transform.id} has failed to restart ${attempts} times. stopping auto restart attempts.`
      );
      return {
        attempts,
        didAttemptRestart,
      };
    }

    try {
      this.logger.info(`failed transform detected with id: ${transform.id}. attempting restart.`);
      await esClient.transform.stopTransform({
        transform_id: transform.id,
        allow_no_match: true,
        wait_for_completion: true,
        force: true,
      });
      await esClient.transform.startTransform({
        transform_id: transform.id,
      });

      // restart succeeded, reset attempt count
      attempts = 0;
    } catch (e) {
      const err = wrapErrorIfNeeded(e);
      const errMessage = `failed to restart transform ${transform.id} with error: ${err}`;
      this.logger.error(errMessage);

      // restart failed, increment attempt count
      attempts = attempts + 1;
    } finally {
      didAttemptRestart = true;
    }

    return {
      attempts,
      didAttemptRestart,
    };
  };

  /**
   * Compares the source of the installed united transform with what Fleet would install today: it
   * only reads remote clusters when an Elastic Defend policy uses a remote Elasticsearch output.
   * An unneeded remote source only counts while a remote cluster is configured, since the reinstall
   * fixing it rebuilds the metadata destination indices. Returns the reason of the mismatch,
   * `undefined` when the source is as expected, or `null` when it cannot be checked.
   */
  private getUnitedTransformSourceDrift = async (
    esClient: ElasticsearchClient,
    installation: Installation
  ): Promise<string | undefined | null> => {
    // Serverless never installs remote sources (ES rejects them), so there is nothing to reconcile
    if (this.endpointAppContext.service.isServerless()) {
      return undefined;
    }

    const unitedTransformId = installation.installed_es.find(
      ({ id, type }) =>
        type === ElasticsearchAssetType.transform && id.startsWith(METADATA_UNITED_TRANSFORM)
    )?.id;
    if (!unitedTransformId) {
      return undefined;
    }

    try {
      const {
        transforms: [unitedTransform],
      } = await esClient.transform.getTransform({ transform_id: unitedTransformId });
      // a missing transform is handled by the missing transforms reinstall
      if (!unitedTransform) {
        return undefined;
      }

      const hasRemoteSource = castArray(unitedTransform.source.index).some(isNonLocalIndexName);
      const removedRemoteSourceIndices: unknown =
        unitedTransform._meta?.[TRANSFORM_REMOVED_REMOTE_SOURCE_INDICES_META_KEY];
      const hasRemovedRemoteSource =
        Array.isArray(removedRemoteSourceIndices) && removedRemoteSourceIndices.length > 0;

      // a package without a remote source has nothing that could drift
      if (!hasRemoteSource && !hasRemovedRemoteSource) {
        return undefined;
      }

      const shouldReadRemote = await this.endpointAppContext.service
        .getInternalFleetServices()
        .agentPolicy.isPackageUsingRemoteElasticsearchOutput(FLEET_ENDPOINT_PACKAGE);

      if (hasRemoteSource && !shouldReadRemote) {
        // without remote clusters the remote source resolves to nothing, and a reinstall would only
        // rebuild the metadata destination indices
        if (!(await hasRemoteClusters(esClient))) {
          return undefined;
        }
        return `transform [${unitedTransformId}] reads remote clusters but no Elastic Defend policy uses a remote Elasticsearch output`;
      }
      if (!hasRemoteSource && shouldReadRemote) {
        return `transform [${unitedTransformId}] does not read remote clusters but an Elastic Defend policy uses a remote Elasticsearch output`;
      }
      return undefined;
    } catch (e) {
      if (e instanceof errors.ResponseError && e.statusCode === 404) {
        return undefined;
      }
      this.logger.error(
        `failed to check the source of transform [${unitedTransformId}] with error: ${wrapErrorIfNeeded(
          e
        )}`
      );
      return null;
    }
  };

  /**
   * Returns the drift reinstall state to carry through the run: a source as expected gives a later
   * drift a fresh set of attempts, while a drift or a source that could not be checked (`null`)
   * keeps them, so a check error cannot reopen exhausted attempts.
   */
  private getDriftReinstallState(
    unitedTransformDrift: string | undefined | null,
    { driftReinstallAttempts, driftReinstallRunAt }: LatestTaskStateSchema
  ): Pick<LatestTaskStateSchema, 'driftReinstallAttempts' | 'driftReinstallRunAt'> {
    return unitedTransformDrift === undefined
      ? { driftReinstallAttempts: 0, driftReinstallRunAt: undefined }
      : { driftReinstallAttempts, driftReinstallRunAt };
  }

  /**
   * Reinstalls the transforms when the united transform source drifted, once its backoff has passed.
   * Returns the state of the next run.
   */
  private reinstallDriftedTransformsIfNeeded = async (
    unitedTransformDrift: string | undefined | null,
    pkgVersion: string,
    state: Pick<
      LatestTaskStateSchema,
      'driftReinstallAttempts' | 'driftReinstallRunAt' | 'restartAttempts' | 'restartRunAt'
    >
  ): Promise<
    Pick<
      LatestTaskStateSchema,
      'driftReinstallAttempts' | 'driftReinstallRunAt' | 'restartAttempts' | 'restartRunAt'
    >
  > => {
    const { driftReinstallAttempts, driftReinstallRunAt, restartAttempts, restartRunAt } = state;
    if (!unitedTransformDrift) {
      return state;
    }

    if (isPending(driftReinstallRunAt)) {
      this.logger.debug(
        `${unitedTransformDrift}, next reinstall attempt at [${driftReinstallRunAt}]`
      );
      return state;
    }

    const { attempts, didReinstall, didReinstallFail } = await this.reinstallTransforms(
      pkgVersion,
      unitedTransformDrift,
      driftReinstallAttempts
    );
    return {
      // a drift whose reinstall attempts are exhausted keeps its count, so it is not retried forever
      driftReinstallAttempts: attempts,
      // a failed reinstall backs off without holding back the rest of the task
      driftReinstallRunAt: didReinstallFail ? this.getNextRunAt(attempts).toISOString() : undefined,
      // the reinstall recreated the transforms, so their restarts start over
      restartAttempts: didReinstall ? {} : restartAttempts,
      restartRunAt: didReinstall ? undefined : restartRunAt,
    };
  };

  private reinstallMissingTransformsIfNeeded = async (
    pkgVersion: string,
    missingTransformIds: string[],
    currentAttempts = 0
  ) => {
    const endpointPolicies = await this.endpointAppContext.service
      .getEndpointMetadataService()
      .getAllEndpointPackagePolicies();

    // endpoint not being used, no need to reinstall transforms
    if (!endpointPolicies.length) {
      return { attempts: currentAttempts, didReinstall: false, didReinstallFail: false };
    }

    return this.reinstallTransforms(
      pkgVersion,
      `missing endpoint transforms [${missingTransformIds.join(', ')}] found`,
      currentAttempts
    );
  };

  /**
   * Reinstalls every transform of the endpoint package, a partial list of transform paths would
   * delete the transforms left out of it.
   */
  private reinstallTransforms = async (
    pkgVersion: string,
    reason: string,
    currentAttempts = 0
  ): Promise<{ attempts: number; didReinstall: boolean; didReinstallFail: boolean }> => {
    if (currentAttempts > MAX_ATTEMPTS) {
      this.logger.warn(
        `${reason}, but endpoint transforms have failed to reinstall ${currentAttempts} times, stopping auto reinstall attempts`
      );
      return { attempts: currentAttempts, didReinstall: false, didReinstallFail: false };
    }

    try {
      this.logger.info(`${reason}, attempting reinstall`);

      const packageClient = this.endpointAppContext.service.getInternalFleetServices().packages;

      const { packageInfo, paths } = await packageClient.getPackage(
        FLEET_ENDPOINT_PACKAGE,
        pkgVersion
      );
      const transformPaths = paths.filter(this.isTransformPath);
      // Fleet falls back to the bundled package when the registry is unreachable, whatever its
      // version, while the reinstall reads the archive of the installed version. It deletes the
      // transforms and their destination indices before it finds paths of another version missing
      // from that archive, so only the installed version's transforms are reinstalled
      const installedPackagePrefix = `${FLEET_ENDPOINT_PACKAGE}-${pkgVersion}/`;
      if (
        !transformPaths.length ||
        transformPaths.some((path) => !path.startsWith(installedPackagePrefix))
      ) {
        throw new Error(
          `the transforms of the installed package [${FLEET_ENDPOINT_PACKAGE}-${pkgVersion}] are unavailable, the package registry may be unreachable`
        );
      }

      const reinstalledTransforms = await packageClient.reinstallEsAssets(
        packageInfo,
        transformPaths
      );
      if (reinstalledTransforms.length !== transformPaths.length) {
        throw new Error(
          'number of reinstalled transforms does not match the expected number of transforms'
        );
      }

      // reset attempts on successful reinstall
      return { attempts: 0, didReinstall: true, didReinstallFail: false };
    } catch (e) {
      const err = wrapErrorIfNeeded(e);
      const errMessage = `failed to reinstall endpoint transforms with error: ${err}`;
      this.logger.error(errMessage);

      // reinstall failed, increment attempt count
      return { attempts: currentAttempts + 1, didReinstall: false, didReinstallFail: true };
    }
  };

  private getTaskId = (): string => {
    return CHECK_METADATA_TRANSFORMS_TASK_ID;
  };

  private getNextRunAt(attempt = 0) {
    const delay = BASE_NEXT_ATTEMPT_DELAY ** Math.max(attempt, 1) * 60000;
    return new Date(new Date().getTime() + delay);
  }

  private buildNextTask({
    restartAttempts = {},
    reinstallAttempts = 0,
    driftReinstallAttempts = 0,
    reinstallRunAt,
    restartRunAt,
    driftReinstallRunAt,
    runAt = undefined,
  }: {
    restartAttempts?: Record<string, number>;
    reinstallAttempts?: number;
    driftReinstallAttempts?: number;
    reinstallRunAt?: string;
    restartRunAt?: string;
    driftReinstallRunAt?: string;
    runAt?: Date | undefined;
  }) {
    const nextState: LatestTaskStateSchema = {
      restartAttempts,
      reinstallAttempts,
      driftReinstallAttempts,
      ...(reinstallRunAt ? { reinstallRunAt } : {}),
      ...(restartRunAt ? { restartRunAt } : {}),
      ...(driftReinstallRunAt ? { driftReinstallRunAt } : {}),
    };
    const nextTask = runAt ? { state: nextState, runAt } : { state: nextState };
    return nextTask;
  }

  private isTransformPath(path: string) {
    const type = path.split('/')[2];
    return !path.endsWith('/') && type === ElasticsearchAssetType.transform;
  }
}
