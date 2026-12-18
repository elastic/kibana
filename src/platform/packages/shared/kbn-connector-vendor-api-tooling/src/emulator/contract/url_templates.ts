/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * A variable of a URL or path template, such as `{id}`, capturing its name. Not global, so it
 * holds no state; `new RegExp(TEMPLATE_VARIABLE, 'g')` matches every variable.
 */
export const TEMPLATE_VARIABLE = /\{([^{}]+)\}/;

/** An absolute URL, or template, split into its origin and the rest. */
export const URL_ORIGIN = /^([a-z][a-z\d+.-]*:\/\/[^/?#]*)(.*)$/i;
