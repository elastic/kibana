/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useState } from 'react';
import { i18n } from '@kbn/i18n';
import type { OnSaveProps } from '@kbn/saved-objects-plugin/public';
import type { DiscoverSession } from '@kbn/saved-search-plugin/common';
import type { DataViewListItem } from '@kbn/data-views-plugin/public';
import {
  DiscoverInDashboardEventDataKeys,
  DiscoverInDashboardEventName,
} from '../../../../../ebt_manager/discover_in_dashboard_event_definition';
import type { DiscoverServices } from '../../../../../build_services';
import { TransferAction } from '../../../../../plugin_imports/embeddable_editor_service';
import {
  getSerializedSearchSourceDataViewDetails,
  internalStateActions,
  selectAllTabs,
  selectCurrentProfileLocatorState,
  selectPersistedDiscoverSession,
  selectSavedDataViews,
  selectTab,
  selectTabRuntimeState,
  useCurrentTabRuntimeState,
  useCurrentTabSelector,
  useInternalStateDispatch,
  useInternalStateGetState,
  useInternalStateSelector,
  useRuntimeStateManager,
  type RuntimeStateManager,
  type TabState,
} from '../../../state_management/redux';
import {
  DiscoverSessionSaveDashboardModal,
  type DiscoverSessionSaveDashboardModalSaveProps,
} from './discover_session_save_dashboard_modal';

export interface DiscoverSessionSaveModalContainerProps {
  initialCopyOnSave?: boolean;
  initialTitle?: string;
  onClose: () => void;
  onSaveCb?: () => void;
  services: DiscoverServices;
}

