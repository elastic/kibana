/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const PLUGIN_ID = 'discover';
export const APP_ICON = 'productDiscover';

export { APP_STATE_URL_KEY, GLOBAL_STATE_URL_KEY } from './constants';
export { DISCOVER_APP_LOCATOR } from './app_locator';
export {
  CHANGE_POINT_GRID_EMBEDDABLE_TYPE,
  CHANGE_POINT_GRID_MAX_SERIES,
} from './embeddable/change_point_grid';
export type {
  DiscoverAppLocator,
  DiscoverAppLocatorParams,
  MainHistoryLocationState,
} from './app_locator';

export type { DiscoverESQLLocator, DiscoverESQLLocatorParams } from './esql_locator';

export {
  DISCOVER_COMPANION_CHANNEL_NAME,
  DISCOVER_COMPANION_WINDOW_NAME,
} from './companion_channel';
export type {
  DiscoverCompanionAck,
  DiscoverCompanionAddFilterRequest,
  DiscoverCompanionMessage,
  DiscoverCompanionOpenTabRequest,
  DiscoverCompanionRequest,
  DiscoverCompanionTimeRange,
} from './companion_channel';

export type {
  DiscoverSessionEmbeddableByReferenceState,
  DiscoverSessionEmbeddableByValueState,
  DiscoverSessionEmbeddableState,
  NonPersistedDisplayOptions,
  SearchEmbeddableState,
} from './embeddable/types';
