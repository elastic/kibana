/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Container } from 'inversify';
import { CoreStart } from '@kbn/core-di-server';
import { PluginStart } from '@kbn/core-di';
import type { DashboardPluginStart } from '@kbn/dashboard-plugin/server';
import { LoggerServiceToken } from '../services/logger_service/logger_service';
import { AlertingDomainEventBusToken } from './domain_events';
import { DashboardAnnotationsSubscriber } from './dashboard_annotations_subscriber/dashboard_annotations_subscriber';
import { AlertActionWorkflowSubscriber } from './alert_action_workflow_subscriber/alert_action_workflow_subscriber';
import { AlertActionTelemetrySubscriber } from './alert_action_telemetry_subscriber/alert_action_telemetry_subscriber';
import { RuleWorkflowSubscriber } from './rule_workflow_subscriber/rule_workflow_subscriber';
import { RuleChangesHistorySubscriber } from './rule_changes_history_subscriber/rule_changes_history_subscriber';
import { RuleExecutorWorkflowSubscriber } from './rule_executor_workflow_subscriber/rule_executor_workflow_subscriber';
import { AlertStatusChangedWorkflowSubscriber } from './alert_status_changed_workflow_subscriber/alert_status_changed_workflow_subscriber';
import { RuleTelemetrySubscriber } from './rule_telemetry_subscriber/rule_telemetry_subscriber';
import { ActionPolicyTelemetrySubscriber } from './action_policy_telemetry_subscriber/action_policy_telemetry_subscriber';

/**
 * Activates every event-bus subscriber. Intended to be invoked from the
 * plugin's `OnStart` callback once every start-time dependency
 * (`workflowsExtensions`, core http, etc.) is available, so handlers
 * never run against partially-initialised collaborators.
 *
 */
export function initSubscribers(container: Container): void {
  container.get(AlertActionWorkflowSubscriber).start();
  container.get(AlertActionTelemetrySubscriber).start();
  container.get(RuleWorkflowSubscriber).start();
  container.get(RuleChangesHistorySubscriber).start();
  container.get(RuleExecutorWorkflowSubscriber).start();
  container.get(AlertStatusChangedWorkflowSubscriber).start();
  container.get(RuleTelemetrySubscriber).start();
  container.get(ActionPolicyTelemetrySubscriber).start();

  // The dashboard plugin is optional, so its client is looked up instead of injected.
  const dashboardToken = PluginStart<DashboardPluginStart>('dashboard');
  new DashboardAnnotationsSubscriber(
    container.get(AlertingDomainEventBusToken),
    container.get(LoggerServiceToken),
    container.get(CoreStart('savedObjects')),
    container.isBound(dashboardToken) ? container.get(dashboardToken).client : undefined
  ).start();
}
