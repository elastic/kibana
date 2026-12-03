/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Capitalizes the first letter of every word ("Recommended actions" -> "Recommended Actions"). */
export const toTitleCase = (text: string): string => text.replace(/\b\w/g, (c) => c.toUpperCase());
