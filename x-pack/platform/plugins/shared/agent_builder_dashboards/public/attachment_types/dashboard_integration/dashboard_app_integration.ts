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
  takeWhile,
  tap,
  type BehaviorSubject,
} from 'rxjs';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import type { UpdateOriginResponse } from '@kbn/agent-builder-common';
import { i18n } from '@kbn/i18n';
import type { NotificationsStart } from '@kbn/core/public';
import type { DashboardState } from '@kbn/as-code-dashboard-schema';
import type { DashboardApi } from '@kbn/dashboard-plugin/public';
import type { DashboardAttachment } from '@kbn/agent-builder-dashboards-common/types';
import { dashboardStateToAttachmentData } from '@kbn/agent-builder-dashboards-common';
import {
  CHILDREN_UNSAVED_CHANGES_DEBOUNCE,
  UNSAVED_CHANGES_DEBOUNCE,
} from '@kbn/presentation-publishing';
import { createChatAdapter } from './chat_adapter';
import {
  isAttachmentShownInDashboard,
  isOpenDashboardUpdate,
  resolveDashboardAttachmentLink,
  type AreDashboardStatesEqual,
} from './reconcile';
import {
  APPLY_AGENT_CHANGES_ERROR_TITLE,
  applyAttachment,
  type ApplyAttachmentOutcome,
} from './show_attachment';
import { createOriginSyncSubscription } from './origin_sync_subscription';
import { createOtherDashboardUpdateNotifier } from './other_dashboard_update_notifier';
import type { DashboardLocator } from './open_in_dashboard_app';
import { handlePreview } from '../handle_preview';
import type { IdGenerator, OpenDashboardIntegration, StagedDashboards } from '..';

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

