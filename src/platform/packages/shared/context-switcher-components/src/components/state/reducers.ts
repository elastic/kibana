/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */


import type { SpaceItem, ContextSwitcherEnvironmentConfig } from '../types';

export interface ContextSwitcherState {
    readonly allowSpaceSolutionVisibility: boolean;
    readonly spaces: SpaceItem[];
    readonly activeSpaceId: string;
    readonly environmentContext?: ContextSwitcherEnvironmentConfig;
}

/** The part of the state that is owned by the `ContextSwitcher` props and kept in sync with them. */
export type ContextSwitcherSyncedState = Pick<
    ContextSwitcherState,
    'allowSpaceSolutionVisibility' | 'spaces' | 'activeSpaceId' | 'environmentContext'
>;

export const createContextSwitcherStoreReducer = () => {
    return {
        /**
         * Syncs the prop-owned state into the store.
         * Returns the same state when nothing changed so React skips the re-render.
         */
        _setStoreState(state: ContextSwitcherState, payload: ContextSwitcherSyncedState) {
            if (
                state.spaces === payload.spaces &&
                state.activeSpaceId === payload.activeSpaceId &&
                state.environmentContext === payload.environmentContext &&
                state.allowSpaceSolutionVisibility === payload.allowSpaceSolutionVisibility
            ) {
                return state;
            }

            return {
                ...state,
                spaces: payload.spaces,
                activeSpaceId: payload.activeSpaceId,
                environmentContext: payload.environmentContext,
                allowSpaceSolutionVisibility: payload.allowSpaceSolutionVisibility,
            };
        },
    }
}
