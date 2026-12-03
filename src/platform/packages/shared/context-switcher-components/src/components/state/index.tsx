/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */


import type { PropsWithChildren} from 'react';
import React, { createContext, useContext, useEffect, useMemo } from 'react';
import once from 'lodash/once';
import { useCreateStore } from './store';
import { createContextSwitcherStoreReducer, type ContextSwitcherState } from './reducers';

type ContextSwitcherStore = ReturnType<typeof useCreateStore<ContextSwitcherState, Omit<ReturnType<typeof createContextSwitcherStoreReducer>, '_setStoreState'>>>;

export const createSwitcherStoreContext = once(() => createContext<ContextSwitcherStore | null>(null));

export const useContextSwitcherStore = () => {
    const store = useContext(createSwitcherStoreContext());

    if (!store) {
        throw new Error('useContextSwitcherStore is required to be used within a ContextSwitcherStoreProvider');
    }

    return store;
};

export const useContextSwitcherActions = () => {
    const ctx = useContextSwitcherStore();
    return ctx.actions;
};

export const useContextSwitcherState = () => {
    const ctx = useContextSwitcherStore();
    return ctx.state;
};

type ContextSwitcherStoreProviderProps = Pick<ContextSwitcherState, 'spaces' | 'activeSpaceId' | 'environmentContext' | 'allowSpaceSolutionVisibility'>;

export const ContextSwitcherStoreProvider = ({ children, spaces, activeSpaceId, environmentContext, allowSpaceSolutionVisibility }: PropsWithChildren<ContextSwitcherStoreProviderProps>) => {
    const StoreContext = useMemo(() => createSwitcherStoreContext(), []);
    const reducers = useMemo(() => createContextSwitcherStoreReducer(), []);
    
    const initialState = useMemo<ContextSwitcherState>(() => ({
        spaces,
        activeSpaceId,
        environmentContext,
        allowSpaceSolutionVisibility
    }), [spaces, activeSpaceId, environmentContext, allowSpaceSolutionVisibility]);

    const store = useCreateStore({
        initialState,
        reducers
    });

    const { state, actions } = store;

    // Keep the store in sync with the props, e.g. spaces that load after the first render
    // or an active space that changes after a selection.
    useEffect(() => {
        actions._setStoreState({
            spaces,
            activeSpaceId,
            environmentContext,
            allowSpaceSolutionVisibility,
        });
    }, [actions, spaces, activeSpaceId, environmentContext, allowSpaceSolutionVisibility]);

    const contextValue = useMemo(() => {
        const { _setStoreState, ...publicActions } = actions;

        return { state, actions: publicActions };
    }, [state, actions]);

    return (
        <StoreContext.Provider value={contextValue}>
            {children}
        </StoreContext.Provider>
    );
};
