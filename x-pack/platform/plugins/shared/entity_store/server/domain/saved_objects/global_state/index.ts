/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObject, SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import { SavedObjectsErrorHelpers, type Logger } from '@kbn/core/server';
import Boom from '@hapi/boom';
import {
  EntityStoreGlobalState,
  EntityStoreGlobalStateOverrides,
  HistorySnapshotState,
  LogExtractionConfig,
  truncateErrorMessage,
  type LogExtractionOverride,
} from './constants';
import { EntityStoreGlobalStateTypeName } from './types';
import { getLegacyLogExtractionOverrides } from './legacy_defaults';
import { retryOnConflict, type RetryOnConflictOptions } from '../../../infra/elasticsearch';
import { applyOverrides } from '../apply_overrides';

const getLogsExtractionOverrides = (attrs: EntityStoreGlobalStateOverrides) =>
  attrs.defaultsVersion === 'latest'
    ? (attrs.logsExtraction ?? {})
    : getLegacyLogExtractionOverrides(attrs.logsExtraction ?? {});

/** Write-path partial for historySnapshot. `undefined` = leave alone; `null` = clear the field. */
export type HistorySnapshotUpdate = {
  [K in keyof HistorySnapshotState]?: HistorySnapshotState[K] | null;
};

/** Write-path input. Log extraction fields accept `null` to delete them. History snapshot fields use HistorySnapshotUpdate: omitted = unchanged, `null` = cleared. */
export type GlobalStateOverridesInput = Omit<
  EntityStoreGlobalStateOverrides,
  'logsExtraction' | 'historySnapshot'
> & {
  logsExtraction?: LogExtractionOverride;
  historySnapshot?: HistorySnapshotUpdate;
};

// takes existing config, strips legacy defaults (if exists) and merges with new overrides
const mergeOverrides = (
  raw: EntityStoreGlobalStateOverrides,
  overrides: GlobalStateOverridesInput
): EntityStoreGlobalStateOverrides =>
  EntityStoreGlobalStateOverrides.parse({
    defaultsVersion: 'latest',
    historySnapshot: applyOverrides<HistorySnapshotState>(
      HistorySnapshotState.parse(raw.historySnapshot ?? {}),
      overrides.historySnapshot
    ),
    logsExtraction: applyOverrides<Partial<LogExtractionConfig>>(
      getLogsExtractionOverrides(raw),
      overrides.logsExtraction
    ),
    excludedUserNames:
      overrides.excludedUserNames !== undefined
        ? overrides.excludedUserNames
        : raw.excludedUserNames,
    // Carried over on every write, otherwise an unrelated update (the document is replaced, not
    // merged) would drop the saved list and the next extraction run would read the data view again.
    dataViewIndexPatterns:
      overrides.dataViewIndexPatterns !== undefined
        ? overrides.dataViewIndexPatterns
        : raw.dataViewIndexPatterns,
  });

// Read path: stored attributes in, full config out (missing fields get the current defaults).
const getWithLatestDefaults = (state: EntityStoreGlobalStateOverrides): EntityStoreGlobalState =>
  EntityStoreGlobalState.parse({
    historySnapshot: HistorySnapshotState.parse(state.historySnapshot ?? {}),
    logsExtraction: LogExtractionConfig.parse(getLogsExtractionOverrides(state)),
    excludedUserNames: state.excludedUserNames ?? [],
  });

/** 9.5 stored `lastError.message` without the limit added in 9.6. Cut it on read, so it cannot make the whole global state unreadable. */
const withValidLastError = (
  attrs: EntityStoreGlobalStateOverrides
): EntityStoreGlobalStateOverrides => {
  const { historySnapshot } = attrs;
  if (historySnapshot?.lastError == null) {
    return attrs;
  }
  const { lastError } = historySnapshot;
  return {
    ...attrs,
    historySnapshot: {
      ...historySnapshot,
      lastError: { ...lastError, message: truncateErrorMessage(lastError.message) },
    },
  };
};

export class EntityStoreGlobalStateClient {
  /**
   * @param soClient Must be a namespace-scoped client (e.g. from `getScopedClient`
   * or `getUnsafeInternalClient().asScopedToNamespace(namespace)`). SO operations
   * do not pass an explicit `namespace` option — correctness relies on the client being pre-scoped
   * to the target space. Do not pass an internal/unscoped repository here.
   */
  constructor(
    private readonly soClient: SavedObjectsClientContract,
    private readonly namespace: string,
    private readonly logger: Logger
  ) {}

  async find(): Promise<EntityStoreGlobalState | undefined> {
    const raw = await this.findRaw();
    return raw === undefined ? undefined : getWithLatestDefaults(raw.attributes);
  }

  async findOrThrow(): Promise<EntityStoreGlobalState> {
    const response = await this.find();
    if (response === undefined) {
      throw SavedObjectsErrorHelpers.createGenericNotFoundError(
        'No global state found for this namespace'
      );
    }
    return response;
  }

