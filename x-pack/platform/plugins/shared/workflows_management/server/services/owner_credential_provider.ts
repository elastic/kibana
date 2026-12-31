/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { isEqual } from 'lodash';
import type { KibanaRequest } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import {
  type ExecutionCredentialClientContract,
  ExecutionCredentialDecryptionError,
  type TaskManagerSetupContract,
} from '@kbn/task-manager-plugin/server';
import { isOwner, type WorkflowDetailDto } from '@kbn/workflows';
import {
  checkOwnerExecuteAccess,
  checkOwnerProfilesExecuteAccess,
  getOwnerCredentialId,
  OWNER_CREDENTIAL_TYPE,
  type OwnerCredentialParams,
  resolveOwnerActivation,
  verifyStoredOwnerCredential,
} from '@kbn/workflows/server';
import type { WorkflowCrudDeps } from './types';
import { WorkflowIdentities } from './workflow_identities';
import { getSavedRunAs } from './workflow_run_as';
import type { WorkflowProperties } from '../storage/workflow_storage';

type OwnerStatus = Pick<WorkflowDetailDto, 'run_as_needs_repair' | 'run_as_error'>;

const unavailable = () =>
  Boom.serverUnavailable('The workflow owner credential is unavailable. Please retry.');
const stale = () => Boom.conflict('This workflow owner activation is no longer current.');
const missingMetadata = () =>
  Boom.conflict('The workflow owner or activation metadata is missing.');
const accessDenied = () => Boom.forbidden('The workflow owner no longer has access to run it.');

/** Register workflow owner identity as an allowed execution-credential owner type. */
export const registerOwnerCredentialOwner = (
  taskManager: TaskManagerSetupContract
): ExecutionCredentialClientContract => taskManager.registerCredentialOwner(OWNER_CREDENTIAL_TYPE);

export class OwnerCredentialProvider {
  private readonly identities: WorkflowIdentities;

  constructor(
    private readonly deps: WorkflowCrudDeps,
    identities?: WorkflowIdentities
  ) {
    this.identities =
      identities ?? new WorkflowIdentities(deps.getCoreStart, deps.runAsModesEnabled);
  }

  async afterWrite(
    previous: WorkflowProperties | null | undefined,
    document: WorkflowProperties,
    request?: KibanaRequest
  ): Promise<void> {
    const wasOwner = getSavedRunAs(previous) === 'owner';
    const owner = getSavedRunAs(document) === 'owner';
    if (wasOwner === owner) return;
    if (previous && wasOwner) {
      await this.invalidate(previous);
      return;
    }

    if (!this.deps.runAsModesEnabled || !request || document.deleted_at) return;
    const params = resolveOwnerActivation(document);
    if (!params) return;
    await this.assertCreator(params, request);
    const access = await this.checkAccess(document, params);
    if (access === 'unavailable') throw unavailable();
    if (access === 'access_denied') throw accessDenied();
    await this.store(params, request, false);
  }

  async invalidate(document: WorkflowProperties): Promise<void> {
    const { workflowUid, run_as_activation_id: activationId } = document;
    if (!workflowUid || !activationId) return;
    await this.remove({ workflowUid, activationId });
  }

  async repair(document: WorkflowProperties, request: KibanaRequest): Promise<void> {
    if (!this.deps.runAsModesEnabled) throw Boom.forbidden('Run as owner repair is disabled.');
    if (getSavedRunAs(document) !== 'owner')
      throw Boom.badRequest('The workflow is not in Owner mode.');
    const params = resolveOwnerActivation(document);
    if (!params || document.deleted_at) {
      throw Boom.conflict('Cannot repair Run as: missing or inconsistent owner metadata.');
    }
    await this.assertCreator(params, request);
    const current = await this.readCurrent(params);
    if (!current || current.deleted_at) throw stale();
    if (!(await this.needsRepair(current))) return;
    await this.store(params, request, true);
  }

  private async needsRepair(document: WorkflowProperties): Promise<boolean> {
    const { run_as_error: error, run_as_needs_repair: repair } = await this.status(document);
    if (error === 'access_denied') throw accessDenied();
    if (error === 'missing_metadata') throw missingMetadata();
    if (repair === undefined) throw unavailable();
    return repair;
  }

  async status(document: WorkflowProperties): Promise<OwnerStatus> {
    if (getSavedRunAs(document) !== 'owner') return {};
    const params = resolveOwnerActivation(document);
    if (!params) return { run_as_error: 'missing_metadata' };
    try {
      const access = await this.checkAccess(document, params);
      if (access !== 'valid') return { run_as_error: access };
      const verified = await verifyStoredOwnerCredential(params, {
        credentials: this.deps.ownerCredentials,
        elasticsearch: this.deps.getCoreStart().elasticsearch,
        isNotFoundError: SavedObjectsErrorHelpers.isNotFoundError,
        isDecryptionError: (error) => error instanceof ExecutionCredentialDecryptionError,
      });
      switch (verified.status) {
        case 'valid':
          return { run_as_needs_repair: false };
        case 'needs_repair':
          return { run_as_needs_repair: true };
        case 'access_denied':
          return { run_as_error: 'access_denied' };
        case 'unavailable':
          return { run_as_error: 'unavailable' };
      }
    } catch {
      return { run_as_error: 'unavailable' };
    }
  }

