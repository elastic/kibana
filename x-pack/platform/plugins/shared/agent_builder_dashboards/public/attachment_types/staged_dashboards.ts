/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DashboardApi } from '@kbn/dashboard-plugin/public';
import type { IdGenerator } from '.';

/**
 * Which open dashboard each dashboard attachment was staged from, shared by the dashboard app
 * integration and the "Add to chat" panel action so either knows what the other staged.
 */
export interface StagedDashboards {
  add: (attachmentId: string, api: DashboardApi) => void;
  /** Forgets the dashboard the attachment was staged from, e.g. once it opened in a new dashboard. */
  remove: (attachmentId: string) => void;
  isStagedFrom: (attachmentId: string, api: DashboardApi) => boolean;
  /** Whether the attachment was staged from this dashboard, or from the same saved dashboard opened before. */
  isStagedFromSameDashboard: (attachmentId: string, api: DashboardApi) => boolean;
  /** Whether the attachment was staged from a dashboard other than this one, e.g. for a panel pointer. */
  isStagedFromOtherDashboard: (attachmentId: string, api: DashboardApi) => boolean;
  /** Whether the attachment was staged from a saved dashboard, e.g. a copy of a managed one. */
  isStagedFromSavedDashboard: (attachmentId: string) => boolean;
  /** Records that a panel pointer staged in the chat input points at the attachment. */
  addPointerTarget: (attachmentId: string) => void;
  isPointerTarget: (attachmentId: string) => boolean;
  /** Forgets that panel pointers point at the attachments, e.g. once a conversation has them. */
  removePointerTargets: (attachmentIds: readonly string[]) => void;
  /** Forgets every panel pointer target, e.g. once the chat input moved to another conversation. */
  clearPointerTargets: () => void;
  /** The draft id of this dashboard that a panel pointer staged in the chat input points at. */
  getPointedDraftId: (api: DashboardApi) => string | undefined;
  /**
   * The draft id to stage the dashboard under. A dashboard a panel pointer points at keeps its
   * draft id, also when another dashboard was opened in between. Another dashboard staged under
   * the current draft keeps it only when a panel pointer points at it, so this one gets a new
   * draft id; otherwise this dashboard replaces it. A saved dashboard opened again is the same
   * dashboard.
   */
  getDraftId: (draftAttachmentId: IdGenerator, api: DashboardApi) => string;
}

export const createStagedDashboards = (): StagedDashboards => {
  // a key per dashboard api, so the record doesn't keep closed dashboards alive
  const keyByApi = new WeakMap<DashboardApi, object>();
  const dashboardKeyByAttachmentId = new Map<string, object>();
  const savedDashboardIdByAttachmentId = new Map<string, string>();
  const pointerTargets = new Set<string>();

  const getKey = (api: DashboardApi): object => {
    const existingKey = keyByApi.get(api);
    if (existingKey) {
      return existingKey;
    }
    const key = {};
    keyByApi.set(api, key);
    return key;
  };

  const isStagedFrom = (attachmentId: string, api: DashboardApi): boolean =>
    dashboardKeyByAttachmentId.get(attachmentId) === keyByApi.get(api);

  // a reopened dashboard has a new api, but the same saved id
  const isStagedFromSameDashboard = (attachmentId: string, api: DashboardApi): boolean => {
    const savedDashboardId = api.savedObjectId$.getValue();
    return (
      isStagedFrom(attachmentId, api) ||
      (savedDashboardId !== undefined &&
        savedDashboardIdByAttachmentId.get(attachmentId) === savedDashboardId)
    );
  };

  const getPointedDraftId = (api: DashboardApi): string | undefined =>
    [...pointerTargets].find(
      (attachmentId) =>
        dashboardKeyByAttachmentId.has(attachmentId) && isStagedFromSameDashboard(attachmentId, api)
    );

  return {
    add: (attachmentId, api) => {
      dashboardKeyByAttachmentId.set(attachmentId, getKey(api));
      const savedDashboardId = api.savedObjectId$.getValue();
      if (savedDashboardId) {
        savedDashboardIdByAttachmentId.set(attachmentId, savedDashboardId);
      } else {
        savedDashboardIdByAttachmentId.delete(attachmentId);
      }
    },
    remove: (attachmentId) => {
      dashboardKeyByAttachmentId.delete(attachmentId);
      savedDashboardIdByAttachmentId.delete(attachmentId);
    },
    isStagedFrom: (attachmentId, api) =>
      dashboardKeyByAttachmentId.has(attachmentId) && isStagedFrom(attachmentId, api),
    isStagedFromSameDashboard: (attachmentId, api) =>
      dashboardKeyByAttachmentId.has(attachmentId) && isStagedFromSameDashboard(attachmentId, api),
    isStagedFromOtherDashboard: (attachmentId, api) =>
      dashboardKeyByAttachmentId.has(attachmentId) && !isStagedFrom(attachmentId, api),
    isStagedFromSavedDashboard: (attachmentId) => savedDashboardIdByAttachmentId.has(attachmentId),
    addPointerTarget: (attachmentId) => {
      pointerTargets.add(attachmentId);
    },
    isPointerTarget: (attachmentId) => pointerTargets.has(attachmentId),
    removePointerTargets: (attachmentIds) => {
      attachmentIds.forEach((attachmentId) => pointerTargets.delete(attachmentId));
    },
    clearPointerTargets: () => {
      pointerTargets.clear();
    },
    getPointedDraftId: (api) => getPointedDraftId(api),
    getDraftId: (draftAttachmentId, api) => {
      const pointedDraftId = getPointedDraftId(api);
      if (pointedDraftId) {
        return pointedDraftId;
      }
      const { current } = draftAttachmentId;
      return pointerTargets.has(current) && dashboardKeyByAttachmentId.has(current)
        ? draftAttachmentId.next()
        : current;
    },
  };
};
