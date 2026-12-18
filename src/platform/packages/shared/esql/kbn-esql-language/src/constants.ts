/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const TRANSFORMATIONAL_COMMANDS = ['keep', 'stats', 'promql', 'describe'];
/** The source commands that read indices, data streams and aliases. */
export const INDEX_PATTERN_COMMANDS = ['from', 'ts', 'eql'];
export const MAX_PRELOADED_RESOURCE_ITEMS = 200;
export const MAX_PRELOADED_RESOURCE_PAYLOAD = 20000;
