/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Latest lab: extras injected into the "Inventory" side panel (the entity-centric
 * panel renamed to "Inventory" in Latest mode). Rendered via the chrome side
 * nav's extension slots, exactly like the super-short-term integrations panel:
 *
 *   - Header (top, via `sidePanelHeader` / `__kbnSideNavPanelHeader__`): a search
 *     box that filters both the "Saved views" list and the category items. It
 *     writes to the shared nav-search store (`setIntegrationsSearch`), which the
 *     Observability nav tree reads to rebuild the filtered panel — the same
 *     store super-short-term uses, safe to share since the lab modes are
 *     mutually exclusive.
 *   - Section action (via `getSectionAction` / `__kbnSideNavSectionAction__`):
 *     Show all / Show less (when >5 views) plus a "Manage saved views" cog.
 *     The expand control is a real EUI button here because chrome nav item
 *     titles can't carry icons or `[+]` markers (toSentenceCase).
 *
 * Everything here self-gates on `labMode === 'latest'`, so no other mode is
 * affected. The actual slot registration is coordinated in `nav_footer.tsx`
 * (the global slot keys are single-valued, so one registration composes both
 * the super-short-term and Latest renderers).
 */

import React, { useCallback, useState, useSyncExternalStore } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiDragDropContext,
  EuiDraggable,
  EuiDroppable,
  EuiEmptyPrompt,
  EuiFieldSearch,
  EuiFieldText,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiIcon,
  EuiListGroup,
  EuiListGroupItem,
  EuiPopover,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTextArea,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { DragDropContextProps } from '@elastic/eui';
import type { DraggableProvidedDragHandleProps } from '@hello-pangea/dnd';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type { CoreStart } from '@kbn/core/public';
import useObservable from 'react-use/lib/useObservable';
import { BehaviorSubject } from 'rxjs';
import { setIntegrationsSearch, useIntegrationsSearch } from '@kbn/entity-centric-lab-flyout';
import type { SavedView } from './use_saved_views';
import { isViewNameTaken, MAX_VIEW_DESCRIPTION_LENGTH, useSavedViews } from './use_saved_views';

const LAB_MODE_SETTING = 'discover:labMode';
// `latest` and its `elasticOn` clone both light up the Latest-only Inventory
// extras; treat them identically here.
const LATEST_MODES = ['latest', 'elasticOn'];
// Cap matching the Save / SavedViewsBar rename inputs.
const MAX_VIEW_NAME_LENGTH = 50;

/** Must match observability's `SAVED_VIEWS_COLLAPSED_LIMIT`. */
const SAVED_VIEWS_COLLAPSED_LIMIT = 5;

// ---------------------------------------------------------------------------
// Saved-views expand state — mirrors observability's store via the same
// `globalThis` key so the section-action button and the nav tree stay in sync.
// ---------------------------------------------------------------------------

const GLOBAL_SAVED_VIEWS_EXPANDED_KEY = '__kbnEntityCentricLab_savedViewsExpanded__' as const;

interface SavedViewsExpandedSnapshot {
  readonly expanded: boolean;
  readonly suppressedLoadViewId: string | null;
}

interface SavedViewsExpandedState {
  readonly subject: BehaviorSubject<SavedViewsExpandedSnapshot>;
}

const getExpandedState = (): SavedViewsExpandedState => {
  const root = globalThis as unknown as Record<string, SavedViewsExpandedState | undefined>;
  let state = root[GLOBAL_SAVED_VIEWS_EXPANDED_KEY];
  if (!state) {
    state = {
      subject: new BehaviorSubject<SavedViewsExpandedSnapshot>({
        expanded: false,
        suppressedLoadViewId: null,
      }),
    };
    root[GLOBAL_SAVED_VIEWS_EXPANDED_KEY] = state;
  }
  return state;
};

const getSavedViewsExpanded = (): boolean => getExpandedState().subject.getValue().expanded;

