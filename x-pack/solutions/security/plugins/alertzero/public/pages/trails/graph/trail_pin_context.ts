/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext } from 'react';

export interface TrailPinContextValue {
  /** The alert the trail is pinned to, when it names an alert of the trail. */
  pinnedAlertId?: string;
  /** Pins the alert; the previously pinned one, if any, is replaced. */
  pin: (alertId: string) => void;
  unpin: () => void;
}

/**
 * What an alert row needs to pin its alert. Without a provider (a card rendered on its own) the rows
 * show no pin control.
 */
export const TrailPinContext = createContext<TrailPinContextValue | undefined>(undefined);
