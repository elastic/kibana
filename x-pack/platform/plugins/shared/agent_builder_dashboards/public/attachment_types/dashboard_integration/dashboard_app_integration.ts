/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  concatMap,
  debounceTime,
  distinctUntilChanged,
  filter,
  map,
  merge,
  Observable,
  Subject,
  finalize,
  takeWhile,
  tap,
} from 'rxjs';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import type { UpdateOriginResponse } from '@kbn/agent-builder-common';
import { i18n } from '@kbn/i18n';
import type { NotificationsStart } from '@kbn/core/public';
import type { DashboardApi } from '@kbn/dashboard-plugin/public';
import type { DashboardAttachment } from '@kbn/agent-builder-dashboards-common/types';
import { dashboardStateToAttachmentData } from '@kbn/agent-builder-dashboards-common';
import {
  CHILDREN_UNSAVED_CHANGES_DEBOUNCE,
  UNSAVED_CHANGES_DEBOUNCE,
} from '@kbn/presentation-publishing';
import { createChatAdapter } from './chat_adapter';
import {
  findDashboardAttachment,
  isAttachmentShownInDashboard,
  isOpenDashboardUpdate,
  reconcileStaging,
  type AreDashboardStatesEqual,
} from './reconcile';
import {
  APPLY_AGENT_CHANGES_ERROR_TITLE,
  applyAttachment,
  canApplyAgentChangesInPlace,
  type ApplyAttachmentOutcome,
} from './show_attachment';
import { createOriginSyncSubscription } from './origin_sync_subscription';
import { createOtherDashboardUpdateNotifier } from './other_dashboard_update_notifier';
import type { DashboardLocator } from './open_in_dashboard_app';
import { handlePreview } from '../handle_preview';
import type { IdGenerator } from '..';

/**
 * Layout manager refreshes `getSerializedState()` panel configs only after
 * `UNSAVED_CHANGES_DEBOUNCE` then `CHILDREN_UNSAVED_CHANGES_DEBOUNCE`. Wait that
 * long (+ buffer) so manual sync is not one edit behind.
 */
export const MANUAL_CHANGES_DEBOUNCE_MS =
  UNSAVED_CHANGES_DEBOUNCE + CHILDREN_UNSAVED_CHANGES_DEBOUNCE + 50;

/** The conversation attachment version the open dashboard shows. */
export interface ShownAttachmentVersion {
  attachmentId: string;
  version: number;
}

/** The open dashboard, which panel copies added to the chat link to. */
export interface LinkedDashboard {
  api: DashboardApi;
  /**
   * Adds the dashboard to the chat unless the conversation has it already, resolving to the id of
   * its attachment, or `undefined` when panel copies can't link to it.
   */
  attach: () => Promise<string | undefined>;
}

export interface DashboardAppIntegrationParams {
  agentBuilder: AgentBuilderPluginStart;
  api: DashboardApi;
  areEqual: AreDashboardStatesEqual;
  canWriteDashboards: boolean;
  dashboardLocator?: DashboardLocator;
  toasts: NotificationsStart['toasts'];
  draftAttachmentId: IdGenerator;
  checkSavedDashboardExist: (dashboardId: string) => Promise<boolean>;
  /** Called with the attachment version the open dashboard shows, `undefined` when it shows none. */
  setShownAttachmentVersion: (shown: ShownAttachmentVersion | undefined) => void;
  setLinkedDashboard: (linked: LinkedDashboard | undefined) => void;
  /**
   * Lookup for the framework-provided `updateOrigin` callback bound to a specific
   * attachment id. Returns `undefined` when the attachment has not been rendered yet
   * (and thus hasn't registered an updater). Using this callback instead of
   * `agentBuilder.updateAttachmentOrigin` keeps the rendered conversation in sync
   * because it invalidates the conversation query after persisting the new origin.
   */
  getUpdateOrigin: (
    attachmentId: string
  ) => ((origin: string) => Promise<UpdateOriginResponse | undefined>) | undefined;
}

type JobOutcome = ApplyAttachmentOutcome | undefined;

const STAGE_DASHBOARD_ERROR_TITLE = i18n.translate(
  'xpack.agentBuilderDashboards.dashboardIntegration.stageDashboardErrorToastTitle',
  { defaultMessage: "Couldn't add the dashboard to the chat" }
);

