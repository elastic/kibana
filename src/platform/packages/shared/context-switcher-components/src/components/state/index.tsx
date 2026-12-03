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

type ContextSwitcherStoreProviderProps = Pick<ContextSwitcherState, 'spaces' | 'activeSpaceId' | 'environmentContext'>;

export const ContextSwitcherStoreProvider = ({ children, spaces, activeSpaceId, environmentContext }: PropsWithChildren<ContextSwitcherStoreProviderProps>) => {
    const StoreContext = useMemo(() => createSwitcherStoreContext(), []);
    const reducers = useMemo(() => createContextSwitcherStoreReducer(), []);
    
    const initialState = useMemo<ContextSwitcherState>(() => ({
        currentView: 'root' as const,
        spaces,
        activeSpaceId,
        environmentContext
    }), [spaces, activeSpaceId, environmentContext]);

    const store = useCreateStore({
        initialState,
        reducers
    });

    useEffect(() => {
        store.actions._setStoreState({ spaces });
    }, [spaces, store.actions]);

    const contextValue = useMemo(() => {
        const { _setStoreState, ...publicActions } = store.actions;

        return ({ state: store.state, actions: publicActions })
    }, [store]);

    return (
        <StoreContext.Provider value={contextValue}>
            {children}
        </StoreContext.Provider>
    );
};
