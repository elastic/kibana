/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DashboardState } from '@kbn/as-code-dashboard-schema';
import type { DashboardApi, DashboardStart } from '@kbn/dashboard-plugin/public';
import type {
  DashboardAttachment,
  DashboardAttachmentData,
} from '@kbn/agent-builder-dashboards-common/types';
import {
  getComparableAttachmentState,
  getComparableDashboardState,
} from '@kbn/agent-builder-dashboards-common';
import { canApplyAgentChangesInPlace } from './show_attachment';

/** Compares two dashboard states with the comparators each panel's embeddable definition provides. */
export type AreDashboardStatesEqual = DashboardStart['areEqual'];

/**
 * Whether the dashboard shows the attachment data, that is whether applying it would change
 * nothing under the comparators each panel's embeddable definition provides.
 */
export const isAttachmentShownInDashboard = async ({
  areEqual,
  dashboardState,
  data,
}: {
  areEqual: AreDashboardStatesEqual;
  dashboardState: DashboardState;
  data: DashboardAttachmentData;
}): Promise<boolean> => {
  const comparableState = getComparableDashboardState(dashboardState);
  const attachmentState = getComparableAttachmentState(data);
  const { refresh_interval: refreshInterval } = comparableState;
  // applying an attachment without a refresh interval keeps the dashboard's own
  const baseline =
    attachmentState.refresh_interval || !refreshInterval
      ? attachmentState
      : { ...attachmentState, refresh_interval: refreshInterval };
  // a failed comparison can't establish that the dashboard shows the attachment
  return areEqual(baseline, comparableState).catch(() => false);
};

/**
 * Whether an attachment can be the unsaved dashboard's: one without an origin, except a copy staged
 * from a saved dashboard, e.g. a managed one, since that copy has no origin either. Pointers to
 * another dashboard's panels are checked when the agent reads them.
 */
const isUnsavedDashboardAttachment = (
  { id, origin }: { id: string; origin?: string },
  isStagedFromSavedDashboard: (attachmentId: string) => boolean
): boolean => !origin && !isStagedFromSavedDashboard(id);

export interface DashboardAttachmentLink<TAttachment> {
  /** Whether agent changes apply to the open dashboard. */
  linkable: boolean;
  /** The saved id to stage with; `undefined` when unsaved or not linkable. */
  origin: string | undefined;
  attachment: TAttachment | undefined;
}

/**
 * Finds the attachment whose origin is the open dashboard (none for an unsaved one). Dashboards the
 * agent can't change in place, e.g. managed ones, are never linked. An unsaved dashboard links to
 * an attachment per `isUnsavedDashboardAttachment`.
 */
export const resolveDashboardAttachmentLink = <
  TAttachment extends { id: string; origin?: string },
>({
  api,
  canWriteDashboards,
  attachments,
  isStagedFromSavedDashboard,
}: {
  api: DashboardApi;
  canWriteDashboards: boolean;
  attachments: readonly TAttachment[];
  isStagedFromSavedDashboard: (attachmentId: string) => boolean;
}): DashboardAttachmentLink<TAttachment> => {
  if (!canWriteDashboards || !canApplyAgentChangesInPlace(api)) {
    return { linkable: false, origin: undefined, attachment: undefined };
  }
  const origin = api.savedObjectId$.getValue();
  return {
    linkable: true,
    origin,
    attachment: attachments.find((attachment) =>
      origin === undefined
        ? isUnsavedDashboardAttachment(attachment, isStagedFromSavedDashboard)
        : attachment.origin === origin
    ),
  };
};

/**
 * The id the chat input stages the open dashboard under: its attachment, or a new attachment when
 * the conversation is new or the open dashboard is already staged under the draft id, e.g. by "Add
 * to chat". `undefined` leaves the chat input as it is.
 */
export const reconcileStaging = ({
  dashboardAttachmentId,
  isNewConversation,
  isDraftStagedFromDashboard,
  draftAttachmentId,
}: {
  dashboardAttachmentId: string | undefined;
  isNewConversation: boolean;
  isDraftStagedFromDashboard: boolean;
  draftAttachmentId: string;
}): string | undefined =>
  dashboardAttachmentId ??
  (isNewConversation || isDraftStagedFromDashboard ? draftAttachmentId : undefined);

/**
 * Whether an agent update belongs to the open dashboard: a saved one takes those of its attachment,
 * or of one it staged without an origin because it can't be edited. An unsaved one takes those of
 * the attachments it links to (`isUnsavedDashboardAttachment`).
 */
export const isOpenDashboardUpdate = ({
  attachment,
  dashboardId,
  isStagedFromDashboard,
  isStagedFromSavedDashboard,
}: {
  attachment: DashboardAttachment;
  dashboardId: string | undefined;
  isStagedFromDashboard: (attachmentId: string) => boolean;
  isStagedFromSavedDashboard: (attachmentId: string) => boolean;
}): boolean => {
  const { id, origin } = attachment;
  if (!dashboardId) {
    return isUnsavedDashboardAttachment(attachment, isStagedFromSavedDashboard);
  }
  return origin === dashboardId || (!origin && isStagedFromDashboard(id));
};
