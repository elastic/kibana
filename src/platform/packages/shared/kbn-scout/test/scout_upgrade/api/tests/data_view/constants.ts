/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const DATA_VIEW_TITLE = 'scout-upgrade-data-view-*';
export const DATA_VIEW_NAME = 'Scout upgrade data view';
export const INDEX_NAME = 'scout-upgrade-data-view-docs';
export const DOCUMENT_COUNT = 3;

export interface DataViewResponse {
  data_view: { id: string; title: string; name: string };
}
