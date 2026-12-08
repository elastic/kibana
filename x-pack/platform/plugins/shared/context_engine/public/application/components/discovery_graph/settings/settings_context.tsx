/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { DEFAULT_DISCOVERY_GRAPH_SETTINGS } from './defaults';
import type { DiscoveryGraphSettings } from './types';

interface DiscoveryGraphSettingsContextValue {
  settings: DiscoveryGraphSettings;
  setSettings: (update: (previous: DiscoveryGraphSettings) => DiscoveryGraphSettings) => void;
  resetSettings: () => void;
}

const noop = (): void => {};

// Without a provider (unit tests, isolated components) the defaults apply and edits are ignored.
const DiscoveryGraphSettingsContext = createContext<DiscoveryGraphSettingsContextValue>({
  settings: DEFAULT_DISCOVERY_GRAPH_SETTINGS,
  setSettings: noop,
  resetSettings: noop,
});

interface DiscoveryGraphSettingsProviderProps {
  initialSettings?: DiscoveryGraphSettings;
  children: React.ReactNode;
}

export const DiscoveryGraphSettingsProvider = ({
  initialSettings = DEFAULT_DISCOVERY_GRAPH_SETTINGS,
  children,
}: DiscoveryGraphSettingsProviderProps): React.ReactElement => {
  const [settings, setSettingsState] = useState(initialSettings);

  const resetSettings = useCallback(() => setSettingsState(DEFAULT_DISCOVERY_GRAPH_SETTINGS), []);

  const value = useMemo(
    () => ({ settings, setSettings: setSettingsState, resetSettings }),
    [settings, resetSettings]
  );

  return (
    <DiscoveryGraphSettingsContext.Provider value={value}>
      {children}
    </DiscoveryGraphSettingsContext.Provider>
  );
};

export const useDiscoveryGraphSettings = (): DiscoveryGraphSettingsContextValue =>
  useContext(DiscoveryGraphSettingsContext);
