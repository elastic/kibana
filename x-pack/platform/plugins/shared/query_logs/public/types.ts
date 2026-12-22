/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CloudSetup } from '@kbn/cloud-plugin/public';
import type { ManagementSetup } from '@kbn/management-plugin/public';
import type { SharePluginStart } from '@kbn/share-plugin/public';

export interface QueryLogsStartDependencies {
  share: SharePluginStart;
}

export interface QueryLogsSetupDependencies {
  management: ManagementSetup;
  cloud?: CloudSetup;
}

export type QueryLogsPluginSetup = Record<string, never>;

export type QueryLogsPluginStart = Record<string, never>;
