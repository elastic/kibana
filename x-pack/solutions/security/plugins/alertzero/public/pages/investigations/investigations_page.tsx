/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPageTemplate,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import { useHistory, useLocation } from 'react-router-dom';
import { useQueryClient } from '@kbn/react-query';
import { AppHeader, type AppHeaderMenu } from '@kbn/app-header';
import { KbnWarningCallout } from '@kbn/ui-callout';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { CoreStart } from '@kbn/core/public';
import { AGENTIC_INVESTIGATIONS_API_VERSION } from '@kbn/agentic-investigations-plugin/common';
import type {
  InvestigationClosePreviewResponse,
  InvestigationSeverity,
} from '@kbn/agentic-investigations-plugin/common';
import {
  INVESTIGATION_ASSIGNEE_NONE,
  INVESTIGATION_CLOSE_PREVIEW_URL,
} from '@kbn/agentic-investigations-plugin/common/investigations/constants';
import {
  EscalationModalBoundary,
  LazyConnectedCloseInvestigationModal,
  useAssignInvestigation,
  useCanManageInvestigations,
  useCurrentUserProfile,
  useOpenInChat,
  useRetryInvestigation,
  useSetInvestigationStatus,
  useStatusSignal,
  useUserProfiles,
} from '@kbn/agentic-investigations-plugin/public';
import { AgentBuilderPrivilegeCallout } from '../../components/agent_builder_privilege_callout/agent_builder_privilege_callout';
import { useAppHeadingTitle, useHideAppHeading } from '../../components/app_chrome';
import { useAlertZeroFrameCss } from '../../components/layout/alertzero_frame';
import { useAlertZeroDocumentationLink } from '../../hooks/use_alertzero_documentation_link';
import { AddDataModal } from '../../components/add_data';
import { useQueueAssignees } from '../../components/connected_assignees/use_queue_assignees';
import { alertZeroSidebarProps } from '../../components/layout/alertzero_sidebar';
import {
  AlertZeroWatchesNav,
  INVESTIGATIONS_SECTION_ID,
} from '../watches/components/alertzero_watches_nav';
import { ScanFailureCallout } from '../../components/scan_failure_callout/scan_failure_callout';
import { useAlertZeroDocTitle } from '../../hooks/use_alertzero_doc_title';
import { useAlertZeroInvestigationsCapabilities } from '../../hooks/use_alertzero_investigations_capabilities';
import {
  useInvestigationFacets,
  useInvestigationsHistogram,
  useListInvestigations,
  useSetInvestigationSeverity,
} from '../../hooks/use_investigations_queue_api';
import { useQueuePolling } from '../../hooks/use_queue_polling';
import { queryKeys } from '../../query_keys';
import type { AlertZeroStartDependencies } from '../../types';
import {
  SELECTED_CONVERSATION_ID_PARAM,
  useConversationsUrlParams,
} from '../conversations/conversations_url_params';
import { useCopyInvestigationLink } from '../conversations/use_copy_investigation_link';
import { useInvestigationDetails } from '../conversations/use_investigation_details';
import { useInvestigationFlyoutBrowserHistory } from '../conversations/use_investigation_flyout_browser_history';
import {
  getBulkResultKind,
  getRetainedSelection,
  runBulkAction,
  type BulkOutcome,
} from './bulk_actions';
import { BulkActionsBar } from './bulk_actions_bar';
import { CountHeatmap } from './count_heatmap';
import type { AssigneeProfile } from './filter_options';
import { InvestigationsTable } from './investigations_table';
import { ASSIGNEE_ME, isAssigneeUnresolvable, pickFilters, toggleValue } from './queue_state';
import { QueueToolbar } from './queue_toolbar';
import {
  toCloseModalInvestigation,
  toInvestigationRow,
  type InvestigationRow,
} from './to_investigation_row';
import { BULK, FILTERS, GATES, PAGE, PAGE_TITLE, TABLE, TOASTS } from './translations';
import { useCloseUndoToast } from './use_close_undo_toast';
import { useQueueUrlState } from './use_queue_url_state';
import { ViewsPanel } from './views_panel';

const POLLED_QUERY_KEYS = [queryKeys.investigationsQueue.all];

const wrapScanFailureCallout = (callout: JSX.Element) => (
  <EuiFlexItem grow={false}>{callout}</EuiFlexItem>
);

