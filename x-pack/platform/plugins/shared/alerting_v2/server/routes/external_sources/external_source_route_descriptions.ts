/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const EXTERNAL_SOURCE_NOT_FOUND_DESCRIPTION =
  'Indicates an external source with the given ID does not exist.';

export const EXTERNAL_SOURCE_UPSERT_CONFLICT_DESCRIPTION =
  'Indicates the request changes the kind or type of an existing external source, or the external source was concurrently created or updated by another caller.';

export const EXTERNAL_SOURCE_VERSION_CONFLICT_DESCRIPTION =
  'Indicates the external source was concurrently updated by another caller.';

export const EXTERNAL_SOURCE_TYPE_UNAVAILABLE_DESCRIPTION =
  'Indicates the user does not have the required privileges, or the external source type is not available on this cluster (error code `EXTERNAL_SOURCE_TYPE_UNAVAILABLE`). A type is available when connectors can receive events and its connector type is registered, enabled in `xpack.actions.enabledActionTypes`, and allowed by the current license. Nothing is created.';

export const EXTERNAL_SOURCE_ALREADY_EXISTS_DESCRIPTION =
  'Indicates an external source with the given ID already exists.';
