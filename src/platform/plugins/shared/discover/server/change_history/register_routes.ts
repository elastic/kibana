/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { VersionedRouter } from '@kbn/core-http-server';
import type { CoreSetup, Logger, RequestHandlerContext } from '@kbn/core/server';
import { registerListRoute } from './register_list_route';
import { registerDetailsRoute } from './register_details_route';
import { registerRestoreRoute } from './register_restore_route';

/** Registers the list, details and restore routes of a Discover session's change history. */
export const registerChangeHistoryRoutes = (
  router: VersionedRouter<RequestHandlerContext>,
  getStartServices: CoreSetup['getStartServices'],
  userActivity: CoreSetup['userActivity'],
  logger: Logger
) => {
  registerListRoute(router, getStartServices, logger);
  registerDetailsRoute(router, logger);
  registerRestoreRoute(router, userActivity, logger);
};
