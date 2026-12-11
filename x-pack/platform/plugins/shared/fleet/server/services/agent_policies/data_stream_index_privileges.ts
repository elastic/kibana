/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { appContextService } from '../app_context';

const DATA_STREAM_ALLOWED_INDEX_PRIVILEGES = [
  'auto_configure',
  'create_doc',
  'maintenance',
  'monitor',
  'read',
];

/**
 * Index privileges a package data stream may contribute to an agent output key.
 * `read_cross_cluster` is only available outside serverless.
 */
export function getDataStreamAllowedIndexPrivileges(): Set<string> {
  const isServerless = appContextService.getCloud()?.isServerlessEnabled;
  return new Set([
    ...DATA_STREAM_ALLOWED_INDEX_PRIVILEGES,
    ...(isServerless ? [] : ['read_cross_cluster']),
  ]);
}
