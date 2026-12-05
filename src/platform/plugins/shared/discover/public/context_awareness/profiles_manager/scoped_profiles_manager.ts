/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject, combineLatest, map, skip } from 'rxjs';
import type { DataTableRecord } from '@kbn/discover-utils';
import { isEqual } from 'lodash';
import { isOfAggregateQueryType } from '@kbn/es-query';
import { AbortReason } from '@kbn/kibana-utils-plugin/common';
import type { ContextWithProfileId } from '../profile_service';
import type {
  DataSourceContext,
  DataSourceProfileProviderParams,
  DataSourceProfileService,
} from '../profiles/data_source_profile';
import type { AppliedProfile } from '../composable_profile';
import type { ContextAwarenessToolkit } from '../toolkit';
import type {
  DocumentContext,
  DocumentProfileProviderParams,
  DocumentProfileService,
} from '../profiles/document_profile';
import type { RootContext } from '../profiles/root_profile';
import type { ScopedDiscoverEBTManager } from '../../ebt_manager';
import { logResolutionError } from './utils';
import { DataSourceType, isDataSourceType } from '../../../common/data_sources';
import type { ProfileStateMap } from '../../../common/context_awareness';
import { ContextualProfileLevel } from './consts';
import { recordHasContext } from './record_has_context';

interface SerializedDataSourceProfileParams {
  dataViewId: string | undefined;
  esqlQuery: string | undefined;
  profileState: ProfileStateMap | undefined;
}

export interface DataTableRecordWithContext extends DataTableRecord {
  context: ContextWithProfileId<DocumentContext>;
}

/**
 * Options for the `getProfiles` method
 */
export interface GetProfilesOptions {
  /**
   * The data table record to use for the document profile
   */
  record?: DataTableRecord;
}

/**
 * Result returned from data source profile resolution.
 */
export interface ResolveDataSourceProfileResult {
  /**
   * Whether the resolved data source profile differs from the previously active profile.
   */
  didProfileChange: boolean;
  /**
   * Whether it's the first data source profile resolved since the manager was created.
   */
  isFirstResolution: boolean;
}

const profileLabels = (context: { profileId: string; telemetryLabels?: string[] }) =>
  context.telemetryLabels ?? [context.profileId];

const dedupeProfiles = (profiles: string[]) => [...new Set(profiles)];

const serializeDataSourceProfileParams = (
  params: Omit<DataSourceProfileProviderParams, 'rootContext'>
): SerializedDataSourceProfileParams => {
  return {
    dataViewId: isDataSourceType(params.dataSource, DataSourceType.DataView)
      ? params.dataSource.dataViewId
      : undefined,
    esqlQuery:
      isDataSourceType(params.dataSource, DataSourceType.Esql) &&
      isOfAggregateQueryType(params.query)
        ? params.query.esql
        : undefined,
    profileState: params.profileState,
  };
};

export class ScopedProfilesManager {
  private readonly dataSourceContext$: BehaviorSubject<ContextWithProfileId<DataSourceContext>>;
  private cachedRootContext: ContextWithProfileId<RootContext>;
  private cachedRootProfile: AppliedProfile;
  private dataSourceProfile: AppliedProfile;
  private prevDataSourceProfileParams?: SerializedDataSourceProfileParams;
  private dataSourceProfileAbortController?: AbortController;

  constructor(
    private readonly rootContext$: BehaviorSubject<ContextWithProfileId<RootContext>>,
    private readonly getRootProfile: () => AppliedProfile,
    private readonly dataSourceProfileService: DataSourceProfileService,
    private readonly documentProfileService: DocumentProfileService,
    private readonly scopedEbtManager: ScopedDiscoverEBTManager,
    private readonly toolkit: ContextAwarenessToolkit
  ) {
    this.dataSourceContext$ = new BehaviorSubject(dataSourceProfileService.defaultContext);
    this.cachedRootContext = this.rootContext$.getValue();
    this.cachedRootProfile = this.getRootProfile();

    this.dataSourceProfile = dataSourceProfileService.getProfile({
      context: this.dataSourceContext$.getValue(),
      toolkit,
    });

    this.dataSourceContext$.pipe(skip(1)).subscribe((context) => {
      this.dataSourceProfile = dataSourceProfileService.getProfile({
        context,
        toolkit,
      });
    });
  }

  /**
   * Whether this manager has completed at least one data source profile resolution
   */
  public hasResolvedDataSourceProfile() {
    return this.prevDataSourceProfileParams !== undefined;
  }

