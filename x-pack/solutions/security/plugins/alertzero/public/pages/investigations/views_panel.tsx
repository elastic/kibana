/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import { EuiLink, EuiText, useEuiTheme, useGeneratedHtmlId } from '@elastic/eui';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { CoreStart } from '@kbn/core/public';
import {
  useCreateInvestigationView,
  useInvestigationViews,
} from '../../hooks/use_investigation_views_api';
import { getNavItemCss, NavSectionTitle } from '../../components/layout/alertzero_nav_item';
import { isPlainLeftClick } from './is_plain_left_click';
import { ASSIGNEE_ME, DEFAULT_QUEUE_STATE, type QueueState } from './queue_state';
import { TOASTS, VIEWS } from './translations';
import { ViewModal } from './view_modal';
import {
  applyViewState,
  BUILT_IN_VIEWS,
  findActiveView,
  toViewState,
  type QueueView,
} from './view_state';

export interface ViewsPanelProps {
  /** The queue as it is now. Absent outside the queue page: no view is highlighted or replaced. */
  state?: QueueState;
  onOpenState: (state: QueueState) => void;
  getStateHref: (state: QueueState) => string;
  /** True while the page's Save view button asks for the save modal. */
  isSaveRequested?: boolean;
  onSaveRequestHandled?: () => void;
  /** Leaves out "Assigned to me" for a user without a profile, which the view cannot resolve. */
  hasCurrentUserProfile: boolean;
}

const usesMe = ({ state }: QueueView): boolean => state.assignee?.includes(ASSIGNEE_ME) === true;

/**
 * The Saved views list in the side nav: the presets, then the user's saved views. Opening a view
 * writes its search, filters and sort to the URL, so the open view is a link like any other queue
 * state, and the one the queue currently matches is highlighted. Views are saved from the queue's
 * Save view button; renaming and deleting them is left to the platform's saved views management.
 */
export const ViewsPanel: React.FC<ViewsPanelProps> = ({
  state,
  onOpenState,
  getStateHref,
  isSaveRequested,
  onSaveRequestHandled,
  hasCurrentUserProfile,
}) => {
  const { euiTheme } = useEuiTheme();
  const {
    services: { notifications },
  } = useKibana<CoreStart>();
  const titleId = useGeneratedHtmlId();
  const { data: savedViews, isError } = useInvestigationViews();
  const createView = useCreateInvestigationView();

  const views = useMemo(
    (): QueueView[] => [
      ...BUILT_IN_VIEWS.filter((view) => hasCurrentUserProfile || !usesMe(view)),
      ...(savedViews ?? []).map(({ id, name, state: viewState }) => ({
        id,
        name,
        state: viewState,
        isBuiltIn: false,
      })),
    ],
    [hasCurrentUserProfile, savedViews]
  );
  const activeViewId = useMemo(
    () => (state ? findActiveView(views, state)?.id : undefined),
    [state, views]
  );

  const saveNew = useCallback(
    ({ name }: { name: string }) =>
      state &&
      createView.mutate(
        { name, state: toViewState(state) },
        {
          onSuccess: () => {
            notifications.toasts.addSuccess(TOASTS.viewSaved);
            onSaveRequestHandled?.();
          },
          onError: () => notifications.toasts.addDanger(TOASTS.viewSaveError),
        }
      ),
    [createView, notifications, onSaveRequestHandled, state]
  );

  return (
    <div data-test-subj="alertzeroInvestigationViews">
      <NavSectionTitle id={titleId}>{VIEWS.title}</NavSectionTitle>
      <ul
        aria-labelledby={titleId}
        css={{ display: 'flex', flexDirection: 'column', gap: 2, margin: 0, padding: 0 }}
      >
        {views.map((view) => {
          const isActive = view.id === activeViewId;
          const viewQueueState = applyViewState(view.state, state ?? DEFAULT_QUEUE_STATE);
          return (
            <li key={view.id}>
              <EuiLink
                aria-current={isActive ? 'true' : undefined}
                href={getStateHref(viewQueueState)}
                onClick={(event: React.MouseEvent) => {
                  if (isPlainLeftClick(event)) {
                    event.preventDefault();
                    onOpenState(viewQueueState);
                  }
                }}
                css={getNavItemCss(euiTheme, isActive)}
                data-test-subj={`alertzeroInvestigationView-${view.id}`}
              >
                <span className="eui-textTruncate">{view.name}</span>
              </EuiLink>
            </li>
          );
        })}
      </ul>
      {isError && (
        <EuiText size="xs" color="danger" data-test-subj="alertzeroInvestigationViewsError">
          {VIEWS.loadError}
        </EuiText>
      )}

      {isSaveRequested && state && (
        <ViewModal
          isSaving={createView.isLoading}
          onCancel={() => onSaveRequestHandled?.()}
          onSave={saveNew}
        />
      )}
    </div>
  );
};
