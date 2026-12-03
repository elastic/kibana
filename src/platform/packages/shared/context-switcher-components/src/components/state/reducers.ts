/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */


import type { PopoverViewId, SpaceItem, ContextSwitcherEnvironmentConfig } from '../types';

export interface ContextSwitcherState {
    readonly currentView: PopoverViewId;
    readonly spaces: SpaceItem[];
    readonly activeSpaceId: string;
    readonly environmentContext?: ContextSwitcherEnvironmentConfig;
}

export const createContextSwitcherStoreReducer = () => {
    return {
        _setStoreState(state: ContextSwitcherState, payload: Pick<ContextSwitcherState, 'spaces'>) {
            return {
                ...state,
                spaces: payload.spaces,
            }
        },
        setActiveSpaceId(state: ContextSwitcherState, payload: string) {
            return {
                ...state,
                activeSpaceId: payload
            }
        },
    }
}
