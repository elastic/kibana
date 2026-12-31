/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { StatusService } from './src/status_service';
export type { StatusServiceSetupDeps } from './src/status_service';
export { statusConfig } from './src/status_config';
export type { StatusConfigType } from './src/status_config';
export type { InternalStatusServiceSetup } from './src/types';

// exported only for integration tests
export { registerPrebootStatusRoute, registerStatusRoute } from './src/routes';
