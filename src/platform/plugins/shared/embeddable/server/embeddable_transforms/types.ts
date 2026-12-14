/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ZodObjectType } from '@kbn/zod';
import type { SavedObjectReference } from '@kbn/core/types';
import type { SavedObjectsClientContract } from '@kbn/core/server';
import type { MaybePromise } from '@kbn/utility-types';
import type { StateComparators } from '@kbn/presentation-publishing';
import type { DrilldownTransforms } from '../../common';
import type { GetDrilldownsSchemaFnType } from '../drilldowns/types';

export type EmbeddableTransforms<
  StoredEmbeddableState extends object = object,
  EmbeddableState extends object = object,
> = {
  /**
   * Converts StoredEmbeddableState and injects references into EmbeddableState
   * @param storedState
   * @param panelReferences Panel references - BWC issue where panel references can not be determined for by-value panels created in 7.12
   *                                           Use containerReferences to look for missing panel references
   * @param containerReferences Container references
   * @returns EmbeddableState
   */
  transformOut?: (
    storedState: StoredEmbeddableState,
    panelReferences?: SavedObjectReference[],
    containerReferences?: SavedObjectReference[],
    /**
     * @deprecated ID is passed as an argument for legacy reference names that require it
     * to fetch their old references. It should not be used for new reference names.
     */
    id?: string
  ) => EmbeddableState;
  /**
   * Converts EmbeddableState into StoredEmbeddableState and extracts references
   */
  transformIn?: (state: EmbeddableState) => {
    state: StoredEmbeddableState;
    references?: SavedObjectReference[];
  };
};

export type EmbeddableServerDefinition<
  StoredEmbeddableState extends object = object,
  EmbeddableState extends object = object,
> = {
  /**
   * Title displayed in Open API documenation
   */
  title: string;

  /**
   * Transforms decouple REST API state from stored state,
   * allowing embeddables to have one shape for REST APIs and another for storage.
   * Embeddable containers, such as dashboard, use transforms to convert EmbeddableState into StoreEmbeddableState and vice versa.
   * On read, transformOut is used to convert StoredEmbeddableState and inject references into EmbeddableState.
   * On write, transformIn is used to extract references and convert EmbeddableState into StoredEmbeddableState.
   **/
  getTransforms?: (
    drilldownTransforms: DrilldownTransforms
  ) => EmbeddableTransforms<StoredEmbeddableState, EmbeddableState>;

  /**
   * Embeddable containers that include embeddable state in REST APIs, such as dashboard,
   * use schemas to
   * 1) Include embeddable state schemas in OpenAPI Specification (OAS) documenation.
   * 2) Validate embeddable state, failing requests when schema validation fails.
   * 3) Apply defaults to embeddable state
   *
   * EmbeddableState is expected to be TypeOf<typeof schema>
   */
  // TODO - make required once all embeddables have schemas
  getSchema?: (getDrilldownsSchema: GetDrilldownsSchemaFnType) => ZodObjectType | undefined;

  /**
   * Optional schema used instead of `getSchema` when the embeddable can be pinned.
   * Only provide this when pinned panels support state that non-pinned panels do not
   */
  getPinnedSchema?: (getDrilldownsSchema: GetDrilldownsSchemaFnType) => ZodObjectType | undefined;

  /**
   * Returns comparators used to determine whether two states are equal.
   * Containers, such as dashboard, use comparators to compare embeddable state.
   * May be async so comparator code can be loaded on demand instead of with the plugin.
   * Keep in sync with the comparators returned by the embeddable public definition.
   */
  getComparators?: (
    embeddableState: EmbeddableState
  ) => MaybePromise<StateComparators<EmbeddableState>>;

  /**
   * Throws error when panel config is not supported.
   */
  throwOnUnmappedPanel?: (config: EmbeddableState) => void;

  /**
   * Returns, or resolves to, the panel that replaces a panel of this type when containers read it, or `undefined` to keep it.
   */
  getReplacementPanel?: (
    state: EmbeddableState,
    context: ReplacementPanelContext
  ) => MaybePromise<EmbeddablePanel | undefined>;

  /**
   * Returns the panel that containers store in place of a panel of this type when they save it, or `undefined` to store it as it is.
   */
  getPanelToStore?: (state: EmbeddableState) => EmbeddablePanel | undefined;
};

/**
 * A panel's type and config, as containers, such as dashboard, read and save them.
 */
export interface EmbeddablePanel {
  type: string;
  config: object;
}

/**
 * Passed to `getReplacementPanel`.
 */
export interface ReplacementPanelContext {
  /**
   * The requesting user's saved objects client, present only on reads such as a dashboard read.
   */
  savedObjectsClient?: SavedObjectsClientContract;
}