  /** Store-wide log extraction overrides without the code defaults applied. The layered merge needs this sparse view, not `find()`. */
  async findLogExtractionOverrides(): Promise<Partial<LogExtractionConfig>> {
    const raw = await this.findRaw();
    return raw === undefined ? {} : getLogsExtractionOverrides(raw.attributes);
  }

  /** The saved Security data view index patterns, or `undefined` when none has been saved yet. */
  async findDataViewIndexPatterns(): Promise<string[] | undefined> {
    const raw = await this.findRaw();
    return raw?.attributes.dataViewIndexPatterns;
  }

  /**
   * Saves the list only when none is saved yet, so concurrent first runs keep the first one.
   * Returns whether this call saved it.
   */
  async saveDataViewIndexPatternsIfMissing(
    dataViewIndexPatterns: string[],
    retryOpts?: RetryOnConflictOptions
  ): Promise<boolean> {
    return retryOnConflict(async () => {
      const raw = await this.findRaw();
      if (raw === undefined) {
        throw SavedObjectsErrorHelpers.createGenericNotFoundError(
          'No global state found for this namespace'
        );
      }
      if (raw.attributes.dataViewIndexPatterns !== undefined) {
        return false;
      }
      await this.replace(mergeOverrides(raw.attributes, { dataViewIndexPatterns }), raw.version);
      return true;
    }, retryOpts);
  }

  async init(initialState?: GlobalStateOverridesInput): Promise<EntityStoreGlobalState> {
    const raw = await this.findRaw();
    if (raw !== undefined) {
      // Installing another entity type must not change the extraction sources: only a refresh
      // does. A list is taken here only when none is saved yet.
      const { dataViewIndexPatterns, ...rest } = initialState ?? {};
      return this.update(
        raw.attributes.dataViewIndexPatterns === undefined
          ? { ...rest, dataViewIndexPatterns }
          : rest
      );
    }

    const id = this.getSavedObjectId();
    this.logger.debug(`Creating global state with id ${id}`);

    const { attributes } = await this.soClient.create<EntityStoreGlobalStateOverrides>(
      EntityStoreGlobalStateTypeName,
      EntityStoreGlobalStateOverrides.parse({
        ...initialState,
        logsExtraction: applyOverrides<Partial<LogExtractionConfig>>(
          {},
          initialState?.logsExtraction
        ),
        defaultsVersion: 'latest',
      }),
      { id }
    );

    return getWithLatestDefaults(attributes);
  }

  async update(
    overrides: GlobalStateOverridesInput,
    retryOpts?: RetryOnConflictOptions
  ): Promise<EntityStoreGlobalState> {
    // retries on version conflict, so concurrent writers
    // (e.g. the history snapshot task vs a config update) cannot overwrite each other
    return retryOnConflict(async () => {
      const raw = await this.findRaw();
      if (raw === undefined) {
        throw SavedObjectsErrorHelpers.createGenericNotFoundError(
          'No global state found for this namespace'
        );
      }
      return this.replace(mergeOverrides(raw.attributes, overrides), raw.version);
    }, retryOpts);
  }

  private async replace(
    overrides: EntityStoreGlobalStateOverrides,
    version?: string
  ): Promise<EntityStoreGlobalState> {
    const { attributes } = await this.soClient.update<EntityStoreGlobalStateOverrides>(
      EntityStoreGlobalStateTypeName,
      this.getSavedObjectId(),
      overrides,
      { refresh: 'wait_for', mergeAttributes: false, version }
    );

    return getWithLatestDefaults(attributes);
  }

  async delete(): Promise<void> {
    const so = await this.getSO();
    if (so === undefined) {
      return;
    }

    try {
      this.logger.debug(`Deleting global state with id ${so.id}`);
      await this.soClient.delete(EntityStoreGlobalStateTypeName, so.id);
    } catch (error) {
      if (Boom.isBoom(error, 404)) {
        return;
      }
      throw error;
    }
  }

  private getSavedObjectId(): string {
    return `${EntityStoreGlobalStateTypeName}-${this.namespace}`;
  }

  private async findRaw(): Promise<
    { attributes: EntityStoreGlobalStateOverrides; version?: string } | undefined
  > {
    const so = await this.getSO();
    if (so === undefined) {
      return undefined;
    }
    return { attributes: withValidLastError(so.attributes), version: so.version };
  }

  private async getSO(): Promise<SavedObject<EntityStoreGlobalStateOverrides> | undefined> {
    try {
      return await this.soClient.get<EntityStoreGlobalStateOverrides>(
        EntityStoreGlobalStateTypeName,
        this.getSavedObjectId()
      );
    } catch (error) {
      if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
        return undefined;
      }
      throw error;
    }
  }
}