const setSavedViewsExpanded = (expanded: boolean): void => {
  const state = getExpandedState();
  const prev = state.subject.getValue();
  if (expanded) {
    if (prev.expanded && prev.suppressedLoadViewId === null) return;
    state.subject.next({ expanded: true, suppressedLoadViewId: null });
    return;
  }
  const loadViewId =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('loadView')
      : null;
  const next: SavedViewsExpandedSnapshot = {
    expanded: false,
    suppressedLoadViewId: loadViewId,
  };
  if (prev.expanded === next.expanded && prev.suppressedLoadViewId === next.suppressedLoadViewId) {
    return;
  }
  state.subject.next(next);
};

interface ManageSavedViewsRequest {
  readonly open: boolean;
  readonly showDefault: boolean;
  /**
   * Phase 3 extras in the edit form and the row list: description, default, and
   * stored time. Phase 1 keeps the dialog to the view name.
   */
  readonly showExtendedFields?: boolean;
  readonly getTime?: () => { from: string; to: string };
}

const manageSavedViews$ = new BehaviorSubject<ManageSavedViewsRequest>({
  open: false,
  showDefault: false,
});

/** Opens the manage dialog outside the nav popover, so it survives the popover closing. */
export const openManageSavedViews = (request: Omit<ManageSavedViewsRequest, 'open'>): void => {
  manageSavedViews$.next({ ...request, open: true });
};

const closeManageSavedViews = (): void => {
  const current = manageSavedViews$.getValue();
  if (!current.open) return;
  manageSavedViews$.next({ ...current, open: false });
};

const useSavedViewsExpanded = (): boolean =>
  useSyncExternalStore(
    (listener) => {
      const subscription = getExpandedState().subject.subscribe(() => listener());
      return () => subscription.unsubscribe();
    },
    getSavedViewsExpanded,
    () => false
  );

const useLabModeIsLatest = (coreStart: CoreStart): boolean => {
  const labMode = useObservable(
    coreStart.uiSettings.get$<string>(LAB_MODE_SETTING, 'off'),
    coreStart.uiSettings.get<string>(LAB_MODE_SETTING, 'off')
  );
  return LATEST_MODES.includes(labMode);
};

// The "default view" affordance is ElasticOn-only (see all_entities_view).
const useLabModeIsElasticOn = (coreStart: CoreStart): boolean => {
  const labMode = useObservable(
    coreStart.uiSettings.get$<string>(LAB_MODE_SETTING, 'off'),
    coreStart.uiSettings.get<string>(LAB_MODE_SETTING, 'off')
  );
  return labMode === 'elasticOn';
};

/**
 * Search box at the top of the "Inventory" panel (Latest only). Mirrors the
 * super-short-term header search: writes to the shared nav-search store so the
 * Observability nav tree can filter the panel's contents.
 */
export const LatestInventoryNavHeader = ({ coreStart }: { coreStart: CoreStart }) => {
  return null;

  const wrapperStyles = css`
    padding: ${euiTheme.size.s} ${euiTheme.size.m} 0;
  `;

  // The panel wraps its content in a roving-tabindex keydown handler that
  // hijacks Arrow/Home/End to move between nav links; stop propagation here so
  // those keys behave normally inside the search box.
  return (
    <div css={wrapperStyles} onKeyDown={(event) => event.stopPropagation()}>
      <EuiFieldSearch
        compressed
        fullWidth
        incremental
        value={query}
        placeholder={i18n.translate(
          'xpack.streams.entityCentricLab.savedViews.nav.searchPlaceholder',
          {
            defaultMessage: 'Search',
          }
        )}
        onChange={(event) => setIntegrationsSearch(event.target.value)}
        aria-label={i18n.translate(
          'xpack.streams.entityCentricLab.savedViews.nav.searchAriaLabel',
          {
            defaultMessage: 'Search saved views and categories',
          }
        )}
        data-test-subj="entityCentricLabInventoryNavSearch"
      />
    </div>
  );
};

/**
 * The "manage saved views" cog, rendered right-aligned on the "Saved views"
 * section header via the chrome side nav's `getSectionAction` slot. Opens a
 * modal listing every saved view with rename / delete. Latest-only.
 *
 * Also hosts the Show all / Show less control (real EUI button + icon). Chrome
 * nav item titles go through `toSentenceCase` and can't reliably carry icons
 * or `[+]`/`[-]` markers — same trap as the AI/ML glossary — so this lives
 * in the React section-action slot instead of as a synthetic nav child.
 */
