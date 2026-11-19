/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ReactNode } from 'react';
import React, { createContext, useContext } from 'react';

const SecondaryAppHeaderContext = createContext(false);

/**
 * Wraps an app rendered in the secondary slot. Its headers stay in place and leave Chrome's header
 * slot, top bar, and secondary nav toggle to the primary app.
 */
export const SecondaryAppHeaderScope = ({ children }: { children: ReactNode }) => (
  <SecondaryAppHeaderContext.Provider value={true}>{children}</SecondaryAppHeaderContext.Provider>
);

export const useIsSecondaryAppHeader = (): boolean => useContext(SecondaryAppHeaderContext);