export const DiscoverSessionSaveModalContainer = ({
  initialCopyOnSave,
  initialTitle,
  onClose,
  onSaveCb,
  services,
}: DiscoverSessionSaveModalContainerProps) => {
  const dispatch = useInternalStateDispatch();
  const getState = useInternalStateGetState();
  const runtimeStateManager = useRuntimeStateManager();
  const scopedEbtManager = useCurrentTabRuntimeState((tab) => tab.scopedEbtManager$);
  const controlGroupState = useCurrentTabSelector((tab) => tab.attributes.controlGroupState);
  const allTabs = useInternalStateSelector(selectAllTabs);
  const persistedDiscoverSession = useInternalStateSelector(selectPersistedDiscoverSession);
  const savedDataViews = useInternalStateSelector(selectSavedDataViews);

  const isEmbeddedEditor = services.embeddableEditor.isEmbeddedEditor();

  const timeRestore = persistedDiscoverSession?.tabs.some((tab) => tab.timeRestore) ?? false;
  const isTimeBased = hasTimeBasedTab({ tabs: allTabs, savedDataViews, runtimeStateManager });
  const hasUnresolvedTab = hasUnresolvedDataViewTab({
    tabs: allTabs,
    savedDataViews,
    runtimeStateManager,
  });
  const initialTimeRestore = timeRestore && (isTimeBased || hasUnresolvedTab);

  const isSaveCallbackFlow = Boolean(onSaveCb);

  const [hasTimeRestoreError, setHasTimeRestoreError] = useState(false);
  const [copyOnSaveToggled, setCopyOnSaveToggled] = useState(false);

  const showDashboardOptionsForSaveAs = initialCopyOnSave || copyOnSaveToggled;
  const showDashboardOptionsForNewSession = !isEmbeddedEditor && !persistedDiscoverSession?.id;

  const showDashboardOptions =
    !isSaveCallbackFlow && (showDashboardOptionsForSaveAs || showDashboardOptionsForNewSession);

  const onCopyOnSaveChange = useCallback((newCopyOnSave: boolean) => {
    setCopyOnSaveToggled(newCopyOnSave);
  }, []);

  const executeSave = async ({
    newCopyOnSave,
    newDescription,
    newTags,
    newTimeRestore,
    newTitle,
  }: OnSaveProps & {
    newTags: string[];
    newTimeRestore: boolean;
  }): Promise<{
    discoverSession: DiscoverSession | undefined;
    nextSelectedTabId?: string;
  }> => {
    const userWantsCopy = initialCopyOnSave || newCopyOnSave;
    const effectiveCopyOnSave = userWantsCopy && !!persistedDiscoverSession?.id;

    // Tabs that have not been opened yet need the data view list to tell whether they are time-based
    await dispatch(internalStateActions.loadDataViewListOnce());

    const state = getState();
    const isTimeBasedOnSave = hasTimeBasedTab({
      tabs: selectAllTabs(state),
      savedDataViews: selectSavedDataViews(state),
      runtimeStateManager,
    });

    if (newTimeRestore && !isTimeBasedOnSave) {
      setHasTimeRestoreError(true);
      return { discoverSession: undefined };
    }

    setHasTimeRestoreError(false);

    return await dispatch(
      internalStateActions.saveDiscoverSession({
        newTitle,
        newTimeRestore,
        newCopyOnSave: effectiveCopyOnSave,
        newDescription,
        newTags,
      })
    ).unwrap();
  };

  const onSave = async (props: DiscoverSessionSaveDashboardModalSaveProps) => {
    try {
      const response = await executeSave(props);

      if (!response.discoverSession) return;

      const userWantsCopy = initialCopyOnSave || props.newCopyOnSave;
      const shouldNavigateToSavedSession =
        (isEmbeddedEditor && userWantsCopy) ||
        (!isEmbeddedEditor && response.discoverSession.id !== persistedDiscoverSession?.id);

      if (props.dashboardId) {
        scopedEbtManager.trackDiscoverToDashboardEvent({
          [DiscoverInDashboardEventDataKeys.EVENT_NAME]: DiscoverInDashboardEventName.savedSession,
          [DiscoverInDashboardEventDataKeys.SAVED_SESSION_ID]: response.discoverSession.id,
          [DiscoverInDashboardEventDataKeys.DASHBOARD_ID]: props.dashboardId,
        });
        services.embeddableEditor.transferBackToEditor(TransferAction.SaveByReference, {
          app: 'dashboards',
          path: props.dashboardId === 'new' ? '#/create' : `#/view/${props.dashboardId}`,
          newPanel: isEmbeddedEditor && userWantsCopy,
          state: {
            savedObjectId: response.discoverSession.id,
            controlGroupState,
          },
        });
        return;
      }

      services.toastNotifications.addSuccess({
        title: i18n.translate('discover.notifications.savedSearchTitle', {
          defaultMessage: `Discover session ''{savedSearchTitle}'' was saved`,
          values: { savedSearchTitle: props.newTitle },
        }),
        'data-test-subj': 'saveSearchSuccess',
      });

      if (onSaveCb) {
        onSaveCb();
      } else {
        if (shouldNavigateToSavedSession) {
          services.embeddableEditor.clearEditorState();

          // Preserve URL profile state when navigating to the saved session,
          // otherwise it will be cleared by URL sync in create_url_sync_observables.ts.
          const nextTab = response.nextSelectedTabId
            ? selectTab(getState(), response.nextSelectedTabId)
            : undefined;
          const profileState = nextTab
            ? selectCurrentProfileLocatorState({
                runtimeStateManager,
                tabId: nextTab.id,
                profileStateMap: nextTab.profileState,
                profileStateRegistry: services.profileStateRegistry,
              })
            : undefined;

          // Close the modal only once the URL points at the saved session, since a reload of the
          // draft URL after local tabs are stored for the new session would open a default tab.
          await services.locator.navigate({
            savedSearchId: response.discoverSession.id,
            ...(response?.nextSelectedTabId ? { tab: { id: response.nextSelectedTabId } } : {}),
            ...(profileState ? { profileState } : {}),
          });
        } else if (isEmbeddedEditor) {
          services.embeddableEditor.transferBackToEditor(TransferAction.SaveSession, {
            state: { controlGroupState },
          });
        }
      }

      onClose();
    } catch (error) {
      const title = i18n.translate('discover.notifications.notSavedSearchTitle', {
        defaultMessage: `Discover session ''{savedSearchTitle}'' was not saved`,
        values: { savedSearchTitle: props.newTitle },
      });

      const { name, message, responseMessage } = error;
      const genericMessage = i18n.translate('discover.notifications.sessionSaveRequestFailed', {
        defaultMessage: 'We couldn’t complete this action.',
      });

      if (responseMessage) {
        // The error dialog renders `stack` in a code block.
        services.toastNotifications.addError(
          { name, message: genericMessage, stack: responseMessage },
          { title }
        );
        return;
      }

      services.toastNotifications.addDanger({ title, text: message || genericMessage });
    }
  };

  return (
    <DiscoverSessionSaveDashboardModal
      description={persistedDiscoverSession?.description}
      hasLibraryItemWithTitle={services.discoverSessionService.hasLibraryItemWithTitle}
      hideDashboardOptions={!showDashboardOptions}
      initialTags={persistedDiscoverSession?.tags ?? []}
      initialTimeRestore={initialTimeRestore}
      isTimeBased={isTimeBased}
      hasTimeRestoreError={hasTimeRestoreError}
      managed={persistedDiscoverSession?.managed ?? false}
      onClose={onClose}
      onCopyOnSaveChange={onCopyOnSaveChange}
      onSave={onSave}
      savedObjectsTagging={services.savedObjectsTagging}
      sessionId={initialCopyOnSave ? undefined : persistedDiscoverSession?.id}
      title={persistedDiscoverSession?.title ?? initialTitle ?? ''}
    />
  );
};

const hasTimeBasedTab = ({
  tabs,
  savedDataViews,
  runtimeStateManager,
}: {
  tabs: TabState[];
  savedDataViews: DataViewListItem[];
  runtimeStateManager: RuntimeStateManager;
}) =>
  tabs.some((tab) => {
    const tabRuntimeState = selectTabRuntimeState(runtimeStateManager, tab.id);
    const tabDataSource = tabRuntimeState.currentDataSource$.getValue();

    if (tabDataSource) return tabDataSource.isTimeBased();

    const tabDataViewDetails = getSerializedSearchSourceDataViewDetails(
      tab.initialInternalState?.serializedSearchSource,
      savedDataViews
    );

    return Boolean(tabDataViewDetails?.timeFieldName);
  });

const hasUnresolvedDataViewTab = ({
  tabs,
  savedDataViews,
  runtimeStateManager,
}: Parameters<typeof hasTimeBasedTab>[0]) =>
  tabs.some((tab) => {
    const tabRuntimeState = selectTabRuntimeState(runtimeStateManager, tab.id);

    if (tabRuntimeState.currentDataSource$.getValue()) return false;

    const serializedSearchSource = tab.initialInternalState?.serializedSearchSource;

    if (typeof serializedSearchSource?.index !== 'string') return false;

    return !getSerializedSearchSourceDataViewDetails(serializedSearchSource, savedDataViews);
  });
