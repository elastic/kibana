/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// When we introduce a new version we need to export a union of all the version schemas
export * from './v3/service';
export * from './v3/schema/common';
export * from './v3/schema/get';
export * from './v3/schema/create';
export * from './v3/schema/update';
export * from './v3/schema/search';
export type * from './v3/types';