export const SavedViewsSectionAction = ({
  coreStart,
  getTime,
}: {
  coreStart: CoreStart;
  /** Snapshot of the shared time filter, used when enabling "store time". */
  getTime?: () => { from: string; to: string };
}) => {
  const isLatest = useLabModeIsLatest(coreStart);
  const isElasticOn = useLabModeIsElasticOn(coreStart);
  const { views } = useSavedViews();
  const searchQuery = useIntegrationsSearch();
  const expanded = useSavedViewsExpanded();

  if (!isLatest) return null;

  const manageLabel = i18n.translate('xpack.streams.entityCentricLab.savedViews.nav.manage', {
    defaultMessage: 'Manage saved views',
  });

  const filteredCount = views.filter((view) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return view.name.toLowerCase().includes(q);
  }).length;
  const needsCollapse = filteredCount > SAVED_VIEWS_COLLAPSED_LIMIT;

  const toggleLabel = expanded
    ? i18n.translate('xpack.streams.entityCentricLab.savedViews.nav.showLess', {
        defaultMessage: 'Show less',
      })
    : i18n.translate('xpack.streams.entityCentricLab.savedViews.nav.showAll', {
        defaultMessage: 'Show all',
      });

  return (
    <>
      <EuiFlexGroup
        gutterSize="xs"
        alignItems="center"
        justifyContent="flexEnd"
        responsive={false}
        css={css`
          margin-left: auto;
        `}
      >
        {needsCollapse ? (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              flush="both"
              iconType={expanded ? 'minusCircle' : 'plusCircle'}
              onClick={() => setSavedViewsExpanded(!expanded)}
              data-test-subj="entityCentricLabSavedViewsExpandToggle"
            >
              {toggleLabel}
            </EuiButtonEmpty>
          </EuiFlexItem>
        ) : null}
        <EuiFlexItem grow={false}>
          <EuiToolTip content={manageLabel} disableScreenReaderOutput>
            <EuiButtonIcon
              iconType="gear"
              color="text"
              size="xs"
              aria-label={manageLabel}
              onClick={() =>
                openManageSavedViews({
                  showDefault:
                    isElasticOn && window.localStorage.getItem('elasticOn_v_phase') === 'phase3',
                  showExtendedFields:
                    !isElasticOn || window.localStorage.getItem('elasticOn_v_phase') === 'phase3',
                  getTime,
                })
              }
              data-test-subj="entityCentricLabManageSavedViewsButton"
            />
          </EuiToolTip>
        </EuiFlexItem>
      </EuiFlexGroup>
    </>
  );
};

/**
 * Manage-saved-views dialog. Mounted once for the whole Kibana session so it
 * stays open when the collapsed-nav popover that launched it closes.
 */
export const ManageSavedViewsHost = ({ coreStart }: { coreStart: CoreStart }) => {
  const request = useObservable(manageSavedViews$, manageSavedViews$.getValue());
  const isLatest = useLabModeIsLatest(coreStart);
  if (!isLatest || !request.open) return null;
  return (
    <ManageSavedViewsModal
      onClose={closeManageSavedViews}
      showDefault={request.showDefault}
      showExtendedFields={request.showExtendedFields ?? true}
      getTime={request.getTime}
    />
  );
};

// ---------------------------------------------------------------------------
// Manage modal
// ---------------------------------------------------------------------------

const listCss = css`
  min-width: 360px;
`;

const rowLabelCss = css`
  min-width: 0;
`;

const dragHandleCss = css`
  display: inline-flex;
  cursor: grab;
`;

