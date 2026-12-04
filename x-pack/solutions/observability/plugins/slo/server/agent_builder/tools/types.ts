/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import type { SecurityPluginSetup } from '@kbn/security-plugin/server';
import type { SloClient } from '../../client';

export interface SloToolDeps {
  getSloClient: (request: KibanaRequest) => Promise<SloClient>;
  getLicensing: () => Promise<LicensingPluginStart>;
  authz?: SecurityPluginSetup['authz'];
  logger: Logger;
}