export const registerDashboardAppIntegration = ({
  agentBuilder,
  api,
  areEqual,
  canWriteDashboards,
  dashboardLocator,
  toasts,
  draftAttachmentId,
  checkSavedDashboardExist,
  setShownAttachmentVersion,
  setLinkedDashboard,
  getUpdateOrigin,
}: DashboardAppIntegrationParams): (() => void) => {
  const chat = createChatAdapter({ agentBuilder, draftAttachmentId, getUpdateOrigin });
  // agent updates carry no version until the conversation that has them is published
  let attachments: Array<DashboardAttachment & { version?: number }> | undefined;
  let conversationId: string | undefined;
  // Attachments staged from this dashboard without an origin, because agent changes to a dashboard
  // the user can't edit open in a new dashboard, which the origin then follows on save. One per
  // conversation started here, so switching back to an earlier conversation still finds its own.
  const unlinkedStagedAttachmentIds = new Set<string>();
  // an existing conversation gets the dashboard only when asked, until it is sent
  let attachRequest: { conversationId: string; draftAttachmentId: string } | undefined;
  const isAttachRequested = () =>
    attachRequest?.conversationId === conversationId &&
    attachRequest?.draftAttachmentId === draftAttachmentId.current;

  // a dashboard that can't be linked, e.g. a managed one, is staged as a new attachment every time
  const isLinkable = () => canWriteDashboards && canApplyAgentChangesInPlace(api);

  /** Stages the open dashboard, returning the attachment id panel copies link to. */
  const stageOpenDashboard = async (): Promise<string | undefined> => {
    const linkable = isLinkable();
    const dashboardId = linkable ? api.savedObjectId$.getValue() : undefined;
    const dashboardAttachment = linkable
      ? findDashboardAttachment({ attachments: attachments ?? [], dashboardId })
      : undefined;
    const attachmentId = reconcileStaging({
      dashboardAttachmentId: dashboardAttachment?.id,
      isNewConversation: !conversationId || isAttachRequested(),
      draftAttachmentId: draftAttachmentId.current,
    });
    const linkedAttachmentId = linkable ? attachmentId : undefined;
    const { attributes: dashboardState } = api.getSerializedState();
    const isShown = dashboardAttachment
      ? await isAttachmentShownInDashboard({
          areEqual,
          dashboardState,
          data: dashboardAttachment.data,
        })
      : false;
    setShownAttachmentVersion(
      isShown && dashboardAttachment?.version !== undefined
        ? { attachmentId: dashboardAttachment.id, version: dashboardAttachment.version }
        : undefined
    );
    if (!attachmentId) {
      return linkedAttachmentId;
    }
    // the conversation already has what the dashboard shows, e.g. the agent's applied changes
    if (isShown) {
      chat.unstage(attachmentId);
      return linkedAttachmentId;
    }
    if (!linkable) {
      unlinkedStagedAttachmentIds.add(attachmentId);
    }
    chat.stage({
      id: attachmentId,
      origin: dashboardId,
      data: dashboardStateToAttachmentData(dashboardState),
    });
    return linkedAttachmentId;
  };

  // never throws, since a throw would end the integration
  const tryStageOpenDashboard = async (): Promise<string | undefined> => {
    try {
      return await stageOpenDashboard();
    } catch (error) {
      toasts.addError(error, { title: STAGE_DASHBOARD_ERROR_TITLE });
      return undefined;
    }
  };

  const reconcile = async (): Promise<JobOutcome> => {
    await tryStageOpenDashboard();
    return undefined;
  };

  type AttachResolver = (attachmentId: string | undefined) => void;
  const attachRequests$ = new Subject<AttachResolver>();
  // requests still queued when the integration ends resolve without a link instead of hanging
  const pendingAttaches = new Set<AttachResolver>();
  let isEnded = false;
  const requestAttach = () =>
    new Promise<string | undefined>((resolve) => {
      if (isEnded) {
        resolve(undefined);
        return;
      }
      pendingAttaches.add(resolve);
      attachRequests$.next(resolve);
    });
  const attachJobs$ = attachRequests$.pipe(
    map((resolve) => async (): Promise<JobOutcome> => {
      if (conversationId) {
        attachRequest = { conversationId, draftAttachmentId: draftAttachmentId.current };
      }
      const attachmentId = await tryStageOpenDashboard();
      pendingAttaches.delete(resolve);
      resolve(attachmentId);
      return undefined;
    })
  );

  const otherDashboardUpdateNotifier = createOtherDashboardUpdateNotifier({
    toasts,
    openAttachment: (attachment) =>
      void handlePreview({
        attachment,
        dashboardApi: api,
        canWriteDashboards,
        isSidebar: true,
        dashboardLocator,
        toasts,
        checkSavedDashboardExist,
      }),
  });

  let hasWarnedAboutWritePermission = false;
  const warnAboutWritePermissionOnce = () => {
    if (hasWarnedAboutWritePermission) {
      return;
    }
    hasWarnedAboutWritePermission = true;
    toasts.addWarning({
      title: i18n.translate('xpack.agentBuilderDashboards.applyAgentChanges.notAppliedToastTitle', {
        defaultMessage: "The agent's changes weren't applied",
      }),
      text: i18n.translate('xpack.agentBuilderDashboards.applyAgentChanges.noWritePermissionText', {
        defaultMessage:
          "You don't have permission to edit dashboards. Preview the dashboard attachment in the chat to see the changes.",
      }),
    });
  };

  // never throws, since a throw would end the integration
  const handleAgentUpdate = async (attachment: DashboardAttachment): Promise<JobOutcome> => {
    const isOpenDashboard = isOpenDashboardUpdate({
      attachment,
      dashboardId: api.savedObjectId$.getValue(),
      isStagedFromDashboard: (attachmentId) => unlinkedStagedAttachmentIds.has(attachmentId),
    });
    // without write access, opening another dashboard would show unsaved changes that look saved
    if (!canWriteDashboards) {
      if (isOpenDashboard) {
        warnAboutWritePermissionOnce();
      }
      return undefined;
    }
    if (!isOpenDashboard) {
      otherDashboardUpdateNotifier.notify(attachment);
      return undefined;
    }
    try {
      return await applyAttachment({ attachment, api, dashboardLocator, toasts });
    } catch (error) {
      toasts.addError(error, { title: APPLY_AGENT_CHANGES_ERROR_TITLE });
      return undefined;
    }
  };

  const conversationReconciles$ = chat.conversationChanges$.pipe(
    tap((change) => {
      attachments = change?.attachments;
      conversationId = change?.conversationId;
      // a closed chat has no conversation to link panel copies to until it reopens
      if (!change) setLinkedDashboard(undefined);
    }),
    // a new conversation is published again while its first message is sent, before it gets its
    // id, so it needs the dashboard only once
    distinctUntilChanged((previous, current) =>
      Boolean(previous && current && !previous.conversationId && !current.conversationId)
    ),
    filter(Boolean),
    // the chat can only stage attachments once the change of the conversation has propagated
    debounceTime(0),
    map(() => reconcile),
    // panel copies can link to the dashboard once the conversation it is staged in is known
    tap(() => setLinkedDashboard({ api, attach: requestAttach }))
  );

  const dashboardChangeReconciles$ = api.anyStateChange$.pipe(
    debounceTime(MANUAL_CHANGES_DEBOUNCE_MS),
    map(() => reconcile)
  );

  const agentUpdates$ = chat.dashboardUpdates$.pipe(
    tap((attachment) => {
      const otherAttachments = (attachments ?? []).filter(({ id }) => id !== attachment.id);
      attachments = [...otherAttachments, attachment];
    }),
    map((attachment) => () => handleAgentUpdate(attachment))
  );

  // one job at a time, so the dashboard is staged only once the agent's changes are applied, and
  // updates that arrive while a new dashboard opens don't open more
  const integrationSubscription = merge(
    conversationReconciles$,
    dashboardChangeReconciles$,
    agentUpdates$,
    attachJobs$
  )
    .pipe(
      concatMap((job) => job()),
      // the new dashboard replaces this one
      takeWhile((outcome) => outcome !== 'opened-new-dashboard'),
      finalize(() => {
        isEnded = true;
        pendingAttaches.forEach((resolve) => resolve(undefined));
        pendingAttaches.clear();
      })
    )
    .subscribe();

  const originSyncSubscription = createOriginSyncSubscription({
    api,
    checkSavedDashboardExist,
    getAttachments: () => attachments,
    updateOrigin: chat.updateOrigin,
  });

  return () => {
    integrationSubscription.unsubscribe();
    originSyncSubscription.unsubscribe();
    setShownAttachmentVersion(undefined);
    setLinkedDashboard(undefined);
    otherDashboardUpdateNotifier.removeAll();
  };
};

export const createDashboardAppIntegration$ = (
  params: DashboardAppIntegrationParams
  // this stream is meant to be subscribed to for the side effect of registering the integration, it doesn't emit any values and completes when the integration is unregistered
): Observable<never> => new Observable<never>(() => registerDashboardAppIntegration(params));