  /**
   * Resolves the data source context profile
   * @param params The data source profile provider parameters
   * @param onBeforeChange An optional callback to be invoked before changing the context
   */
  public async resolveDataSourceProfile(
    params: Omit<DataSourceProfileProviderParams, 'rootContext'>,
    onBeforeChange?: () => void
  ): Promise<ResolveDataSourceProfileResult> {
    const serializedParams = serializeDataSourceProfileParams(params);
    const isFirstResolution = !this.hasResolvedDataSourceProfile();

    if (isEqual(this.prevDataSourceProfileParams, serializedParams)) {
      return { didProfileChange: false, isFirstResolution };
    }

    const abortController = new AbortController();
    this.dataSourceProfileAbortController?.abort(AbortReason.REPLACED);
    this.dataSourceProfileAbortController = abortController;

    let context = this.dataSourceProfileService.defaultContext;

    try {
      context = await this.dataSourceProfileService.resolve({
        ...params,
        rootContext: this.rootContext$.getValue(),
      });
    } catch (e) {
      logResolutionError(ContextualProfileLevel.dataSourceLevel, serializedParams, e);
    }

    if (abortController.signal.aborted) {
      return { didProfileChange: false, isFirstResolution };
    }

    const didProfileChange =
      isFirstResolution || this.dataSourceContext$.getValue().profileId !== context.profileId;

    onBeforeChange?.();
    this.trackActiveProfiles(this.rootContext$.getValue(), context);
    this.dataSourceContext$.next(context);
    this.prevDataSourceProfileParams = serializedParams;

    return { didProfileChange, isFirstResolution };
  }

  /**
   * Resolves the document context profile for a given data table record
   * @param params The document profile provider parameters
   * @returns The data table record with a resolved document context
   */
  public resolveDocumentProfile(
    params: Omit<DocumentProfileProviderParams, 'rootContext' | 'dataSourceContext'>
  ) {
    let context: ContextWithProfileId<DocumentContext> | undefined;

    return new Proxy(params.record, {
      has: (target, prop) => prop === 'context' || Reflect.has(target, prop),
      get: (target, prop, receiver) => {
        if (prop !== 'context') {
          return Reflect.get(target, prop, receiver);
        }

        if (!context) {
          try {
            context = this.documentProfileService.resolve({
              ...params,
              rootContext: this.rootContext$.getValue(),
              dataSourceContext: this.dataSourceContext$.getValue(),
            });
          } catch (e) {
            logResolutionError(
              ContextualProfileLevel.documentLevel,
              { recordId: params.record.id },
              e
            );
            context = this.documentProfileService.defaultContext;
          }
        }

        this.scopedEbtManager.trackContextualProfileResolvedEvent({
          contextLevel: ContextualProfileLevel.documentLevel,
          profileId: context.profileId,
        });

        return context;
      },
    });
  }

  /**
   * Retrieves an array of the resolved profiles
   * @param options Options for getting the profiles
   * @returns The resolved profiles
   */
  public getProfiles({ record }: GetProfilesOptions = {}) {
    const rootContext = this.rootContext$.getValue();

    if (this.cachedRootContext !== rootContext) {
      this.cachedRootContext = rootContext;
      this.cachedRootProfile = this.getRootProfile();
    }

    return [
      this.cachedRootProfile,
      this.dataSourceProfile,
      this.documentProfileService.getProfile({
        context: recordHasContext(record)
          ? record.context
          : this.documentProfileService.defaultContext,
        toolkit: this.toolkit,
      }),
    ];
  }

  /**
   * Retrieves an observable of the resolved profiles that emits when the profiles change
   * @param options Options for getting the profiles
   * @returns The resolved profiles as an observable
   */
  public getProfiles$(options: GetProfilesOptions = {}) {
    return combineLatest([this.rootContext$, this.dataSourceContext$]).pipe(
      map(() => this.getProfiles(options))
    );
  }

  public getContexts() {
    return {
      rootContext: this.rootContext$.getValue(),
      dataSourceContext: this.dataSourceContext$.getValue(),
    };
  }

  /**
   * Tracks the active profiles in the EBT context
   */
  private trackActiveProfiles(
    rootContext: ContextWithProfileId<RootContext>,
    dataSourceContext: ContextWithProfileId<DataSourceContext>
  ) {
    const dscProfiles = dedupeProfiles([
      ...profileLabels(rootContext),
      ...profileLabels(dataSourceContext),
    ]);

    this.scopedEbtManager.trackContextualProfileResolvedEvent({
      contextLevel: ContextualProfileLevel.rootLevel,
      profileId: rootContext.profileId,
    });
    this.scopedEbtManager.trackContextualProfileResolvedEvent({
      contextLevel: ContextualProfileLevel.dataSourceLevel,
      profileId: dataSourceContext.profileId,
    });

    this.scopedEbtManager.updateProfilesContextWith(dscProfiles);
  }
}
