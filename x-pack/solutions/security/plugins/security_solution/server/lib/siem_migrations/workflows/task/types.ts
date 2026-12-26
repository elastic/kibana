/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuthenticatedUser, KibanaRequest } from '@kbn/core/server';
import type { SiemMigrationsClientDependencies } from '../../common/types';
import type { WorkflowMigrationsDataClient } from '../data/workflow_migrations_data_client';

export interface WorkflowMigrationTaskCreateClientParams {
  request: KibanaRequest;
  currentUser: AuthenticatedUser;
  dataClient: WorkflowMigrationsDataClient;
  dependencies: SiemMigrationsClientDependencies;
  spaceId: string;
}
