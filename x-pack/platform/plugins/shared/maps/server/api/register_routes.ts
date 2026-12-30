/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpServiceSetup, Logger } from '@kbn/core/server';
import { registerCreateRoute } from './create';
import { registerDeleteRoute } from './delete';
import { registerReadRoute } from './read';
import { registerSearchRoute } from './search';
import { registerUpdateRoute } from './update';

export function registerRoutes(http: HttpServiceSetup, logger: Logger) {
  registerReadRoute(http.createRouter(), logger);
  registerCreateRoute(http.createRouter(), logger);
  registerUpdateRoute(http.createRouter(), logger);
  registerDeleteRoute(http.createRouter(), logger);
  registerSearchRoute(http.createRouter(), logger);
}
