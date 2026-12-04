/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Server-side copies of UI wording (public/siem_migrations/common/translations/file_upload_error.ts,
// public/siem_migrations/rules/service/translations.ts). Those modules are public-only; keep in sync.
export const INVALID_JSON_ERROR_MESSAGE = 'The file does not contain valid JSON';
export const INVALID_SENTINEL_RESOURCES_ERROR_MESSAGE =
  'The file does not contain valid Sentinel rules. Rules file must conform to ARM templates exported by Sentinel';
export const EMPTY_RULES_ERROR_MESSAGE = 'Can not create a migration without rules';
