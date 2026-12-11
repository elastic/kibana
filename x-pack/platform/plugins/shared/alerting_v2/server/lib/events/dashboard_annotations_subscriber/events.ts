/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Discriminator value for {@link DashboardAnnotationsRequestedEvent}. */
export const DASHBOARD_ANNOTATIONS_REQUESTED_EVENT_TYPE =
  'dashboard_annotations.requested' as const;

export interface DashboardAnnotationsRequestedPayload {
  /** Rule that links the dashboard. */
  readonly ruleId: string;
  /** Kibana space of the rule and the dashboard. */
  readonly spaceId: string;
  /** Saved object id of the dashboard that should show the alert annotations. */
  readonly dashboardId: string;
}

/**
 * Published when a rule is saved with a linked dashboard artifact that has
 * `add_alert_annotations` set. The request is idempotent: asking again for a dashboard that
 * already shows the annotations changes nothing.
 */
export interface DashboardAnnotationsRequestedEvent {
  readonly type: typeof DASHBOARD_ANNOTATIONS_REQUESTED_EVENT_TYPE;
  readonly payload: DashboardAnnotationsRequestedPayload;
}

/** Discriminator value for {@link DashboardAnnotationsRemovalRequestedEvent}. */
export const DASHBOARD_ANNOTATIONS_REMOVAL_REQUESTED_EVENT_TYPE =
  'dashboard_annotations.removal_requested' as const;

/**
 * Published when a rule is saved and a dashboard that asked for the alert annotations no longer
 * does: the box was unticked, or the dashboard was unlinked. Idempotent like
 * {@link DashboardAnnotationsRequestedEvent}.
 */
export interface DashboardAnnotationsRemovalRequestedEvent {
  readonly type: typeof DASHBOARD_ANNOTATIONS_REMOVAL_REQUESTED_EVENT_TYPE;
  readonly payload: DashboardAnnotationsRequestedPayload;
}
