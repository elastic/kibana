/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart } from '@kbn/core/public';
import type { ManagementSetup } from '@kbn/management-plugin/public';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import type { WorkflowsExtensionsPublicPluginSetup } from '@kbn/workflows-extensions/public';

export interface WebCrawlerSetupDependencies {
  management: ManagementSetup;
  workflowsExtensions?: WorkflowsExtensionsPublicPluginSetup;
}

export interface WebCrawlerStartDependencies {
  share: SharePluginStart;
}

export type WebCrawlerServices = CoreStart & WebCrawlerStartDependencies;