export interface DashboardAppIntegrationParams {
  agentBuilder: AgentBuilderPluginStart;
  api: DashboardApi;
  areEqual: AreDashboardStatesEqual;
  canWriteDashboards: boolean;
  dashboardLocator?: DashboardLocator;
  toasts: NotificationsStart['toasts'];
  draftAttachmentId: IdGenerator;
  /**
   * Which dashboard each attachment was staged from. Agent changes to a dashboard the user can't
   * edit open in a new dashboard, so such a dashboard is staged without an origin, and this tells
   * which updates are its own.
   */
  stagedDashboards: StagedDashboards;
  /** Publishes the integration of the open dashboard, e.g. for "Add to chat". */
  openDashboardIntegration$: BehaviorSubject<OpenDashboardIntegration | undefined>;
  checkSavedDashboardExist: (dashboardId: string) => Promise<boolean>;
  /** Called with the attachment version the open dashboard shows, `undefined` when it shows none. */
  setShownAttachmentVersion: (shown: ShownAttachmentVersion | undefined) => void;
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
  stagedDashboards,
  openDashboardIntegration$,
  checkSavedDashboardExist,
  setShownAttachmentVersion,
  getUpdateOrigin,
}: DashboardAppIntegrationParams): (() => void) => {
  const chat = createChatAdapter({ agentBuilder, draftAttachmentId, getUpdateOrigin });
  // agent updates carry no version until the conversation that has them is published
  let attachments: Array<DashboardAttachment & { version?: number }> | undefined;
  let conversationId: string | undefined;

  const isShownInDashboard = (
    dashboardState: DashboardState,
    { data }: DashboardAttachment
  ): Promise<boolean> => isAttachmentShownInDashboard({ areEqual, dashboardState, data });

  // a dashboard that isn't linked, e.g. a managed one, points at the copy it sent when that copy
  // still matches it, since the chat skips a staged dashboard whose content it already stores
  const findSentCopy = async (dashboardState: DashboardState) => {
    for (const attachment of (attachments ?? []).toReversed()) {
      if (
        !attachment.origin &&
        stagedDashboards.isStagedFromSameDashboard(attachment.id, api) &&
        (await isShownInDashboard(dashboardState, attachment))
      ) {
        return attachment;
      }
    }
  };

  /**
   * Stages the open dashboard and returns the attachment id it is staged under, or `undefined` when
   * nothing is staged. A panel pointer always gets one, so the agent can read the panel.
   */
  const stageOpenDashboard = async ({ isForPointer = false } = {}): Promise<string | undefined> => {
    const { attributes: dashboardState } = api.getSerializedState();
    const link = resolveDashboardAttachmentLink({
      api,
      canWriteDashboards,
      attachments: attachments ?? [],
      isStagedFromSavedDashboard: stagedDashboards.isStagedFromSavedDashboard,
    });
    const { origin } = link;
    const dashboardAttachment =
      link.attachment ?? (isForPointer ? await findSentCopy(dashboardState) : undefined);
    const isNewConversation = !conversationId;
    const { current } = draftAttachmentId;
    // The draft id this dashboard is staged under when it has no attachment in the conversation:
    // - if a panel pointer in the chat input points at an earlier draft of this dashboard, that
    //   draft's id, so the pointer keeps pointing at it
    // - else, in a new conversation, a new id when another dashboard staged under the current draft
    //   id has a panel pointer to it, so that dashboard stays in the chat input
    // - else the current draft id
    // A dashboard linked to an attachment is staged under the attachment's id, not a draft id.
    const getDraftId = (): string => {
      if (dashboardAttachment) {
        return current;
      }
      return isNewConversation || isForPointer
        ? stagedDashboards.getDraftId(draftAttachmentId, api)
        : (stagedDashboards.getPointedDraftId(api) ?? current);
    };
    const draftId = getDraftId();
    // when this dashboard goes back to its earlier draft, the dashboard opened in between and
    // staged under the current draft id leaves the chat input, unless a panel pointer points at it
    if (
      draftId !== current &&
      !stagedDashboards.isPointerTarget(current) &&
      stagedDashboards.isStagedFromOtherDashboard(current, api)
    ) {
      chat.remove(current);
      stagedDashboards.remove(current);
    }
    // a new conversation, or a panel pointer, gets the dashboard; a reopened dashboard has a new
    // api, but takes its draft back
    const attachmentId =
      dashboardAttachment?.id ??
      (isNewConversation || isForPointer || stagedDashboards.isStagedFromSameDashboard(draftId, api)
        ? draftId
        : undefined);
    const isShown = dashboardAttachment
      ? await isShownInDashboard(dashboardState, dashboardAttachment)
      : false;
    setShownAttachmentVersion(
      isShown && dashboardAttachment?.version !== undefined
        ? { attachmentId: dashboardAttachment.id, version: dashboardAttachment.version }
        : undefined
    );
    if (!attachmentId) {
      return undefined;
    }
    // the dashboard takes the attachment's updates, e.g. a copy opened for agent changes
    stagedDashboards.add(attachmentId, api);
    if (isForPointer && !dashboardAttachment) {
      stagedDashboards.addPointerTarget(attachmentId);
    }
    // the conversation already has what the dashboard shows, e.g. the agent's applied changes
    if (isShown) {
      chat.unstage(attachmentId);
      return attachmentId;
    }
    chat.stage({ id: attachmentId, origin, data: dashboardStateToAttachmentData(dashboardState) });
    return attachmentId;
  };

  const pointerJobs$ = new Subject<() => Promise<JobOutcome>>();
  const stageForPointer = (): Promise<string | undefined> =>
    new Promise((resolve, reject) => {
      pointerJobs$.next(async () => {
        try {
          resolve(await stageOpenDashboard({ isForPointer: true }));
        } catch (error) {
          reject(error);
        }
        return undefined;
      });
    });

  // never throws, since a throw would end the integration
  const reconcile = async (): Promise<JobOutcome> => {
    try {
      await stageOpenDashboard();
    } catch (error) {
      toasts.addError(error, { title: STAGE_DASHBOARD_ERROR_TITLE });
    }
    return undefined;
  };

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
      isStagedFromDashboard: (attachmentId) => stagedDashboards.isStagedFrom(attachmentId, api),
      isStagedFromSavedDashboard: stagedDashboards.isStagedFromSavedDashboard,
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
      const outcome = await applyAttachment({ attachment, api, dashboardLocator, toasts });
      // the new dashboard, e.g. an editable copy of a managed one, takes the attachment's next updates
      if (outcome === 'opened-new-dashboard') {
        stagedDashboards.remove(attachment.id);
      }
      return outcome;
    } catch (error) {
      toasts.addError(error, { title: APPLY_AGENT_CHANGES_ERROR_TITLE });
      return undefined;
    }
  };

  const conversationReconciles$ = chat.conversationChanges$.pipe(
    tap((change) => {
      attachments = change?.attachments;
      conversationId = change?.conversationId;
      // a sent draft is no longer staged, so its pointers no longer keep its id for the dashboard
      stagedDashboards.removePointerTargets(change?.attachmentIds ?? []);
    }),
    // a new conversation is published again while its first message is sent, before it gets its
    // id, so it needs the dashboard only once
    distinctUntilChanged((previous, current) =>
      Boolean(previous && current && !previous.conversationId && !current.conversationId)
    ),
    filter(Boolean),
    // the chat can only stage attachments once the change of the conversation has propagated
    debounceTime(0),
    map(() => reconcile)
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
    pointerJobs$
  )
    .pipe(
      concatMap((job) => job()),
      // the new dashboard replaces this one
      takeWhile((outcome) => outcome !== 'opened-new-dashboard')
    )
    .subscribe();

  const originSyncSubscription = createOriginSyncSubscription({
    api,
    checkSavedDashboardExist,
    getAttachments: () => attachments,
    updateOrigin: chat.updateOrigin,
  });

  openDashboardIntegration$.next({ api, stageForPointer });

  return () => {
    if (openDashboardIntegration$.getValue()?.api === api) {
      openDashboardIntegration$.next(undefined);
    }
    integrationSubscription.unsubscribe();
    originSyncSubscription.unsubscribe();
    setShownAttachmentVersion(undefined);
    otherDashboardUpdateNotifier.removeAll();
  };
};

export const createDashboardAppIntegration$ = (
  params: DashboardAppIntegrationParams
  // this stream is meant to be subscribed to for the side effect of registering the integration, it doesn't emit any values and completes when the integration is unregistered
): Observable<never> => new Observable<never>(() => registerDashboardAppIntegration(params));