const ManageSavedViewsModal = ({
  onClose,
  showDefault = false,
  showExtendedFields = true,
  getTime,
}: {
  onClose: () => void;
  showDefault?: boolean;
  showExtendedFields?: boolean;
  getTime?: () => { from: string; to: string };
}) => {
  const { euiTheme } = useEuiTheme();
  const {
    views,
    renameView,
    setViewDescription,
    setViewStoreTime,
    deleteView,
    reorderViews,
    defaultViewId,
    setDefaultView,
  } = useSavedViews();

  const [renameTarget, setRenameTarget] = useState<SavedView | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameDescription, setRenameDescription] = useState('');
  const [renameStoreTime, setRenameStoreTime] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);

  const modalTitleId = useGeneratedHtmlId({ prefix: 'entityCentricLabManageSavedViewsTitle' });

  const [renameIsDefault, setRenameIsDefault] = useState(false);

  const openRename = useCallback(
    (view: SavedView) => {
      setDeleteTargetId(null);
      setRenameTarget(view);
      setRenameValue(view.name);
      setRenameDescription(view.description ?? '');
      setRenameStoreTime(Boolean(view.state.storeTime));
      setRenameIsDefault(view.id === defaultViewId);
    },
    [defaultViewId]
  );

  const handleRename = useCallback(() => {
    if (!renameTarget) return;
    const name = renameValue.trim().slice(0, MAX_VIEW_NAME_LENGTH);
    if (!name || isViewNameTaken(name, views, renameTarget.id)) return;
    if (name !== renameTarget.name) {
      renameView(renameTarget.id, name);
    }
    if ((renameTarget.description ?? '') !== renameDescription.trim()) {
      setViewDescription(renameTarget.id, renameDescription);
    }
    if (renameStoreTime !== Boolean(renameTarget.state.storeTime)) {
      const captured = renameStoreTime && !renameTarget.state.storeTime ? getTime?.() : undefined;
      setViewStoreTime(renameTarget.id, renameStoreTime, captured);
    }
    const wasDefault = renameTarget.id === defaultViewId;
    if (renameIsDefault !== wasDefault) {
      setDefaultView(renameIsDefault ? renameTarget.id : null);
    }
    setRenameTarget(null);
  }, [
    renameTarget,
    renameValue,
    renameDescription,
    renameStoreTime,
    renameIsDefault,
    renameView,
    setViewDescription,
    setViewStoreTime,
    setDefaultView,
    defaultViewId,
    getTime,
    views,
  ]);

  const handleDelete = useCallback(() => {
    if (!deleteTargetId) return;
    deleteView(deleteTargetId);
    setDeleteTargetId(null);
  }, [deleteTargetId, deleteView]);

  const handleDragEnd: DragDropContextProps['onDragEnd'] = useCallback(
    ({ source, destination }) => {
      if (!source || !destination || source.index === destination.index) return;
      reorderViews(source.index, destination.index);
    },
    [reorderViews]
  );

  const canReorder = views.length > 1;
  const nameTaken = renameTarget != null && isViewNameTaken(renameValue, views, renameTarget.id);
  const editUnchanged =
    renameTarget != null &&
    renameValue.trim() === renameTarget.name &&
    renameDescription.trim() === (renameTarget.description ?? '') &&
    renameStoreTime === Boolean(renameTarget.state.storeTime) &&
    renameIsDefault === (renameTarget.id === defaultViewId);

  return (
    <EuiFlyout
      onClose={onClose}
      type="overlay"
      ownFocus
      size="m"
      aria-labelledby={modalTitleId}
      data-test-subj="entityCentricLabManageSavedViewsModal"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id={modalTitleId}>
            {renameTarget
              ? i18n.translate(
                  'xpack.streams.entityCentricLab.savedViews.manageModal.renameTitle',
                  {
                    defaultMessage: 'Edit view',
                  }
                )
              : i18n.translate('xpack.streams.entityCentricLab.savedViews.manageModal.title', {
                  defaultMessage: 'Manage saved views',
                })}
          </h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {renameTarget ? (
          <>
            <EuiFormRow
              label={i18n.translate(
                'xpack.streams.entityCentricLab.savedViews.manageModal.nameLabel',
                { defaultMessage: 'View name' }
              )}
              fullWidth
              isInvalid={nameTaken}
              error={
                nameTaken
                  ? i18n.translate('xpack.streams.entityCentricLab.savedViews.nameTaken', {
                      defaultMessage: 'A view with this name already exists.',
                    })
                  : undefined
              }
            >
              <EuiFieldText
                fullWidth
                autoFocus
                maxLength={MAX_VIEW_NAME_LENGTH}
                value={renameValue}
                onChange={(event) => setRenameValue(event.target.value)}
                data-test-subj="entityCentricLabManageSavedViewsRenameInput"
              />
            </EuiFormRow>
            {showExtendedFields ? (
              <>
                <EuiSpacer size="m" />
                <EuiFormRow
                  label={i18n.translate(
                    'xpack.streams.entityCentricLab.savedViews.manageModal.descriptionLabel',
                    { defaultMessage: 'Description' }
                  )}
                  fullWidth
                >
                  <EuiTextArea
                    fullWidth
                    compressed
                    rows={3}
                    maxLength={MAX_VIEW_DESCRIPTION_LENGTH}
                    value={renameDescription}
                    onChange={(event) => setRenameDescription(event.target.value)}
                    data-test-subj="entityCentricLabManageSavedViewsDescriptionInput"
                  />
                </EuiFormRow>
                <EuiSpacer size="m" />
                {showDefault ? (
                  <>
                    <EuiSwitch
                      label={i18n.translate(
                        'xpack.streams.entityCentricLab.savedViews.manageModal.setAsDefault',
                        { defaultMessage: 'Set as default view' }
                      )}
                      checked={renameIsDefault}
                      onChange={(event) => setRenameIsDefault(event.target.checked)}
                      data-test-subj="entityCentricLabManageSavedViewsDefault"
                    />
                    <EuiSpacer size="xs" />
                    <EuiText size="xs" color="subdued">
                      <p>
                        {i18n.translate(
                          'xpack.streams.entityCentricLab.savedViews.manageModal.setAsDefaultHelp',
                          {
                            defaultMessage:
                              'The default view is automatically loaded when opening the inventory.',
                          }
                        )}
                      </p>
                    </EuiText>
                    <EuiSpacer size="m" />
                  </>
                ) : null}
                <EuiSwitch
                  label={i18n.translate(
                    'xpack.streams.entityCentricLab.savedViews.manageModal.storeTime',
                    { defaultMessage: 'Store time with view' }
                  )}
                  checked={renameStoreTime}
                  onChange={(event) => setRenameStoreTime(event.target.checked)}
                  data-test-subj="entityCentricLabManageSavedViewsStoreTime"
                />
                <EuiSpacer size="xs" />
                <EuiText size="xs" color="subdued">
                  <p>
                    {i18n.translate(
                      'xpack.streams.entityCentricLab.savedViews.manageModal.storeTimeHelp',
                      {
                        defaultMessage:
                          'This changes the time filter to the currently selected time each time the view is loaded.',
                      }
                    )}
                  </p>
                </EuiText>
              </>
            ) : null}
          </>
        ) : views.length === 0 ? (
          <EuiEmptyPrompt
            paddingSize="s"
            titleSize="xs"
            iconType="save"
            title={
              <h4>
                {i18n.translate(
                  'xpack.streams.entityCentricLab.savedViews.manageModal.emptyTitle',
                  {
                    defaultMessage: 'No saved views yet',
                  }
                )}
              </h4>
            }
            body={
              <EuiText size="s" color="subdued">
                {i18n.translate('xpack.streams.entityCentricLab.savedViews.manageModal.emptyBody', {
                  defaultMessage:
                    'Apply some filters on the inventory, then use "Save view" to bookmark it here.',
                })}
              </EuiText>
            }
          />
        ) : (
          <>
            {canReorder ? (
              <>
                <EuiText size="xs" color="subdued">
                  <p>
                    {i18n.translate(
                      'xpack.streams.entityCentricLab.savedViews.manageModal.reorderHelp',
                      {
                        defaultMessage:
                          'Drag to reorder, or open the row menu to move a view up or down.',
                      }
                    )}
                  </p>
                </EuiText>
                <EuiSpacer size="s" />
              </>
            ) : null}
            <div css={listCss}>
              <EuiDragDropContext onDragEnd={handleDragEnd}>
                <EuiDroppable
                  droppableId="entityCentricLabManageSavedViews"
                  spacing="none"
                  data-test-subj="entityCentricLabManageSavedViewsDroppable"
                >
                  {views.map((view, index) => (
                    <EuiDraggable
                      key={view.id}
                      index={index}
                      draggableId={`entityCentricLabManageSavedView-${view.id}`}
                      spacing="none"
                      usePortal
                      hasInteractiveChildren
                      customDragHandle
                      isDragDisabled={!canReorder}
                    >
                      {(provided) => (
                        <ManageSavedViewRow
                          view={view}
                          index={index}
                          total={views.length}
                          dragHandleProps={provided.dragHandleProps}
                          dragHandleColor={euiTheme.colors.textSubdued}
                          onEdit={() => openRename(view)}
                          isConfirmingDelete={deleteTargetId === view.id}
                          onDelete={() => setDeleteTargetId(view.id)}
                          onCancelDelete={() => setDeleteTargetId(null)}
                          onConfirmDelete={handleDelete}
                          showDescription={showExtendedFields}
                          onMoveUp={() => reorderViews(index, index - 1)}
                          onMoveDown={() => reorderViews(index, index + 1)}
                        />
                      )}
                    </EuiDraggable>
                  ))}
                </EuiDroppable>
              </EuiDragDropContext>
            </div>
          </>
        )}
      </EuiFlyoutBody>
      {renameTarget ? (
        <EuiFlyoutFooter>
          <EuiFlexGroup justifyContent="spaceBetween" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty onClick={() => setRenameTarget(null)}>
                {i18n.translate('xpack.streams.entityCentricLab.savedViews.manageModal.cancel', {
                  defaultMessage: 'Cancel',
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                fill
                onClick={handleRename}
                isDisabled={!renameValue.trim() || editUnchanged || nameTaken}
                data-test-subj="entityCentricLabManageSavedViewsRenameConfirm"
              >
                {i18n.translate(
                  'xpack.streams.entityCentricLab.savedViews.manageModal.renameConfirm',
                  { defaultMessage: 'Save' }
                )}
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlyoutFooter>
      ) : null}
    </EuiFlyout>
  );
};

const ManageSavedViewRow = ({
  view,
  index,
  total,
  dragHandleProps,
  dragHandleColor,
  onEdit,
  isConfirmingDelete,
  onDelete,
  onCancelDelete,
  onConfirmDelete,
  showDescription,
  onMoveUp,
  onMoveDown,
}: {
  readonly view: SavedView;
  readonly index: number;
  readonly total: number;
  readonly dragHandleProps?: DraggableProvidedDragHandleProps | null;
  readonly dragHandleColor: string;
  readonly onEdit: () => void;
  readonly isConfirmingDelete: boolean;
  readonly onDelete: () => void;
  readonly onCancelDelete: () => void;
  readonly onConfirmDelete: () => void;
  readonly showDescription: boolean;
  readonly onMoveUp: () => void;
  readonly onMoveDown: () => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const canReorder = total > 1;
  const isFirst = index === 0;
  const isLast = index === total - 1;

  return (
    <div
      css={css`
        padding-block: ${euiTheme.size.s};
        ${index > 0 ? `border-top: ${euiTheme.border.thin};` : ''}
      `}
      data-test-subj={`entityCentricLabManageSavedViewRow-${view.id}`}
    >
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
        {canReorder ? (
          <EuiFlexItem grow={false}>
            <span
              {...(dragHandleProps ?? {})}
              aria-label={i18n.translate(
                'xpack.streams.entityCentricLab.savedViews.manageModal.dragHandleAria',
                {
                  defaultMessage: 'Drag to reorder {name}',
                  values: { name: view.name },
                }
              )}
              css={css`
                ${dragHandleCss};
                color: ${dragHandleColor};
              `}
              data-test-subj={`entityCentricLabManageSavedViewDrag-${view.id}`}
            >
              <EuiIcon type="drag" aria-hidden={true} />
            </span>
          </EuiFlexItem>
        ) : null}
        <EuiFlexItem css={rowLabelCss}>
          <EuiText size="s" truncate>
            <span title={view.name}>{view.name}</span>
          </EuiText>
          {showDescription && view.description ? (
            <EuiText size="xs" color="subdued" truncate>
              <span
                title={view.description}
                data-test-subj={`entityCentricLabManageSavedViewDescription-${view.id}`}
              >
                {view.description}
              </span>
            </EuiText>
          ) : null}
        </EuiFlexItem>
        {isConfirmingDelete ? (
          <>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="s"
                onClick={onCancelDelete}
                data-test-subj={`entityCentricLabManageSavedViewDeleteCancel-${view.id}`}
              >
                {i18n.translate(
                  'xpack.streams.entityCentricLab.savedViews.manageModal.deleteCancel',
                  { defaultMessage: 'Cancel' }
                )}
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                color="danger"
                fill
                iconType="trash"
                onClick={onConfirmDelete}
                data-test-subj="entityCentricLabManageSavedViewsDeleteModal"
              >
                {i18n.translate(
                  'xpack.streams.entityCentricLab.savedViews.manageModal.deleteConfirm',
                  { defaultMessage: 'Delete view' }
                )}
              </EuiButton>
            </EuiFlexItem>
          </>
        ) : (
          <>
            <EuiFlexItem grow={false}>
              <EuiToolTip
                content={i18n.translate(
                  'xpack.streams.entityCentricLab.savedViews.manageModal.edit',
                  { defaultMessage: 'Edit' }
                )}
                disableScreenReaderOutput
              >
                <EuiButtonIcon
                  iconType="pencil"
                  color="text"
                  size="xs"
                  aria-label={i18n.translate(
                    'xpack.streams.entityCentricLab.savedViews.manageModal.editAria',
                    { defaultMessage: 'Edit {name}', values: { name: view.name } }
                  )}
                  onClick={onEdit}
                  data-test-subj={`entityCentricLabManageSavedViewEdit-${view.id}`}
                />
              </EuiToolTip>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiToolTip
                content={i18n.translate(
                  'xpack.streams.entityCentricLab.savedViews.manageModal.delete',
                  { defaultMessage: 'Delete' }
                )}
                disableScreenReaderOutput
              >
                <EuiButtonIcon
                  iconType="trash"
                  color="danger"
                  size="xs"
                  aria-label={i18n.translate(
                    'xpack.streams.entityCentricLab.savedViews.manageModal.deleteAria',
                    { defaultMessage: 'Delete {name}', values: { name: view.name } }
                  )}
                  onClick={onDelete}
                  data-test-subj={`entityCentricLabManageSavedViewDelete-${view.id}`}
                />
              </EuiToolTip>
            </EuiFlexItem>
          </>
        )}
        {canReorder && !isConfirmingDelete ? (
          <EuiFlexItem grow={false}>
            <EuiPopover
              isOpen={menuOpen}
              closePopover={() => setMenuOpen(false)}
              anchorPosition="downRight"
              panelPaddingSize="none"
              button={
                <EuiButtonIcon
                  iconType="ellipsis"
                  color="text"
                  size="xs"
                  aria-label={i18n.translate(
                    'xpack.streams.entityCentricLab.savedViews.manageModal.reorderMenuAria',
                    {
                      defaultMessage: 'Reorder actions for {name}',
                      values: { name: view.name },
                    }
                  )}
                  onClick={() => setMenuOpen((open) => !open)}
                  data-test-subj={`entityCentricLabManageSavedViewActions-${view.id}`}
                />
              }
            >
              <EuiListGroup gutterSize="none" flush maxWidth={180}>
                <EuiListGroupItem
                  iconType="sortUp"
                  label={i18n.translate(
                    'xpack.streams.entityCentricLab.savedViews.manageModal.moveUp',
                    { defaultMessage: 'Move up' }
                  )}
                  isDisabled={isFirst}
                  onClick={() => {
                    setMenuOpen(false);
                    onMoveUp();
                  }}
                  size="s"
                  data-test-subj={`entityCentricLabManageSavedViewMoveUp-${view.id}`}
                />
                <EuiListGroupItem
                  iconType="sortDown"
                  label={i18n.translate(
                    'xpack.streams.entityCentricLab.savedViews.manageModal.moveDown',
                    { defaultMessage: 'Move down' }
                  )}
                  isDisabled={isLast}
                  onClick={() => {
                    setMenuOpen(false);
                    onMoveDown();
                  }}
                  size="s"
                  data-test-subj={`entityCentricLabManageSavedViewMoveDown-${view.id}`}
                />
              </EuiListGroup>
            </EuiPopover>
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>
    </div>
  );
};
