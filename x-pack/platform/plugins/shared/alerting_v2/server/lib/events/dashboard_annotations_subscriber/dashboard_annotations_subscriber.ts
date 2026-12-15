/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsServiceStart } from '@kbn/core/server';
import type { DashboardPluginStart } from '@kbn/dashboard-plugin/server';
import { getAlertEpisodesGroupId } from '../../../../common/alert_episode_annotations';
import { ALERTING_LOG_CODES } from '../../errors/error_codes';
import type { LoggerServiceContract } from '../../services/logger_service/logger_service';
import type { AlertingDomainEvent, AlertingPublisherContext } from '../domain_events';
import type { EventBus, Subscription } from '../event_bus';
import { BaseEventBusSubscriber } from '../base_event_bus_subscriber';
import {
  addAnnotationGroupToDashboard,
  removeAnnotationGroupFromDashboard,
} from './add_annotation_group';
import {
  DASHBOARD_ANNOTATIONS_REMOVAL_REQUESTED_EVENT_TYPE,
  DASHBOARD_ANNOTATIONS_REQUESTED_EVENT_TYPE,
  type DashboardAnnotationsRemovalRequestedEvent,
  type DashboardAnnotationsRequestedEvent,
} from './events';

type DashboardServerClient = DashboardPluginStart['client'];
type DashboardStateInput = Parameters<DashboardServerClient['update']>[2];

type DashboardTransform = typeof addAnnotationGroupToDashboard;

/**
 * Adds the alert episodes annotation group of the space to a dashboard when a rule linking it
 * asks for it, and removes it again when the rule stops asking, as the user who saved the rule.
 * It is a no-op without the dashboard plugin.
 */
export class DashboardAnnotationsSubscriber extends BaseEventBusSubscriber {
  /** The latest update of each dashboard, so rules sharing one never overwrite each other. */
  readonly #updates = new Map<string, Promise<void>>();

  constructor(
    bus: EventBus<AlertingDomainEvent, AlertingPublisherContext>,
    loggerService: LoggerServiceContract,
    private readonly savedObjects: Pick<SavedObjectsServiceStart, 'getScopedClient'>,
    private readonly dashboardClient: DashboardServerClient | undefined
  ) {
    super(bus, loggerService.forSubsystem('events'));
  }

  protected createSubscriptions(
    bus: EventBus<AlertingDomainEvent, AlertingPublisherContext>
  ): Subscription[] {
    return [
      bus.subscribe(DASHBOARD_ANNOTATIONS_REQUESTED_EVENT_TYPE, (event, context) =>
        this.#updateDashboard(event, context, addAnnotationGroupToDashboard)
      ),
      bus.subscribe(DASHBOARD_ANNOTATIONS_REMOVAL_REQUESTED_EVENT_TYPE, (event, context) =>
        this.#updateDashboard(event, context, removeAnnotationGroupFromDashboard)
      ),
    ];
  }

  /** Runs the updates of one dashboard one after the other: each reads what the last one saved. */
  #updateDashboard(
    event: DashboardAnnotationsRequestedEvent | DashboardAnnotationsRemovalRequestedEvent,
    context: AlertingPublisherContext,
    transform: DashboardTransform
  ): Promise<void> {
    const { spaceId, dashboardId } = event.payload;
    const key = `${spaceId}:${dashboardId}`;
    const update = (this.#updates.get(key) ?? Promise.resolve()).then(() =>
      this.#applyToDashboard(event, context, transform)
    );
    this.#updates.set(key, update);
    return update.finally(() => {
      if (this.#updates.get(key) === update) {
        this.#updates.delete(key);
      }
    });
  }

  async #applyToDashboard(
    { payload }: DashboardAnnotationsRequestedEvent | DashboardAnnotationsRemovalRequestedEvent,
    { request }: AlertingPublisherContext,
    transform: DashboardTransform
  ): Promise<void> {
    const { dashboardClient } = this;
    if (!dashboardClient) {
      return;
    }
    const { dashboardId, ruleId, spaceId } = payload;

    try {
      const savedObjectsClient = this.savedObjects.getScopedClient(request);
      const { data } = await dashboardClient.read(savedObjectsClient, dashboardId);
      const { state, changed } = transform(data, getAlertEpisodesGroupId(spaceId), ruleId);
      if (!changed) {
        return;
      }
      await dashboardClient.update(request, dashboardId, state as DashboardStateInput);
    } catch (error) {
      this.logger.warn({
        error,
        code: ALERTING_LOG_CODES.DASHBOARD_ANNOTATIONS_FAILED,
        labels: { rule_id: ruleId, space_id: spaceId },
        message: `Failed to update the alert annotations of dashboard "${dashboardId}"`,
      });
    }
  }
}
