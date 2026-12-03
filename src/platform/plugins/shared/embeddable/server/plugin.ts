/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  CoreSetup,
  CoreStart,
  Plugin,
  PluginInitializerContext,
  RequestHandlerContext,
} from '@kbn/core/server';
import { identity } from 'lodash';
import { distinctUntilChanged, skip } from 'rxjs';

import type {
  PersistableStateService,
  PersistableStateMigrateFn,
  MigrateFunctionsObject,
  PersistableState,
} from '@kbn/kibana-utils-plugin/common';
import type { ZodObjectType } from '@kbn/zod';
import type { StateComparators } from '@kbn/presentation-publishing';
import type {
  EmbeddableFactoryRegistry,
  LegacyEmbeddablePersistableStateDefinition,
} from './types';
import type { EmbeddableStateWithType } from './persistable_state/types';
import {
  getExtractFunction,
  getInjectFunction,
  getMigrateFunction,
  getTelemetryFunction,
} from './persistable_state';
import { getAllMigrations } from './persistable_state/get_all_migrations';
import type { EmbeddableTransforms } from '../common';
import type { DrilldownSetup, DrilldownState } from './drilldowns/types';
import { getDrilldownRegistry } from './drilldowns/registry';
import type { EmbeddableServerDefinition } from './embeddable_transforms/types';
import { getEmbeddableServerRegistry } from './embeddable_transforms/registry';
import { registerSearchRoute } from './search_route';

export interface EmbeddableSetup extends PersistableStateService<EmbeddableStateWithType> {
  /**
   * Registers legacy persistable state handlers (migrations, inject, extract, telemetry)
   * for an embeddable type.
   * Embeddable state is stored inside other saved objects (for example by-value dashboard panels),
   * so those saved objects' migrations call getAllMigrations to run the migrations registered here.
   * Registration is still required so that saved objects migrated or imported from older versions
   * have their embedded state migrated.
   * @deprecated Since 8.10.0. New saved object migrations are no longer allowed
   * (see globalSwitchToModelVersionAt), so do not register new handlers. Existing
   * registrations only support state stored by older versions.
   * Use registerEmbeddableServerDefinition instead. Its transforms (transformIn/transformOut)
   * replace inject and extract and are the new location for migrations.
   */
  registerLegacyPersistableState: (factory: LegacyEmbeddablePersistableStateDefinition) => void;
  /*
   * Use registerDrilldown to register transforms and schema for a drilldown type.
   */
  registerDrilldown: <
    StoredState extends DrilldownState = DrilldownState,
    State extends DrilldownState = DrilldownState,
  >(
    type: string,
    drilldown: DrilldownSetup<StoredState, State>
  ) => void;
  /**
   * Registers an embeddable server defintion.
   * Be sure to register an embeddable public definition for this type.
   */
  registerEmbeddableServerDefinition: (
    type: string,
    transforms: EmbeddableServerDefinition<any, any>
  ) => void;
  getAllMigrations: () => MigrateFunctionsObject;
}

export type EmbeddableStart = PersistableStateService<EmbeddableStateWithType> & {
  /**
   * Returns all embeddable schemas registered with registerEmbeddableServerDefinition.
   */
  getAllEmbeddableSchemas: () => { [key: string]: { schema: ZodObjectType; title: string } };

  /**
   * Returns comparators registered with registerEmbeddableServerDefinition for the embeddable type.
   * Resolves to undefined when the type is not registered or does not provide comparators.
   */
  getComparators: (
    type: string,
    embeddableState: object
  ) => Promise<StateComparators<object> | undefined>;

  getTransforms: (type: string) =>
    | (EmbeddableTransforms & {
        schema?: ZodObjectType;
        throwOnUnmappedPanel?: EmbeddableServerDefinition['throwOnUnmappedPanel'];
      })
    | undefined;
};

export class EmbeddableServerPlugin implements Plugin<EmbeddableSetup, EmbeddableStart> {
  private readonly embeddableFactories: EmbeddableFactoryRegistry = new Map();
  private migrateFn: PersistableStateMigrateFn | undefined;
  private drilldownRegistry = getDrilldownRegistry();
  private transformsRegistry = getEmbeddableServerRegistry(this.drilldownRegistry);

  constructor(private readonly initializerContext: PluginInitializerContext) {}

  public setup(core: CoreSetup): EmbeddableSetup {
    this.migrateFn = getMigrateFunction(this.getEmbeddableFactory);

    const unversionedRouter = core.http.createRouter<RequestHandlerContext>();
    registerSearchRoute(unversionedRouter);

    return {
      registerLegacyPersistableState: this.registerLegacyPersistableState,
      registerDrilldown: this.drilldownRegistry
        .registerDrilldown as EmbeddableSetup['registerDrilldown'],
      registerEmbeddableServerDefinition:
        this.transformsRegistry.registerEmbeddableServerDefinition,
      telemetry: getTelemetryFunction(this.getEmbeddableFactory),
      extract: getExtractFunction(this.getEmbeddableFactory),
      inject: getInjectFunction(this.getEmbeddableFactory),
      getAllMigrations: () =>
        getAllMigrations(Array.from(this.embeddableFactories.values()), this.migrateFn!),
    };
  }

  public start(core: CoreStart): EmbeddableStart {
    // Changing lens.apiFormat feature flag changes output of lens getSchema, so
    // we cannot use the cached value.
    // The fallback must match Lens' own (`false`, or `true` in dev mode) so an explicit override
    // of the dev default is seen as a change and resets the cache.
    // TODO: remove when lens.apiFormat feature flag is removed.
    core.featureFlags
      .getBooleanValue$('lens.apiFormat', this.initializerContext.env.mode.dev)
      .pipe(skip(1), distinctUntilChanged())
      .subscribe((lensApiFormatFlag) => {
        this.transformsRegistry.resetCache();
      });

    return {
      getAllEmbeddableSchemas: this.transformsRegistry.getAllEmbeddableSchemas,
      getTransforms: this.transformsRegistry.getEmbeddableTransforms,
      getComparators: this.transformsRegistry.getComparators,
      telemetry: getTelemetryFunction(this.getEmbeddableFactory),
      extract: getExtractFunction(this.getEmbeddableFactory),
      inject: getInjectFunction(this.getEmbeddableFactory),
      getAllMigrations: () =>
        getAllMigrations(Array.from(this.embeddableFactories.values()), this.migrateFn!),
    };
  }

  public stop() {}

  private registerLegacyPersistableState = (
    factory: LegacyEmbeddablePersistableStateDefinition
  ) => {
    if (this.embeddableFactories.has(factory.id)) {
      throw new Error(
        `Embeddable factory [embeddableFactoryId = ${factory.id}] already registered in Embeddables API.`
      );
    }
    this.embeddableFactories.set(factory.id, {
      id: factory.id,
      telemetry: factory.telemetry || ((state, stats) => stats),
      inject: factory.inject || identity,
      extract: factory.extract || ((state: EmbeddableStateWithType) => ({ state, references: [] })),
      migrations: factory.migrations || {},
    });
  };

  private getEmbeddableFactory = (
    embeddableFactoryId: string
  ): PersistableState<EmbeddableStateWithType> => {
    return (
      this.embeddableFactories.get(embeddableFactoryId) || {
        telemetry: (
          state: EmbeddableStateWithType,
          stats: Record<string, string | number | boolean>
        ) => stats,
        inject: (state: EmbeddableStateWithType) => state,
        extract: (state: EmbeddableStateWithType) => {
          return { state, references: [] };
        },
        migrations: {},
      }
    );
  };
}
