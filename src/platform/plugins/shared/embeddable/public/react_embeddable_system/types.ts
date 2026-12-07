/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  CanLockHoverActions,
  HasSerializableState,
  HasType,
  PublishesPhaseEvents,
  StateComparators,
} from '@kbn/presentation-publishing';
import type React from 'react';
import type { MaybePromise } from '@kbn/utility-types';
import type { DefaultPresentationPanelApi } from './panel_component/types';
import type { initializeDrilldownsManager } from '../drilldowns/drilldowns_manager';
import type { SerializedDrilldowns } from '../../server';
import type { PlacementStrategy } from './constants';

/**
 * The default embeddable API that all Embeddables must implement.
 *
 * Before adding anything to this interface, please be certain that it belongs in *every* embeddable.
 */
export interface DefaultEmbeddableApi<SerializedState extends object = object>
  extends
    DefaultPresentationPanelApi,
    HasType,
    PublishesPhaseEvents,
    HasSerializableState<SerializedState> {}

/**
 * Defines the subset of the default embeddable API that the `finalizeApi` method uses, which allows implementors
 * to omit aspects of the API that will be automatically added by `finalizeApi`.
 */
export type EmbeddableApiRegistration<
  SerializedState extends object = object,
  Api extends DefaultEmbeddableApi<SerializedState> = DefaultEmbeddableApi<SerializedState>,
> = Omit<Api, 'uuid' | 'parent' | 'type' | 'phase$' | 'relatedPanels$' | keyof CanLockHoverActions>;

export interface BuildEmbeddableProps<
  SerializedState extends object = object,
  Api extends DefaultEmbeddableApi<SerializedState> = DefaultEmbeddableApi<SerializedState>,
> {
  /**
   * Initial serialized state provided by the parent.
   */
  initialState: SerializedState;

  /**
   * A function that adds default & required methods to the passed API registration object.
   */
  finalizeApi: (apiRegistration: EmbeddableApiRegistration<SerializedState, Api>) => Api;

  /**
   * The UUID for this embeddable, which will be generated or provided by the parent.
   */
  uuid: string;

  /**
   * An optional parent API.
   */
  parentApi: unknown | undefined;

  /**
   *
   */
  initializeDrilldownsManager(
    embeddableUuid: string,
    state: SerializedDrilldowns
  ): ReturnType<typeof initializeDrilldownsManager>;
}

/**
 * The React Embeddable Factory interface is used to register a series of functions that
 * create and manage an embeddable instance.
 *
 * Embeddables are React components that manage their own state, can be serialized and
 * deserialized, and return an API that can be used to interact with them imperatively.
 **/
export interface EmbeddablePublicDefinition<
  SerializedState extends object = object,
  Api extends DefaultEmbeddableApi<SerializedState> = DefaultEmbeddableApi<SerializedState>,
> {
  /**
   * A unique key for the type of this embeddable. The React Embeddable Renderer will use this type
   * to find this factory.
   */
  type: string;

  /**
   * A required async function that builds your embeddable component and a linked API instance. The API
   * and component will be combined together by the ReactEmbeddableRenderer.
   */
  buildEmbeddable: (
    props: BuildEmbeddableProps<SerializedState, Api>
  ) => Promise<{ Component: React.FC<{}>; api: Api }>;

  /**
   * Returns comparators used to determine whether two serialized states are equal.
   */
  getComparators?: (embeddableState: SerializedState) => StateComparators<SerializedState>;

  /**
   * Provide placement hints to customize initial placement
   */
  getPlacementHints?: (serializedState?: SerializedState) => MaybePromise<{
    strategy?: PlacementStrategy;
    height?: number;
    width?: number;
  }>;

  /**
   * Whether this serialized state will wait on filters it must provide (e.g. a required control without
   * selections). Lets containers know before the children APIs are ready to prevent unnecessary fetching
   */
  isAwaitingFilters?: (serializedState: SerializedState) => MaybePromise<boolean>;

  /**
   * Provide layout contraints to customize resize behavior
   */
  layoutConstraints?: LayoutConstraints;

  /**
   * Determine whether an incoming embeddable state duplicates an existing embeddable state of the same type.
   */
  isDuplicate?: (incomingState: SerializedState, existingState: SerializedState) => boolean;

  /**
   * Returns the panel that replaces a panel of this type when a container loads it, or `undefined`
   * to keep it. The container uses the replacement as both the loaded and the last saved state.
   */
  getReplacementPanel?: (
    serializedState: SerializedState
  ) => MaybePromise<{ type: string; config: object } | undefined>;

  /**
   * Returns the panel to store in place of a panel of this type when a container saves it, or
   * `undefined` to store it unchanged. It reverses `getReplacementPanel` of the replaced type.
   */
  getPanelToSave?: (
    serializedState: SerializedState
  ) => { type: string; config: object } | undefined;
}

export type LayoutConstraints = {
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
};