  private async assertCreator(params: OwnerCredentialParams, request: KibanaRequest) {
    const caller = await this.identities.resolveCreatorIdentity(request);
    if (
      request.spaceId !== params.spaceId ||
      !caller?.profile_uid ||
      !isOwner(params.owner, caller)
    ) {
      throw Boom.forbidden(`Only ${params.owner.username} can repair Run as.`);
    }
  }

  private async checkAccess(document: WorkflowProperties, params: OwnerCredentialParams) {
    const profiles = await checkOwnerProfilesExecuteAccess(
      {
        authz: this.deps.authz,
        userProfile: this.deps.getCoreStart().userProfile,
      },
      params.spaceId,
      new Set([params.owner.profile_uid])
    );
    return checkOwnerExecuteAccess(document, params, profiles);
  }

  private async store(params: OwnerCredentialParams, request: KibanaRequest, repair: boolean) {
    const { ownerCredentials } = this.deps;
    if (!ownerCredentials) throw unavailable();
    const id = getOwnerCredentialId(params);
    const expectation = { params };
    const opts = { request, cloneApiKey: true };
    let conflict = false;
    try {
      if (repair) {
        try {
          await ownerCredentials.replace(id, expectation, opts);
        } catch (error) {
          if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
            await ownerCredentials.create(id, expectation, opts);
          } else {
            throw error;
          }
        }
      } else {
        await ownerCredentials.create(id, expectation, opts);
      }
    } catch (error) {
      if (repair && SavedObjectsErrorHelpers.isConflictError(error)) {
        conflict = true;
      } else {
        this.deps.logger.warn(
          `Failed to store workflow owner credential: ${
            error instanceof Error ? error.message : String(error)
          }`,
          {
            labels: {
              workflow_uid: params.workflowUid,
              space_id: params.spaceId,
              activation_id: params.activationId,
            },
          }
        );
        throw unavailable();
      }
    }

    if (conflict) {
      // Another concurrent repair may have already created or replaced the credential for this
      // activation; recheck once before failing with 503.
      const current = await this.readCurrent(params);
      if (!current || current.deleted_at) throw stale();
      if (await this.needsRepair(current)) throw unavailable();
      return;
    }

    // A purge or mode change can finish its own cleanup before credential storage completes.
    const current = await this.readCurrent(params);
    if (!current) {
      await this.remove(params);
      throw stale();
    }
    if (repair) {
      if (current.deleted_at) throw stale();
      // A concurrent removal can leave the activation without a usable credential.
      if (await this.needsRepair(current)) throw unavailable();
    }
  }

  private async readCurrent(params: OwnerCredentialParams): Promise<WorkflowProperties | null> {
    const { workflowUid, spaceId } = params;
    // Include soft-deleted documents: they still own their activation until purge.
    const response = await this.deps.workflowStorage
      .getClient()
      .search({
        query: { bool: { filter: [{ term: { workflowUid } }, { term: { spaceId } }] } },
        size: 2,
        track_total_hits: false,
        allow_partial_search_results: false,
      })
      .catch(() => {
        throw unavailable();
      });
    const { hits } = response.hits;
    if (response.timed_out || response._shards.failed || hits.length > 1) throw unavailable();
    if (!hits.length) return null;
    const current = hits[0]._source;
    if (!current) throw unavailable();
    if (
      current.workflowUid !== workflowUid ||
      current.spaceId !== spaceId ||
      current.run_as_activation_id !== params.activationId ||
      getSavedRunAs(current) !== 'owner'
    ) {
      return null;
    }
    if (!isEqual(resolveOwnerActivation(current), params)) throw missingMetadata();
    return current;
  }

  private async remove(params: Pick<OwnerCredentialParams, 'workflowUid' | 'activationId'>) {
    const { ownerCredentials } = this.deps;
    if (!ownerCredentials) throw unavailable();
    try {
      await ownerCredentials.removeIfExists(getOwnerCredentialId(params));
    } catch (error) {
      this.deps.logger.warn(
        `Failed to remove workflow owner credential: ${
          error instanceof Error ? error.message : String(error)
        }`,
        {
          labels: {
            workflow_uid: params.workflowUid,
            activation_id: params.activationId,
          },
        }
      );
      throw unavailable();
    }
  }
}
