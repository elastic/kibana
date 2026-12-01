/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Evals gate test: no behaviour change.

import { ApiPrivileges } from '@kbn/core-security-server';

export const ESCALATIONS_API_PRIVILEGE_READ = ApiPrivileges.read('escalations');
export const ESCALATIONS_API_PRIVILEGE_MANAGE = ApiPrivileges.manage('escalations');

/** Escalations read per status when a list is filtered by entity or summarised as Impact pills. */
export const MAX_ESCALATIONS_SCAN = 1_000;
