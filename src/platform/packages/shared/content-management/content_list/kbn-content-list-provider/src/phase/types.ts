/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Render phase of a Content List.
 * @see {@link https://github.com/elastic/kibana/blob/main/docs-dev/content-list/states.md#render-phases | Render phases}
 */
export type ContentListPhase = 'initialLoad' | 'empty' | 'filtering' | 'filtered' | 'populated';
