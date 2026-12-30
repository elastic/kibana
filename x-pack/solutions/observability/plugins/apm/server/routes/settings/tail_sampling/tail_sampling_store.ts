/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { SavedObjectsClientContract } from '@kbn/core/server';
import type { TailSamplingConfig, TailSamplingProcessor } from '@kbn/apm-api-shared';
import {
  TAIL_SAMPLING_CONFIG_SAVED_OBJECT_ID,
  TAIL_SAMPLING_CONFIG_SAVED_OBJECT_TYPE,
} from '../../../../common/apm_saved_object_constants';
import type { APMRouteHandlerResources } from '../../apm_routes/register_apm_server_routes';
import type { TailSamplingPolicyState } from '../../../saved_objects/tail_sampling';
import { TailSamplingVersionConflictError } from './tail_sampling_version_conflict_error';

export { TailSamplingVersionConflictError };
export type { TailSamplingPolicyState };

export interface StoredTailSampling {
  enabled: boolean;
  processor: TailSamplingProcessor;
  config: TailSamplingConfig;
  configHash: string;
  // 'pending' until the control API call succeeds, then 'synced' or 'failed'.
  policyState: TailSamplingPolicyState;
  // Changes on every write. Sent back on save to detect a concurrent edit.
  version: string;
  updatedAt: string;
  updatedBy?: string;
}

export type TailSamplingToStore = Pick<
  StoredTailSampling,
  'enabled' | 'processor' | 'config' | 'configHash' | 'policyState' | 'updatedBy'
>;

export interface TailSamplingStore {
  get(): Promise<StoredTailSampling | undefined>;
  /**
   * Replaces the stored document. When `version` is set and differs from the stored
   * document's version, throws `TailSamplingVersionConflictError` and writes nothing.
   */
  save(doc: TailSamplingToStore, version?: string): Promise<StoredTailSampling>;
  /**
   * Changes only `policyState`. `version` is the one returned by the `save` that this
   * state belongs to. If the document was written since, throws
   * `TailSamplingVersionConflictError` and writes nothing: the newer write owns the state.
   */
  updatePolicyState(
    policyState: TailSamplingPolicyState,
    version: string
  ): Promise<StoredTailSampling>;
  /**
   * Removes the stored document. If the document was written since `version`, throws
   * `TailSamplingVersionConflictError` and removes nothing. Does nothing when there is
   * no document.
   */
  delete(version: string): Promise<void>;
}

interface StoredAttributes {
  enabled: boolean;
  processor: TailSamplingProcessor;
  configJson: string;
  configHash: string;
  policyState: TailSamplingPolicyState;
  updatedBy?: string;
}

export class SavedObjectTailSamplingStore implements TailSamplingStore {
  constructor(private readonly client: SavedObjectsClientContract) {}

  async get() {
    try {
      const so = await this.client.get<StoredAttributes>(
        TAIL_SAMPLING_CONFIG_SAVED_OBJECT_TYPE,
        TAIL_SAMPLING_CONFIG_SAVED_OBJECT_ID
      );
      return toStored(so);
    } catch (error) {
      if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
        return undefined;
      }
      throw error;
    }
  }

  async save(doc: TailSamplingToStore, version?: string) {
    const { config, ...rest } = doc;
    const attributes: StoredAttributes = { ...rest, configJson: JSON.stringify(config) };
    try {
      // A version means "replace the document I read": only then is overwriting allowed, and Kibana
      // checks the version. Without one this is a first save, and a document that already exists
      // must not be replaced silently, so the create fails with a conflict.
      const so = await this.client.create<StoredAttributes>(
        TAIL_SAMPLING_CONFIG_SAVED_OBJECT_TYPE,
        attributes,
        { id: TAIL_SAMPLING_CONFIG_SAVED_OBJECT_ID, overwrite: version !== undefined, version }
      );
      return toStored({ ...so, attributes });
    } catch (error) {
      throw toVersionConflict(error);
    }
  }

  async updatePolicyState(policyState: TailSamplingPolicyState, version: string) {
    try {
      await this.client.update<StoredAttributes>(
        TAIL_SAMPLING_CONFIG_SAVED_OBJECT_TYPE,
        TAIL_SAMPLING_CONFIG_SAVED_OBJECT_ID,
        { policyState },
        { version }
      );
    } catch (error) {
      throw toVersionConflict(error);
    }
    // The update response has only the changed attributes, so read the document back.
    const stored = await this.get();
    if (!stored) {
      throw new TailSamplingVersionConflictError();
    }
    return stored;
  }

  async delete(version: string) {
    // Saved Objects delete has no version check, so compare first. A write that lands between
    // the read and the delete is not detected. This is best effort, like the other version checks
    // across separate calls.
    const stored = await this.get();
    if (!stored) {
      return;
    }
    if (stored.version !== version) {
      throw new TailSamplingVersionConflictError();
    }
    try {
      await this.client.delete(
        TAIL_SAMPLING_CONFIG_SAVED_OBJECT_TYPE,
        TAIL_SAMPLING_CONFIG_SAVED_OBJECT_ID
      );
    } catch (error) {
      if (!SavedObjectsErrorHelpers.isNotFoundError(error)) {
        throw error;
      }
    }
  }
}

function toVersionConflict(error: unknown) {
  return SavedObjectsErrorHelpers.isConflictError(error as Error)
    ? new TailSamplingVersionConflictError()
    : error;
}

function toStored(so: {
  attributes: StoredAttributes;
  version?: string;
  updated_at?: string;
}): StoredTailSampling {
  const { configJson, ...rest } = so.attributes;
  return {
    ...rest,
    config: JSON.parse(configJson) as TailSamplingConfig,
    version: so.version ?? '',
    updatedAt: so.updated_at ?? new Date().toISOString(),
  };
}

/**
 * The store works on one document for the whole project. It uses the internal client, so
 * the routes check the user's privileges themselves.
 */
export async function getTailSamplingStore({
  core,
}: Pick<APMRouteHandlerResources, 'core'>): Promise<TailSamplingStore> {
  const coreStart = await core.start();
  // The type is hidden, so the client has to be told to include it.
  return new SavedObjectTailSamplingStore(
    coreStart.savedObjects.getUnsafeInternalClient({
      includedHiddenTypes: [TAIL_SAMPLING_CONFIG_SAVED_OBJECT_TYPE],
    })
  );
}
