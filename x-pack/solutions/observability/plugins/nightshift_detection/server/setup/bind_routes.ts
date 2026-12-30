/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ContainerModuleLoadOptions } from 'inversify';
import { Route } from '@kbn/core-di-server';
import { JudgeCaseReplayRoute } from '../routes/judge_case_replay/judge_case_replay_route';
import { RunsRoute } from '../routes/debug/runs_route';
import { HealthRoute } from '../routes/health/health_route';
import { StrategiesRoute } from '../routes/strategies/strategies_route';
import { ReconcileRoute } from '../routes/reconcile/reconcile_route';
import { EnableServiceAccountRoute } from '../routes/service_account/enable_service_account_route';
import { GetServiceAccountStatusRoute } from '../routes/service_account/get_service_account_status_route';
import { TickRoute } from '../routes/tick/tick_route';
import { TriagerReplayRoute } from '../routes/triager_replay/triager_replay_route';

/** Registers the engine's HTTP routes. A route is one `bind(Route).toConstantValue(...)` line. */
export function bindRoutes({ bind }: ContainerModuleLoadOptions): void {
  bind(Route).toConstantValue(EnableServiceAccountRoute);
  bind(Route).toConstantValue(GetServiceAccountStatusRoute);
  bind(Route).toConstantValue(TickRoute);
  bind(Route).toConstantValue(ReconcileRoute);
  bind(Route).toConstantValue(JudgeCaseReplayRoute);
  bind(Route).toConstantValue(TriagerReplayRoute);
  bind(Route).toConstantValue(HealthRoute);
  bind(Route).toConstantValue(StrategiesRoute);
  bind(Route).toConstantValue(RunsRoute);
}