interface UserProfileLike {
  uid: string;
  user: { username: string; full_name?: string };
}

const toAssigneeProfile = ({ uid, user }: UserProfileLike): AssigneeProfile => ({
  uid,
  name: user.full_name || user.username,
});

/**
 * The AlertZero homepage: a work queue with one row per investigation, whether or not it has a
 * proposed action. Needs the Agentic Investigations plugin, which AlertZero only optionally
 * depends on, and its Read privilege.
 */
export const InvestigationsPage: React.FC = () => {
  const {
    services: { agenticInvestigations },
  } = useKibana<CoreStart & AlertZeroStartDependencies>();
  const { readInvestigations } = useAlertZeroInvestigationsCapabilities();
  useAlertZeroDocTitle();
  useAppHeadingTitle(PAGE_TITLE);

  if (!agenticInvestigations) {
    return (
      <EuiEmptyPrompt
        data-test-subj="alertzeroInvestigationsUnavailable"
        iconType="warning"
        title={<h2>{GATES.unavailableTitle}</h2>}
        body={<p>{GATES.unavailableBody}</p>}
      />
    );
  }

  if (!readInvestigations) {
    return (
      <EuiEmptyPrompt
        data-test-subj="alertzeroInvestigationsPrivilegesGate"
        iconType="lock"
        title={<h2>{GATES.privilegesTitle}</h2>}
        body={<p>{GATES.privilegesBody}</p>}
      />
    );
  }

  return <InvestigationsQueue />;
};

