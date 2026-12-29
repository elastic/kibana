/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigatorServiceAccountStatus } from '@kbn/nightshift-investigations-plugin/common';

/**
 * Nightshift is usable in a space once service accounts are on and its investigation entry point
 * is installed, enabled, and bound to the space's agent account.
 */
export const isNightshiftSetUp = (status: InvestigatorServiceAccountStatus | undefined): boolean =>
  status?.serviceAccountsEnabled === true &&
  status.installed === true &&
  status.enabled === true &&
  status.bound === true;
