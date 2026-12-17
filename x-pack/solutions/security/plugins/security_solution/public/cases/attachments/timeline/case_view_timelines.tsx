/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSelector } from 'react-redux-v7';
import type { EuiBasicTable } from '@elastic/eui';
import { EuiEmptyPrompt, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import { css } from '@emotion/react';
import { FormattedMessage } from '@kbn/i18n-react';

import { SECURITY_TIMELINE_ATTACHMENT_TYPE } from '@kbn/cases-plugin/common';
import type { CommonAttachmentListViewProps } from '@kbn/cases-plugin/public/client/attachment_framework/types';

import { TimelineTypeEnum, type SortFieldTimeline } from '../../../../common/api/timeline';
import type {
  ActionTimelineToShow,
  OnOpenTimeline,
  OnTableChange,
  OpenTimelineResult,
} from '../../../timelines/components/open_timeline/types';
import { TimelinesTable } from '../../../timelines/components/open_timeline/timelines_table';
import { useQueryTimelineById } from '../../../timelines/components/open_timeline/helpers';
import { useEditTimelineBatchActions } from '../../../timelines/components/open_timeline/edit_timeline_batch_actions';
import {
  BATCH_ACTIONS,
  REFRESH,
  SELECTED_TIMELINES,
  SHOWING,
} from '../../../timelines/components/open_timeline/translations';
import {
  UtilityBar,
  UtilityBarAction,
  UtilityBarGroup,
  UtilityBarSection,
  UtilityBarText,
} from '../../../common/components/utility_bar';
import { useUserPrivileges } from '../../../common/components/user_privileges';
import { ReqStatus, selectDeleteNotesStatus } from '../../../notes/store/notes.slice';
import { useGetTimelinesByIds } from './use_get_timelines_by_ids';
import { useRefetchOnTimelineClose } from '../../../common/hooks/timeline/use_refetch_on_timeline_close';
import {
  NO_TIMELINE_PRIVILEGES,
  NO_TIMELINES_ATTACHED,
  TIMELINE_DISPLAY_NAME,
} from './translations';

const DEFAULT_PAGE_SIZE = 10;
const DEFAULT_SORT_FIELD: SortFieldTimeline = 'updated';
const DEFAULT_SORT_ORDER: 'asc' | 'desc' = 'desc';
const ACTIONS: ActionTimelineToShow[] = ['selectable'];
const ACTIONS_WITH_REMOVE: ActionTimelineToShow[] = ['selectable', 'removeFromCase'];

const extractTimelineIds = (caseData: CommonAttachmentListViewProps['caseData']): string[] => {
  const ids: string[] = [];
  for (const comment of caseData.comments) {
    // `attachmentId` may be a string or array of strings on unified reference attachments,
    // but for timeline attachments we narrow to a single string in the schema.
    // Duplicates (same timeline attached twice) are tolerated here and deduped server-side.
    if (comment.type === SECURITY_TIMELINE_ATTACHMENT_TYPE && 'attachmentId' in comment) {
      const id = (comment as { attachmentId?: string | string[] }).attachmentId;
      if (typeof id === 'string' && id.length > 0) {
        ids.push(id);
      }
    }
  }
  return ids;
};

interface CaseViewTimelinesTableProps extends Pick<CommonAttachmentListViewProps, 'onRemove'> {
  timelineIds: string[];
}

const CaseViewTimelinesTable: React.FC<CaseViewTimelinesTableProps> = ({
  timelineIds,
  onRemove,
}) => {
  const [pageIndex, setPageIndex] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [sortField, setSortField] = useState<SortFieldTimeline>(DEFAULT_SORT_FIELD);
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>(DEFAULT_SORT_ORDER);
  const [itemIdToExpandedNotesRowMap, setItemIdToExpandedNotesRowMap] = useState<
    Record<string, JSX.Element>
  >({});
  const [selectedItems, setSelectedItems] = useState<OpenTimelineResult[]>([]);

  const sort = useMemo(() => ({ sortField, sortOrder: sortDirection }), [sortField, sortDirection]);
  const pageInfo = useMemo(() => ({ pageSize, pageIndex }), [pageSize, pageIndex]);

  const { timelines, totalCount, loading, refetch } = useGetTimelinesByIds({
    ids: timelineIds,
    pageInfo,
    sort,
  });

  const tableRef = useRef<EuiBasicTable<OpenTimelineResult> | null>(null);

  useRefetchOnTimelineClose(refetch);

  // Expanded notes rows hold a copy of the notes taken on expand, so drop them and refetch
  // once a note delete succeeds.
  const deleteNotesStatus = useSelector(selectDeleteNotesStatus);
  const previousDeleteNotesStatus = useRef(deleteNotesStatus);
  useEffect(() => {
    if (
      deleteNotesStatus === ReqStatus.Succeeded &&
      previousDeleteNotesStatus.current !== ReqStatus.Succeeded
    ) {
      setItemIdToExpandedNotesRowMap({});
      refetch();
    }
    previousDeleteNotesStatus.current = deleteNotesStatus;
  }, [deleteNotesStatus, refetch]);

  const queryTimelineById = useQueryTimelineById();
  const onOpenTimeline = useCallback<OnOpenTimeline>(
    ({ duplicate, timelineId, timelineType }) =>
      queryTimelineById({ duplicate, timelineId, timelineType }),
    [queryTimelineById]
  );

  const onSelectionChange = useCallback((items: OpenTimelineResult[]) => {
    setSelectedItems(items);
  }, []);

  const onRemoveSelectedFromCase = useMemo(() => {
    if (!onRemove) {
      return undefined;
    }
    return () =>
      onRemove(
        {
          attachmentIds: selectedItems.flatMap(({ savedObjectId }) =>
            savedObjectId ? [savedObjectId] : []
          ),
        },
        { onSuccess: () => tableRef.current?.changeSelection([]) }
      );
  }, [onRemove, selectedItems]);

  const onRemoveFromCase = useMemo(
    () => onRemove && ((timelineId: string) => onRemove({ attachmentIds: [timelineId] })),
    [onRemove]
  );

  const { getBatchItemsPopoverContent } = useEditTimelineBatchActions({
    onRemoveSelectedFromCase,
    selectedItems,
    showExportAction: false,
    tableRef,
    timelineType: TimelineTypeEnum.default,
  });

  const onTableChange = useCallback<OnTableChange>(({ page, sort: nextSort }) => {
    if (page) {
      setPageIndex(page.index + 1); // EUI table is 0-indexed; API expects 1-indexed.
      setPageSize(page.size);
    }
    if (nextSort) {
      // `TimelinesTable` only exposes `SortFieldTimeline` columns as sortable;
      // narrowing the broader `string` field reported by EUI back to the schema enum.
      setSortField(nextSort.field as SortFieldTimeline);
      setSortDirection(nextSort.direction);
    }
  }, []);

  return (
    <EuiFlexGroup direction="column" gutterSize="s" data-test-subj="case-view-timelines">
      <EuiFlexItem
        grow={false}
        css={css`
          padding-top: 16px;
          padding-bottom: 8px;
        `}
      >
        <UtilityBar>
          <UtilityBarSection>
            <UtilityBarGroup>
              <UtilityBarText data-test-subj="case-view-timelines-showing-count">
                <>
                  {SHOWING}{' '}
                  <FormattedMessage
                    id="xpack.securitySolution.cases.timelineAttachment.nTimelines"
                    defaultMessage="{totalCount} {totalCount, plural, =1 {timeline} other {timelines}}"
                    values={{ totalCount }}
                  />
                </>
              </UtilityBarText>
            </UtilityBarGroup>
            <UtilityBarGroup>
              <UtilityBarText data-test-subj="case-view-timelines-selected-count">
                {SELECTED_TIMELINES(selectedItems.length)}
              </UtilityBarText>
              <UtilityBarAction
                dataTestSubj="case-view-timelines-batch-actions-button"
                iconSide="right"
                iconType="chevronSingleDown"
                popoverContent={getBatchItemsPopoverContent}
                popoverPanelPaddingSize="none"
              >
                {BATCH_ACTIONS}
              </UtilityBarAction>
              <UtilityBarAction
                dataTestSubj="case-view-timelines-refresh-button"
                iconSide="right"
                iconType="refresh"
                onClick={refetch}
              >
                {REFRESH}
              </UtilityBarAction>
            </UtilityBarGroup>
          </UtilityBarSection>
        </UtilityBar>
      </EuiFlexItem>
      <EuiFlexItem>
        <TimelinesTable
          actionTimelineToShow={onRemoveFromCase ? ACTIONS_WITH_REMOVE : ACTIONS}
          defaultPageSize={DEFAULT_PAGE_SIZE}
          loading={loading}
          itemIdToExpandedNotesRowMap={itemIdToExpandedNotesRowMap}
          onOpenTimeline={onOpenTimeline}
          onRemoveFromCase={onRemoveFromCase}
          onSelectionChange={onSelectionChange}
          onTableChange={onTableChange}
          onToggleShowNotes={setItemIdToExpandedNotesRowMap}
          pageIndex={pageIndex - 1}
          pageSize={pageSize}
          searchResults={timelines}
          showExtendedColumns
          sortDirection={sortDirection}
          sortField={sortField}
          tableRef={tableRef}
          timelineType={TimelineTypeEnum.default}
          totalSearchResultsCount={totalCount}
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

CaseViewTimelinesTable.displayName = 'CaseViewTimelinesTable';

export const CaseViewTimelines: React.FC<CommonAttachmentListViewProps> = ({
  caseData,
  onRemove,
}) => {
  const {
    timelinePrivileges: { read: canReadTimelines },
  } = useUserPrivileges();
  const timelineIds = useMemo(() => extractTimelineIds(caseData), [caseData]);

  if (!canReadTimelines) {
    return (
      <EuiEmptyPrompt
        data-test-subj="case-view-timelines-no-privileges"
        iconType="lock"
        title={<h3>{TIMELINE_DISPLAY_NAME}</h3>}
        body={<p>{NO_TIMELINE_PRIVILEGES}</p>}
      />
    );
  }

  if (timelineIds.length === 0) {
    return (
      <EuiEmptyPrompt
        data-test-subj="case-view-timelines-empty"
        iconType="timeline"
        title={<h3>{TIMELINE_DISPLAY_NAME}</h3>}
        body={<p>{NO_TIMELINES_ATTACHED}</p>}
      />
    );
  }

  return <CaseViewTimelinesTable timelineIds={timelineIds} onRemove={onRemove} />;
};

CaseViewTimelines.displayName = 'CaseViewTimelines';
