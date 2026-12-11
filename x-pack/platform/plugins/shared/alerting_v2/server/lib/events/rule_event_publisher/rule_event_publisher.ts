/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable } from 'inversify';
import { v4 as uuidv4 } from 'uuid';
import type { RuleResponse } from '@kbn/alerting-v2-schemas';
import { DASHBOARD_ARTIFACT_TYPE } from '@kbn/alerting-v2-constants';
import {
  AlertingDomainEventBusToken,
  type AlertingDomainEvent,
  type AlertingPublisherContext,
} from '../domain_events';
import type { EventBus } from '../event_bus';
import {
  DASHBOARD_ANNOTATIONS_REMOVAL_REQUESTED_EVENT_TYPE,
  DASHBOARD_ANNOTATIONS_REQUESTED_EVENT_TYPE,
} from '../dashboard_annotations_subscriber/events';
import {
  RULE_CREATED_EVENT_TYPE,
  RULE_DELETED_EVENT_TYPE,
  RULE_DISABLED_EVENT_TYPE,
  RULE_ENABLED_EVENT_TYPE,
  RULE_UPDATED_EVENT_TYPE,
  type RuleEvent,
  type RuleEventPayload,
} from './events';

/**
 * Rule carried in a rule-lifecycle event. `rule` is the domain model (the API
 * response); it is optional only for the bulk-delete fallback where the
 * pre-delete state could not be read.
 *
 * `templateId` is the stored `metadata.template.id`. It is carried here because
 * the public response deliberately omits it while telemetry still reports it.
 * Required (not optional) so every emit site states it explicitly and a new
 * site cannot silently drop it.
 */
export interface EventRule {
  ruleId: string;
  spaceId: string;
  rule?: RuleResponse;
  templateId?: string;
  prevRule?: RuleResponse;
}

/** Ids of the dashboards a rule links with `add_alert_annotations` set. */
const getAnnotatedDashboardIds = (rule: RuleResponse | undefined): Set<string> => {
  const dashboardIds = new Set<string>();
  for (const { type, data } of rule?.artifacts ?? []) {
    const { dashboard_id: dashboardId, add_alert_annotations: addAlertAnnotations } = data;
    if (
      type === DASHBOARD_ARTIFACT_TYPE &&
      addAlertAnnotations === true &&
      typeof dashboardId === 'string'
    ) {
      dashboardIds.add(dashboardId);
    }
  }
  return dashboardIds;
};

/**
 * Public contract for the rule-lifecycle event publisher.
 *
 * Persistence callers ({@link RulesClient}) use these methods after successful
 * CRUD. The publisher dispatches domain events onto the in-process bus;
 * {@link RuleWorkflowSubscriber} maps them to workflow triggers.
 */
export interface RuleEventPublisherContract {
  emitRuleCreated(context: AlertingPublisherContext, rules: EventRule[]): void;
  emitRuleUpdated(context: AlertingPublisherContext, rules: EventRule[]): void;
  emitRuleDeleted(context: AlertingPublisherContext, rules: EventRule[]): void;
  emitRuleEnabled(context: AlertingPublisherContext, rules: EventRule[]): void;
  emitRuleDisabled(context: AlertingPublisherContext, rules: EventRule[]): void;
}

/**
 * Singleton publisher of rule-lifecycle domain events onto the in-process
 * {@link EventBus}.
 *
 * Publishing is fire-and-forget — `publish` returns synchronously and
 * subscriber work runs on the next event-loop iteration.
 */
@injectable()
export class RuleEventPublisher implements RuleEventPublisherContract {
  constructor(
    @inject(AlertingDomainEventBusToken)
    private readonly eventBus: EventBus<AlertingDomainEvent, AlertingPublisherContext>
  ) {}

  public emitRuleCreated(context: AlertingPublisherContext, rules: EventRule[]): void {
    this.publishForRules(context, RULE_CREATED_EVENT_TYPE, rules);
  }

  public emitRuleUpdated(context: AlertingPublisherContext, rules: EventRule[]): void {
    this.publishForRules(context, RULE_UPDATED_EVENT_TYPE, rules);
  }

  public emitRuleDeleted(context: AlertingPublisherContext, rules: EventRule[]): void {
    this.publishForRules(context, RULE_DELETED_EVENT_TYPE, rules);
  }

  public emitRuleEnabled(context: AlertingPublisherContext, rules: EventRule[]): void {
    this.publishForRules(context, RULE_ENABLED_EVENT_TYPE, rules);
  }

  public emitRuleDisabled(context: AlertingPublisherContext, rules: EventRule[]): void {
    this.publishForRules(context, RULE_DISABLED_EVENT_TYPE, rules);
  }

  private publishForRules(
    context: AlertingPublisherContext,
    eventType: RuleEvent['type'],
    rules: EventRule[]
  ): void {
    const correlationId = rules.length > 1 ? uuidv4() : undefined;
    for (const rule of rules) {
      this.publish(context, {
        type: eventType,
        payload: this.toEventPayload(rule, correlationId),
      });
      if (eventType === RULE_CREATED_EVENT_TYPE || eventType === RULE_UPDATED_EVENT_TYPE) {
        this.requestDashboardAnnotations(context, rule);
      }
    }
  }

  /**
   * Asks for the alert annotations on every linked dashboard artifact that has
   * `add_alert_annotations` set, and for their removal from the dashboards that had them
   * before the update and no longer do.
   */
  private requestDashboardAnnotations(
    context: AlertingPublisherContext,
    { ruleId, spaceId, rule, prevRule }: EventRule
  ): void {
    const requested = getAnnotatedDashboardIds(rule);
    for (const dashboardId of requested) {
      this.eventBus.publish(
        {
          type: DASHBOARD_ANNOTATIONS_REQUESTED_EVENT_TYPE,
          payload: { ruleId, spaceId, dashboardId },
        },
        context
      );
    }
    for (const dashboardId of getAnnotatedDashboardIds(prevRule)) {
      if (!requested.has(dashboardId)) {
        this.eventBus.publish(
          {
            type: DASHBOARD_ANNOTATIONS_REMOVAL_REQUESTED_EVENT_TYPE,
            payload: { ruleId, spaceId, dashboardId },
          },
          context
        );
      }
    }
  }

  private toEventPayload(eventRule: EventRule, correlationId?: string): RuleEventPayload {
    const { ruleId, spaceId, rule, templateId, prevRule } = eventRule;
    return {
      ruleId,
      spaceId,
      ...(correlationId ? { correlationId } : {}),
      ...(rule ? { rule } : {}),
      ...(templateId ? { templateId } : {}),
      ...(prevRule ? { prevRule } : {}),
    };
  }

  private publish(context: AlertingPublisherContext, event: RuleEvent): void {
    this.eventBus.publish(event, context);
  }
}
