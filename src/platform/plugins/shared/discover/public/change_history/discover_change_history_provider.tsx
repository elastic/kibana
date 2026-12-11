/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useMemo } from 'react';
import { EuiBadge, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  ChangeHistoryModal,
  ChangeHistoryPreview,
  ChangeHistoryProvider,
  type ChangeHistoryBadgeRenderFn,
  type ChangeHistoryPreviewRenderFn,
} from '@kbn/change-history-ui';
import {
  DISCOVER_SESSION_HISTORY_DATASET,
  DISCOVER_SESSION_HISTORY_MODULE,
  DISCOVER_SESSION_HISTORY_OBJECT_TYPE,
} from '../../common/constants';
import { useDiscoverServices } from '../hooks/use_discover_services';
import {
  internalStateActions,
  useInternalStateDispatch,
  useInternalStateSelector,
} from '../application/main/state_management/redux';
import { createDiscoverChangeHistoryAdapter } from './discover_change_history_adapter';

const SCOPE = {
  module: DISCOVER_SESSION_HISTORY_MODULE,
  dataset: DISCOVER_SESSION_HISTORY_DATASET,
  objectType: DISCOVER_SESSION_HISTORY_OBJECT_TYPE,
};

// `unsavedChanges` is off on purpose: restoring replaces every tab of the open session, including
// changes that were not saved, without a warning. Enabling it needs `getPendingChange` on the adapter,
// which requires serializing the current tabs as the snapshot of an "unsaved changes" row.
const FEATURES = { compare: true, restore: true, unsavedChanges: false };

const renderBadge: ChangeHistoryBadgeRenderFn = ({ item }) => (
  <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
    {item.isCurrent && (
      <EuiFlexItem grow={false}>
        <EuiBadge color="hollow">
          {i18n.translate('discover.changeHistory.currentVersionBadge', {
            defaultMessage: 'Current version',
          })}
        </EuiBadge>
      </EuiFlexItem>
    )}
    {Boolean(item.metadata?.version) && (
      <EuiFlexItem grow={false}>
        <EuiBadge color="hollow">
          {i18n.translate('discover.changeHistory.versionBadge', {
            defaultMessage: 'v{version}',
            values: { version: String(item.metadata?.version) },
          })}
        </EuiBadge>
      </EuiFlexItem>
    )}
  </EuiFlexGroup>
);

/** Shows the JSON snapshot of a version, or the JSON comparison when the user requested one. */
const renderPreview: ChangeHistoryPreviewRenderFn = ({
  change,
  compareSpec,
  compareMode,
  diffTelemetry,
}) => {
  const isComparing = Boolean(compareMode && compareSpec);

  return (
    <ChangeHistoryPreview
      baseline={isComparing ? (compareSpec?.baseline.snapshot as object) : undefined}
      target={isComparing ? (compareSpec?.target.snapshot as object) : (change.snapshot as object)}
      compareSpec={isComparing ? compareSpec : undefined}
      diffTelemetry={diffTelemetry}
      language="json"
    />
  );
};

export const DiscoverChangeHistoryProvider = ({
  children,
}: {
  children: React.ReactNode;
}): JSX.Element => {
  const { http, capabilities, core } = useDiscoverServices();
  const persistedDiscoverSession = useInternalStateSelector(
    (state) => state.persistedDiscoverSession
  );
  const sessionId = persistedDiscoverSession?.id ?? '';
  const canRestore = Boolean(capabilities.discover_v2.save) && !persistedDiscoverSession?.managed;

  const dispatch = useInternalStateDispatch();

  // The restore already happened on the server, so a failure to load it in the app must not be reported
  // as a failed restore: the history would not refresh and retrying would create a duplicate version.
  // Reloading the page wouldn't show it either, as the URL and local tab state take priority over
  // the persisted tabs.
  const onRestored = useCallback(async () => {
    try {
      await dispatch(internalStateActions.restoreDiscoverSession()).unwrap();
    } catch (error) {
      core.notifications.toasts.addError(
        error instanceof Error ? error : new Error(String(error)),
        {
          title: i18n.translate('discover.changeHistory.restoreReloadErrorTitle', {
            defaultMessage: 'The session was restored, but Discover could not load it',
          }),
          toastMessage: i18n.translate('discover.changeHistory.restoreReloadErrorMessage', {
            defaultMessage: 'Reload the page to see the restored version.',
          }),
        }
      );
    }
  }, [dispatch, core.notifications.toasts]);

  const adapter = useMemo(
    () => createDiscoverChangeHistoryAdapter({ http, canRestore, onRestored }),
    [http, canRestore, onRestored]
  );

  const labels = useMemo(
    () => ({
      previewBackLabel: i18n.translate('discover.changeHistory.backToDiscover', {
        defaultMessage: 'Back to Discover',
      }),
      previewTitle: persistedDiscoverSession?.title ?? sessionId,
    }),
    [persistedDiscoverSession?.title, sessionId]
  );

  const permissions = useMemo(() => ({ canRestore }), [canRestore]);

  return (
    <ChangeHistoryProvider
      objectId={sessionId}
      adapter={adapter}
      renderPreview={renderPreview}
      renderBadge={renderBadge}
      labels={labels}
      features={FEATURES}
      permissions={permissions}
      scope={SCOPE}
      analytics={core.analytics}
    >
      {children}
      <ChangeHistoryModal />
    </ChangeHistoryProvider>
  );
};
