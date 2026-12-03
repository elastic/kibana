/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Whether a data source or dataset is open (queryable) or closed. */
export type ResourceState = 'open' | 'closed';

/** Elasticsearch action (`_open` / `_close`) that changes a data source's or dataset's state. */
export type ResourceStateAction = 'open' | 'close';
