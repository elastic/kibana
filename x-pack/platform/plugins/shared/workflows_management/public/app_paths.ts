/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Paths of the pages of the app, shared by its routes and the links to them. */
export const APP_PATHS = {
  /** Two segments, so that no workflow id, served at `/:id`, can be shadowed by it. */
  secrets: '/manage/secrets',
} as const;
