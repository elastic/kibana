/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  EuiButtonIcon,
  EuiConfirmModal,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { CoreStart } from '@kbn/core/public';
import {
  useCreateInvestigationView,
  useDeleteInvestigationView,
  useInvestigationViews,
  useUpdateInvestigationView,
} from '../../hooks/use_investigation_views_api';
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
  /** Absent where there is no queue to save, which hides the add button. */
  onRequestSave?: () => void;
  onSaveRequestHandled?: () => void;
  /** Leaves out "Assigned to me" for a user without a profile, which the view cannot resolve. */
  hasCurrentUserProfile: boolean;
}

type ModalState = { type: 'edit'; view: QueueView } | { type: 'delete'; view: QueueView } | null;

const usesMe = ({ state }: QueueView): boolean => state.assignee?.includes(ASSIGNEE_ME) === true;

/**
 * The Views list: read-only presets, then the user's saved views with rename and delete. Opening
 * a view writes its search, filters and sort to the URL, so the open view is a link like any
 * other queue state, and the one the queue currently matches is highlighted.
 */
export const ViewsPanel: React.FC<ViewsPanelProps> = ({
  state,
  onOpenState,
  getStateHref,
  isSaveRequested,
  onRequestSave,
  onSaveRequestHandled,
  hasCurrentUserProfile,
}) => {
  const { euiTheme } = useEuiTheme();
  const {
    services: { notifications },
  } = useKibana<CoreStart>();
  const titleId = useGeneratedHtmlId();
  const deleteTitleId = useGeneratedHtmlId();
  const { data: savedViews, isError } = useInvestigationViews();
  const createView = useCreateInvestigationView();
  const updateView = useUpdateInvestigationView();
  const deleteView = useDeleteInvestigationView();
  const [modal, setModal] = useState<ModalState>(null);
  const [isEditing, setIsEditing] = useState(false);
  const closeModal = useCallback(() => setModal(null), []);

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

  const saveEdit = useCallback(
    (view: QueueView, { name, replaceState }: { name: string; replaceState: boolean }) =>
      updateView.mutate(
        {
          id: view.id,
          body: { name, ...(replaceState && state && { state: toViewState(state) }) },
        },
        {
          onSuccess: () => {
            notifications.toasts.addSuccess(TOASTS.viewSaved);
            closeModal();
          },
          onError: () => notifications.toasts.addDanger(TOASTS.viewSaveError),
        }
      ),
    [closeModal, notifications, state, updateView]
  );

  const confirmDelete = useCallback(
    (view: QueueView) =>
      deleteView.mutate(view.id, {
        onSuccess: () => {
          notifications.toasts.addSuccess(TOASTS.viewDeleted);
          closeModal();
        },
        onError: () => notifications.toasts.addDanger(TOASTS.viewDeleteError),
      }),
    [closeModal, deleteView, notifications]
  );

  return (
    <div data-test-subj="alertzeroInvestigationViews">
      <EuiFlexGroup
        alignItems="center"
        justifyContent="spaceBetween"
        gutterSize="xs"
        responsive={false}
        css={{ padding: `${euiTheme.size.m} ${euiTheme.size.s} ${euiTheme.size.xs}` }}
      >
        <EuiFlexItem>
          <EuiText size="xs" color="subdued" css={{ fontWeight: euiTheme.font.weight.semiBold }}>
            <span id={titleId}>{VIEWS.title}</span>
          </EuiText>
        </EuiFlexItem>
        {onRequestSave && (
          <EuiFlexItem grow={false}>
            <EuiToolTip content={VIEWS.saveCurrent} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="plus"
                size="xs"
                color="text"
                aria-label={VIEWS.saveCurrent}
                onClick={onRequestSave}
                data-test-subj="alertzeroInvestigationViewsAdd"
              />
            </EuiToolTip>
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <EuiToolTip content={VIEWS.manage} disableScreenReaderOutput>
            <EuiButtonIcon
              iconType="pencil"
              size="xs"
              color="text"
              display={isEditing ? 'base' : 'empty'}
              aria-label={VIEWS.manage}
              aria-pressed={isEditing}
              onClick={() => setIsEditing((editing) => !editing)}
              data-test-subj="alertzeroInvestigationViewsManage"
            />
          </EuiToolTip>
        </EuiFlexItem>
      </EuiFlexGroup>
      <ul aria-labelledby={titleId}>
        {views.map((view) => {
          const isActive = view.id === activeViewId;
          const viewQueueState = applyViewState(view.state, state ?? DEFAULT_QUEUE_STATE);
          return (
            <li key={view.id}>
              <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
                <EuiFlexItem css={{ minWidth: 0 }}>
                  <EuiLink
                    color={isActive ? 'primary' : 'text'}
                    aria-current={isActive ? 'true' : undefined}
                    href={getStateHref(viewQueueState)}
                    onClick={(event: React.MouseEvent) => {
                      if (isPlainLeftClick(event)) {
                        event.preventDefault();
                        onOpenState(viewQueueState);
                      }
                    }}
                    css={{
                      display: 'block',
                      padding: `${euiTheme.size.xs} ${euiTheme.size.s}`,
                      borderRadius: euiTheme.border.radius.small,
                      textDecoration: 'none',
                      backgroundColor: isActive
                        ? euiTheme.colors.backgroundBaseInteractiveSelect
                        : undefined,
                      fontWeight: isActive
                        ? euiTheme.font.weight.semiBold
                        : euiTheme.font.weight.regular,
                      '&:hover': { textDecoration: 'none' },
                    }}
                    data-test-subj={`alertzeroInvestigationView-${view.id}`}
                  >
                    <EuiText size="s" className="eui-textTruncate">
                      {view.name}
                    </EuiText>
                  </EuiLink>
                </EuiFlexItem>
                {isEditing && !view.isBuiltIn && (
                  <>
                    <EuiFlexItem grow={false}>
                      <EuiToolTip content={VIEWS.edit(view.name)} disableScreenReaderOutput>
                        <EuiButtonIcon
                          iconType="pencil"
                          size="xs"
                          color="text"
                          aria-label={VIEWS.edit(view.name)}
                          onClick={() => setModal({ type: 'edit', view })}
                          data-test-subj={`alertzeroInvestigationViewEdit-${view.id}`}
                        />
                      </EuiToolTip>
                    </EuiFlexItem>
                    <EuiFlexItem grow={false}>
                      <EuiToolTip content={VIEWS.delete(view.name)} disableScreenReaderOutput>
                        <EuiButtonIcon
                          iconType="trash"
                          size="xs"
                          color="danger"
                          aria-label={VIEWS.delete(view.name)}
                          onClick={() => setModal({ type: 'delete', view })}
                          data-test-subj={`alertzeroInvestigationViewDelete-${view.id}`}
                        />
                      </EuiToolTip>
                    </EuiFlexItem>
                  </>
                )}
              </EuiFlexGroup>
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
      {modal?.type === 'edit' && (
        <ViewModal
          initialName={modal.view.name}
          canReplaceState={state !== undefined}
          isSaving={updateView.isLoading}
          onCancel={closeModal}
          onSave={(values) => saveEdit(modal.view, values)}
        />
      )}
      {modal?.type === 'delete' && (
        <EuiConfirmModal
          aria-labelledby={deleteTitleId}
          titleProps={{ id: deleteTitleId }}
          title={VIEWS.deleteModalTitle(modal.view.name)}
          onCancel={closeModal}
          onConfirm={() => confirmDelete(modal.view)}
          cancelButtonText={VIEWS.cancel}
          confirmButtonText={VIEWS.deleteConfirm}
          buttonColor="danger"
          isLoading={deleteView.isLoading}
          data-test-subj="alertzeroInvestigationViewDeleteModal"
        >
          {VIEWS.deleteModalBody}
        </EuiConfirmModal>
      )}
    </div>
  );
};
