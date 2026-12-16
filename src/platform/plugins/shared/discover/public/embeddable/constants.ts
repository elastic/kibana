/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { SEARCH_EMBEDDABLE_TYPE } from '@kbn/discover-utils';

//
// Do not change constant value - part of public REST APIs
//
export const LEGACY_LOG_STREAM_EMBEDDABLE = 'log_stream';

export const ACTION_VIEW_SAVED_SEARCH = 'ACTION_VIEW_SAVED_SEARCH';

export const ACTION_OPEN_IN_DISCOVER = 'ACTION_OPEN_IN_DISCOVER';

/** Matches Discover Enhanced's explore action. This plugin cannot import that package. */
export const ACTION_EXPLORE_DATA = 'ACTION_EXPLORE_DATA';

export const ACTION_ADD_DISCOVER_SESSION_PANEL = 'ACTION_ADD_DISCOVER_SESSION_PANEL';

export const DEFAULT_HEADER_ROW_HEIGHT_LINES = 3;
