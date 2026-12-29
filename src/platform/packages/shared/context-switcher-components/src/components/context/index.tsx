/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PropsWithChildren } from 'react';
import React, { createContext, useContext, useMemo } from 'react';
import once from 'lodash/once';
import type { SpaceItem, ContextSwitcherEnvironmentConfig } from '../types';

export interface ContextSwitcherState {
  readonly allowSpaceSolutionVisibility: boolean;
  readonly spaces: SpaceItem[];
  readonly activeSpace: SpaceItem;
  readonly environmentContext?: ContextSwitcherEnvironmentConfig;
}

export const createSwitcherStoreContext = once(() =>
  createContext<ContextSwitcherState | null>(null)
);

export const useContextSwitcherState = () => {
  const contextSwitcherState = useContext(createSwitcherStoreContext());

  if (!contextSwitcherState) {
    throw new Error(
      'useContextSwitcherState is required to be used within a ContextSwitcherStoreProvider'
    );
  }

  return contextSwitcherState;
};

export const ContextSwitcherStateProvider = ({
  children,
  ...contextSwitcherState
}: PropsWithChildren<ContextSwitcherState>) => {
  const ContextSwitcherStateContext = useMemo(() => createSwitcherStoreContext(), []);

  return (
    <ContextSwitcherStateContext.Provider value={contextSwitcherState}>
      {children}
    </ContextSwitcherStateContext.Provider>
  );
};
