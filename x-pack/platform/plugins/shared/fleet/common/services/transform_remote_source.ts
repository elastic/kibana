/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * `_meta` key under which Fleet records the remote-cluster source index expressions it removed
 * from a transform's source at install time.
 */
export const TRANSFORM_REMOVED_REMOTE_SOURCE_INDICES_META_KEY =
  'fleet_removed_remote_source_indices';
