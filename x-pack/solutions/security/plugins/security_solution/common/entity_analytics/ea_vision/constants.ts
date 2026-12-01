/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * EA vision design prototype — loading its mock data. The prototype loads it by itself: the pages
 * set the deployment up on a first visit and the server indexes the corpus, then keeps it fresh.
 */

/** What the server knows about the mock data of the space. */
export const EA_VISION_STATUS_URL = '/internal/security_solution/ea_vision/status' as const;
/** Indexes the corpus: entities, alerts and risk score history. */
export const EA_VISION_LOAD_URL = '/internal/security_solution/ea_vision/load' as const;

export const EA_VISION_ENTITY_TYPES = ['user', 'host', 'service'] as const;

/** Marks the prototype's alerts, so a reload replaces them and leaves any others alone. */
export const EA_VISION_ALERT_TAG = 'ea-vision-prototype';

export const EA_VISION_WATCHLIST_DESCRIPTIONS: Record<string, string> = {
  'Privileged users': 'Admins and accounts with standing elevated access',
  'Departing employees': 'People who gave notice or whose contract ends this quarter',
  'My custom watchlist': 'Entities picked for a closer look',
};

/** The risk modifier of a corpus watchlist. */
export const getEaVisionWatchlistRiskModifier = (name: string) =>
  name === 'Privileged users' ? 1.5 : 1.2;

export interface EaVisionStatus {
  /** When the corpus was last indexed; absent when the server has not indexed it. */
  loadedAt?: number;
  /** Entities in the store of the space, the prototype's or not. */
  entityCount: number;
  /** The space has alerts of the prototype, e.g. from the loader script. */
  hasPrototypeAlerts: boolean;
  hasAlertsIndex: boolean;
}

export interface EaVisionLoadRequest {
  /** The ids of the corpus watchlists by name. */
  watchlistIds: Record<string, string>;
}
