/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export type {
  InternalDeprecationsServiceSetup,
  InternalDeprecationsServiceStart,
} from './src/deprecations_service';

export { DeprecationsService } from './src/deprecations_service';
export { config } from './src/deprecation_config';
export { CoreDeprecationsRouteHandlerContext } from './src/deprecations_route_handler_context';
