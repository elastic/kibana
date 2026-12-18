/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Role } from '@kbn/test-saml-auth';

/**
 * Time a Cloud login may spend waiting out a rate limit. Cloud Playwright projects add it to their
 * test timeout so the login does not use up the time of the test or hook that triggered it.
 */
export const CLOUD_LOGIN_RETRY_BUDGET_MS = 120_000;

export const PROJECT_DEFAULT_ROLES = new Map<string, Role>([
  ['es', 'developer'],
  ['security', 'editor'],
  ['oblt', 'editor'],
  ['vectordb', 'developer'],
]);