const InvestigationsQueue: React.FC = () => {
  const {
    services: { notifications, http },
  } = useKibana<CoreStart>();
  const queryClient = useQueryClient();
  const { canAccessAgentBuilder } = useAlertZeroInvestigationsCapabilities();
  const canManage = useCanManageInvestigations();
  const { state, setFilters, setSort, setPaging, openState, getStateHref } = useQueueUrlState();
  const filters = useMemo(() => pickFilters(state), [state]);

  // ---------------------------------------------------------------------------
  // Data
  // ---------------------------------------------------------------------------

  const currentUserQuery = useCurrentUserProfile();
  const currentUser = useMemo(
    () => (currentUserQuery.data ? toAssigneeProfile(currentUserQuery.data) : undefined),
    [currentUserQuery.data]
  );
  // `me` cannot be sent until the profile says who that is. Queues that do not use it never wait.
  const isWaitingForMe = state.assignee.includes(ASSIGNEE_ME) && currentUserQuery.isLoading;
  const queryOptions = { currentUserUid: currentUser?.uid, enabled: !isWaitingForMe };
  const list = useListInvestigations(state, queryOptions);
  const { data: facets } = useInvestigationFacets(filters, queryOptions);
  // The chart asks for as many buckets as it has room for, so its cells stay square.
  const [heatmapColumns, setHeatmapColumns] = useState<number>();
  const histogram = useInvestigationsHistogram(filters, {
    ...queryOptions,
    buckets: heatmapColumns,
  });
  useQueuePolling(POLLED_QUERY_KEYS);

  const refreshQueue = useCallback(
    () => queryClient.invalidateQueries({ queryKey: queryKeys.investigationsQueue.all }),
    [queryClient]
  );
  // The details flyout changes status in its own query client and signals it here.
  useStatusSignal(() => void refreshQueue());

  const rows = useMemo(() => (list.data?.results ?? []).map(toInvestigationRow), [list.data]);
  const total = list.data?.pagination.total ?? 0;

  const facetAssigneeUids = useMemo(
    () => Object.keys(facets?.assignee ?? {}).filter((uid) => uid !== INVESTIGATION_ASSIGNEE_NONE),
    [facets]
  );
  const { data: facetProfiles } = useUserProfiles({ uids: facetAssigneeUids });
  const assigneeProfiles = useMemo(
    () => (facetProfiles ?? []).map(toAssigneeProfile),
    [facetProfiles]
  );

  // ---------------------------------------------------------------------------
  // Details flyout, driven by the URL
  // ---------------------------------------------------------------------------

  const { selectedConversationId, selectConversation, clearSelectedConversation } =
    useConversationsUrlParams();
  const copyLinkFromQueue = useCopyInvestigationLink('queue');
  const copyLinkFromFlyout = useCopyInvestigationLink('flyout');
  useInvestigationDetails({
    conversationId: canAccessAgentBuilder ? selectedConversationId : undefined,
    onClose: clearSelectedConversation,
    onCopyLink: copyLinkFromFlyout,
  });
  useInvestigationFlyoutBrowserHistory(canAccessAgentBuilder ? selectedConversationId : undefined);
  useEffect(() => {
    if (selectedConversationId && !canAccessAgentBuilder) {
      notifications.toasts.addWarning(TOASTS.agentBuilderRequired);
      clearSelectedConversation();
    }
  }, [selectedConversationId, canAccessAgentBuilder, notifications, clearSelectedConversation]);

  const history = useHistory();
  const { pathname, search } = useLocation();
  const getDetailsHref = useCallback(
    (row: InvestigationRow) => {
      const params = new URLSearchParams(search);
      params.set(SELECTED_CONVERSATION_ID_PARAM, row.id);
      return history.createHref({ pathname, search: `?${params.toString()}` });
    },
    [history, pathname, search]
  );
  const onOpenDetails = useCallback(
    (row: InvestigationRow) => selectConversation(row.id),
    [selectConversation]
  );
  const onCopyLink = useCallback(
    (row: InvestigationRow) => {
      if (copyLinkFromQueue(row.id)) {
        notifications.toasts.addSuccess(TOASTS.linkCopied);
      }
    },
    [copyLinkFromQueue, notifications]
  );
  // Placeholder until cases can hold an investigation attachment.
  const onAddToCase = useCallback(
    () => notifications.toasts.addInfo(TOASTS.addToCaseUnavailable),
    [notifications]
  );
  const { getChatHref } = useOpenInChat();
  const getRowChatHref = useCallback(
    (row: InvestigationRow) => getChatHref(row.id, row.agentId),
    [getChatHref]
  );

  // ---------------------------------------------------------------------------
  // Row writes
  // ---------------------------------------------------------------------------

  const [pendingRowIds, setPendingRowIds] = useState<ReadonlySet<string>>(new Set());
  const markPending = useCallback((id: string, isPending: boolean) => {
    setPendingRowIds((previous) => {
      const next = new Set(previous);
      if (isPending) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }, []);

  const { mutateAsync: setStatus } = useSetInvestigationStatus();
  const { mutateAsync: setSeverity } = useSetInvestigationSeverity();
  const { mutateAsync: retryInvestigation } = useRetryInvestigation();
  const onRetry = useCallback(
    async (row: InvestigationRow) => {
      markPending(row.id, true);
      try {
        await retryInvestigation({ investigationId: row.id });
        notifications.toasts.addSuccess(TOASTS.retrySuccess);
        await refreshQueue();
      } catch {
        notifications.toasts.addDanger(TOASTS.retryError);
      } finally {
        markPending(row.id, false);
      }
    },
    [markPending, notifications, refreshQueue, retryInvestigation]
  );

  const [closingRow, setClosingRow] = useState<InvestigationRow | null>(null);

  // Closing may dismiss pending proposals, so the shared modal previews and confirms it.
  const onCloseRow = useCallback((row: InvestigationRow) => setClosingRow(row), []);

  const onCloseModalDone = useCallback(() => {
    setClosingRow(null);
    void refreshQueue();
  }, [refreshQueue]);

  const showClosedToast = useCloseUndoToast({ onUndone: refreshQueue });
  const onRowClosed = useCallback(() => {
    if (closingRow) {
      showClosedToast([closingRow]);
    }
  }, [closingRow, showClosedToast]);

  // ---------------------------------------------------------------------------
  // Filtering by what a row shows
  // ---------------------------------------------------------------------------

  // A click on a value the queue is already filtered to takes that filter away.
  const onToggleSeverity = useCallback(
    (severity: InvestigationSeverity) =>
      setFilters({ severity: toggleValue(filters.severity, severity) }),
    [filters.severity, setFilters]
  );
  const onToggleEntity = useCallback(
    (entity: string) => setFilters({ entity: toggleValue(filters.entity, entity) }),
    [filters.entity, setFilters]
  );
  const assigneeClick = useMemo(() => {
    // `me` names the viewing user, so their own avatar is selected by either.
    const namesOf = (uid: string): string[] =>
      uid === currentUser?.uid ? [uid, ASSIGNEE_ME] : [uid];
    const isSelected = (uid: string): boolean =>
      namesOf(uid).some((name) => filters.assignee.includes(name));

    return {
      onAssigneeClick: ({ uid }: { uid: string }) =>
        setFilters({
          assignee: isSelected(uid)
            ? filters.assignee.filter((selected) => !namesOf(uid).includes(selected))
            : [uid],
        }),
      getAssigneeClickLabel: (name: string, { uid }: { uid: string }) =>
        isSelected(uid) ? TABLE.removeFilter(name) : TABLE.filterByAssignee(name),
    };
  }, [currentUser?.uid, filters.assignee, setFilters]);
  const onSelectHeatmapRange = useCallback(
    (createdFrom: string, createdTo: string) => setFilters({ createdFrom, createdTo }),
    [setFilters]
  );

  const assignInvestigation = useAssignInvestigation();
  const renderAssignees = useQueueAssignees<InvestigationRow>({
    items: rows,
    getRowKey: (row) => row.id,
    getTargetId: (row) => row.id,
    getAssigneeUids: (row) => row.assignees,
    assign: (investigationId, assignees) =>
      assignInvestigation.mutateAsync({ investigationId, assignees }),
    queryKey: queryKeys.investigationsQueue.all,
    canManage,
    labels: { assignSuccess: TOASTS.assignSuccess, assignError: TOASTS.assignError },
    buttonIconSize: 's',
    assigneeClick,
  });

  // ---------------------------------------------------------------------------
  // Bulk actions
  // ---------------------------------------------------------------------------

  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);
  const [isBulkRunning, setIsBulkRunning] = useState(false);
  // A selection belongs to the rows it was made on: another search, filter, sort or page drops it.
  const queueKey = JSON.stringify(state);
  useEffect(() => setSelectedIds([]), [queueKey]);
  // Only rows still listed are selected, so a poll that drops a row drops it from the selection.
  const selectedRows = useMemo(
    () => rows.filter(({ id }) => selectedIds.includes(id)),
    [rows, selectedIds]
  );
  const onSelectionChange = useCallback(
    (next: InvestigationRow[]) => setSelectedIds(next.map(({ id }) => id)),
    [setSelectedIds]
  );
  const clearSelection = useCallback(() => setSelectedIds([]), []);

  const runBulk = useCallback(
    async (
      action: (row: InvestigationRow) => Promise<BulkOutcome>,
      {
        getSkippedText,
        reportSuccess,
      }: {
        getSkippedText?: (skipped: number) => string;
        /** Reports what succeeded its own way. Returns false when it had nothing to report. */
        reportSuccess?: () => boolean;
      } = {}
    ) => {
      const targets = selectedRows;
      setIsBulkRunning(true);
      setPendingRowIds(new Set(targets.map(({ id }) => id)));
      try {
        const result = await runBulkAction(targets, action);
        const retained = getRetainedSelection(result);
        const text = [
          ...(result.skipped.length > 0 && getSkippedText
            ? [getSkippedText(result.skipped.length)]
            : []),
          ...(retained.length > 0 ? [BULK.keptSelected] : []),
        ].join(' ');
        const toast = {
          title: BULK.result(result.succeeded.length, result.failed.length),
          text: text || undefined,
        };
        const kind = getBulkResultKind(result);
        const isSuccessReported = reportSuccess?.() ?? false;
        if (kind === 'success') {
          if (!isSuccessReported) {
            notifications.toasts.addSuccess(toast);
          }
        } else if (kind === 'warning') {
          notifications.toasts.addWarning(toast);
        } else {
          notifications.toasts.addDanger(toast);
        }
        setSelectedIds(retained);
        await refreshQueue();
      } finally {
        setPendingRowIds(new Set());
        setIsBulkRunning(false);
      }
    },
    [notifications, refreshQueue, selectedRows]
  );

  const onBulkAssign = useCallback(
    (assignees: string[]) =>
      void runBulk(async (row) => {
        await assignInvestigation.mutateAsync({ investigationId: row.id, assignees });
        return 'succeeded';
      }),
    [assignInvestigation, runBulk]
  );

  const onBulkSeverity = useCallback(
    (severity: InvestigationSeverity) =>
      void runBulk(async (row) => {
        if (row.severity !== severity) {
          await setSeverity({ investigationId: row.id, severity });
        }
        return 'succeeded';
      }),
    [runBulk, setSeverity]
  );

  /**
   * Closes a row the way the close modal does when it has nothing to ask: with the pending
   * proposals the preview listed, so one that arrived since fails the close instead of being
   * declined unseen. A close that needs a decline reason is skipped, for the user to make in the
   * row's own modal.
   */
  const closeRowWithoutReason = useCallback(
    async (row: InvestigationRow): Promise<BulkOutcome> => {
      const preview = await http.get<InvestigationClosePreviewResponse>(
        INVESTIGATION_CLOSE_PREVIEW_URL.replace('{id}', encodeURIComponent(row.id)),
        { version: AGENTIC_INVESTIGATIONS_API_VERSION }
      );
      if (preview.requires_discard_reason) {
        return 'skipped';
      }
      await setStatus({
        investigationId: row.id,
        body: {
          status: 'closed',
          expected_proposal_ids: preview.pending_proposals.map(({ id }) => id),
        },
      });
      return 'succeeded';
    },
    [http, setStatus]
  );

  const onBulkStatus = useCallback(
    (status: 'open' | 'closed') => {
      // The rows this action closed, which is what its toast counts and its Undo reopens.
      const closedRows: InvestigationRow[] = [];
      void runBulk(
        async (row) => {
          if (row.status === status) {
            return 'succeeded';
          }
          if (status === 'closed') {
            const outcome = await closeRowWithoutReason(row);
            if (outcome === 'succeeded') {
              closedRows.push(row);
            }
            return outcome;
          }
          await setStatus({ investigationId: row.id, body: { status: 'open' } });
          return 'succeeded';
        },
        {
          getSkippedText: BULK.skippedClose,
          reportSuccess: () => {
            showClosedToast(closedRows);
            return closedRows.length > 0;
          },
        }
      );
    },
    [closeRowWithoutReason, runBulk, setStatus, showClosedToast]
  );

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const [isAddDataOpen, setIsAddDataOpen] = useState(false);
  const headingMenu = useMemo(
    (): AppHeaderMenu => ({
      primaryActionItem: {
        id: 'addData',
        label: PAGE.addData,
        iconType: 'plus',
        run: () => setIsAddDataOpen(true),
        testId: 'alertzeroInvestigationsAddData',
      },
    }),
    []
  );
  // The page has its own header, over the main card only, so the nav card keeps its own top.
  useHideAppHeading();
  const docLink = useAlertZeroDocumentationLink('overview');
  const frame = useAlertZeroFrameCss({
    joinsFlyout: canAccessAgentBuilder && Boolean(selectedConversationId),
  });

  const [isSaveViewRequested, setIsSaveViewRequested] = useState(false);
  const requestSaveView = useCallback(() => setIsSaveViewRequested(true), []);
  const handleSaveViewRequest = useCallback(() => setIsSaveViewRequested(false), []);

  const firstShown = total === 0 ? 0 : (state.page - 1) * state.perPage + 1;
  const lastShown = Math.min(total, firstShown + rows.length - 1);
  const hasLoadError = list.isError && list.data === undefined;
  const isMeUnresolvable =
    !currentUserQuery.isLoading && isAssigneeUnresolvable(state.assignee, currentUser?.uid);

  return (
    <EuiPageTemplate
      offset={0}
      restrictWidth={false}
      contentBorder={false}
      // Without grow the template takes this height as is, not max(it, 100vh).
      grow={false}
      minHeight={frame.minHeight}
      css={frame.outer}
      mainProps={{ css: frame.main }}
      data-test-subj="alertzeroInvestigationsLayout"
    >
      <EuiPageTemplate.Sidebar {...alertZeroSidebarProps}>
        <AlertZeroWatchesNav active={INVESTIGATIONS_SECTION_ID}>
          <ViewsPanel
            state={state}
            onOpenState={openState}
            getStateHref={getStateHref}
            isSaveRequested={isSaveViewRequested}
            onSaveRequestHandled={handleSaveViewRequest}
            hasCurrentUserProfile={currentUser !== undefined}
          />
        </AlertZeroWatchesNav>
      </EuiPageTemplate.Sidebar>
      <AppHeader title={PAGE_TITLE} spacing="compact" docLink={docLink} menu={headingMenu} />
      <EuiPageTemplate.Section paddingSize="none" grow contentProps={{ css: frame.content }}>
        {isAddDataOpen && <AddDataModal onClose={() => setIsAddDataOpen(false)} />}
        {closingRow && (
          <EscalationModalBoundary>
            <LazyConnectedCloseInvestigationModal
              investigation={toCloseModalInvestigation(closingRow)}
              onClose={onCloseModalDone}
              onClosed={onRowClosed}
            />
          </EscalationModalBoundary>
        )}

        <EuiFlexGroup gutterSize="l" alignItems="flexStart" responsive={false}>
          {/* `minWidth: 0` lets the table shrink inside the flex row instead of pushing past it. */}
          <EuiFlexItem css={{ minWidth: 0 }}>
            <EuiFlexGroup direction="column" gutterSize="m">
              {!canAccessAgentBuilder && (
                <EuiFlexItem grow={false}>
                  <AgentBuilderPrivilegeCallout />
                </EuiFlexItem>
              )}
              <ScanFailureCallout surface="queue" wrapper={wrapScanFailureCallout} />
              <EuiFlexItem grow={false}>
                <QueueToolbar
                  filters={filters}
                  facets={facets}
                  assigneeProfiles={assigneeProfiles}
                  currentUser={currentUser}
                  onChange={setFilters}
                  onSaveView={requestSaveView}
                />
              </EuiFlexItem>
              {isMeUnresolvable && (
                <EuiFlexItem grow={false}>
                  <KbnWarningCallout
                    announceOnMount
                    size="s"
                    title={FILTERS.noProfileForMe}
                    data-test-subj="alertzeroInvestigationsNoProfile"
                  />
                </EuiFlexItem>
              )}
              <EuiFlexItem grow={false}>
                <CountHeatmap
                  histogram={histogram.data}
                  isLoading={histogram.isLoading}
                  isError={histogram.isError}
                  onSelectRange={onSelectHeatmapRange}
                  onColumnsChange={setHeatmapColumns}
                />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiFlexGroup
                  gutterSize="s"
                  alignItems="center"
                  responsive={false}
                  css={{ minBlockSize: 24 }}
                >
                  <EuiFlexItem grow={false}>
                    <EuiText
                      size="xs"
                      color="subdued"
                      aria-live="polite"
                      aria-atomic="true"
                      data-test-subj="alertzeroInvestigationsShowing"
                    >
                      {total === 0
                        ? TABLE.showingNone
                        : TABLE.showing(firstShown, lastShown, total)}
                    </EuiText>
                  </EuiFlexItem>
                  {selectedRows.length > 0 && (
                    <EuiFlexItem grow={false}>
                      <BulkActionsBar
                        selectedCount={selectedRows.length}
                        isRunning={isBulkRunning}
                        onAssign={onBulkAssign}
                        onSetStatus={onBulkStatus}
                        onSetSeverity={onBulkSeverity}
                        onClear={clearSelection}
                      />
                    </EuiFlexItem>
                  )}
                </EuiFlexGroup>
                <EuiSpacer size="s" />
                <InvestigationsTable
                  rows={rows}
                  total={total}
                  state={state}
                  isLoading={list.isFetching || isWaitingForMe}
                  errorMessage={hasLoadError ? TABLE.loadError : undefined}
                  canManage={canManage}
                  canOpenDetails={canAccessAgentBuilder}
                  openRowId={canAccessAgentBuilder ? selectedConversationId : undefined}
                  pendingRowIds={pendingRowIds}
                  onSortChange={setSort}
                  onPagingChange={setPaging}
                  onOpenDetails={onOpenDetails}
                  getDetailsHref={getDetailsHref}
                  onClose={onCloseRow}
                  onCopyLink={onCopyLink}
                  onAddToCase={onAddToCase}
                  onRetry={onRetry}
                  getChatHref={getRowChatHref}
                  renderAssignees={renderAssignees}
                  selectedSeverities={filters.severity}
                  onToggleSeverity={onToggleSeverity}
                  selectedEntities={filters.entity}
                  onToggleEntity={onToggleEntity}
                  selectedRows={selectedRows}
                  onSelectionChange={onSelectionChange}
                />
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiPageTemplate.Section>
    </EuiPageTemplate>
  );
};
