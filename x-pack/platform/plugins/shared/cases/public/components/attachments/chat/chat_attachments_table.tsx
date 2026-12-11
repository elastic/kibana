/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import {
  EuiBadge,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiInMemoryTable,
  EuiLink,
  EuiSpacer,
  EuiText,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import type { CommonAttachmentListViewProps } from '../../../client/attachment_framework/types';
import { useKibana } from '../../../common/lib/kibana';
import { FormattedRelativePreferenceDate } from '../../formatted_date';
import { useCasesContext } from '../../cases_context/use_cases_context';
import { RemoveSelectedAttachments } from '../common/remove_selected_attachments';
import { useAttachmentSelection } from '../common/use_attachment_selection';
import { SavedObjectDeleteButton } from '../common/saved_object/saved_object_delete_button';
import { extractChatRow, getChatHref, isInvestigationChat, type ExtractedChatRow } from './helpers';
import * as i18n from './translations';

const PAGE_SIZE_OPTIONS = [10, 25, 50];
const PAGINATION_PROP = {
  pageSizeOptions: PAGE_SIZE_OPTIONS,
  initialPageSize: PAGE_SIZE_OPTIONS[0],
} as const;

const getRowId = ({ id }: ExtractedChatRow): string => id;

export const ChatAttachmentsTable: React.FC<CommonAttachmentListViewProps> = ({
  caseData,
  searchTerm,
  onRemove,
  isRemoving,
}) => {
  const { permissions } = useCasesContext();
  const {
    services: { application },
  } = useKibana();

  const allRows = useMemo<ExtractedChatRow[]>(
    () =>
      caseData.comments.reduce<ExtractedChatRow[]>((rows, attachment) => {
        const row = extractChatRow(attachment, i18n.UNTITLED_CHAT);
        if (row) {
          rows.push(row);
        }
        return rows;
      }, []),
    [caseData.comments]
  );

  const filteredRows = useMemo<ExtractedChatRow[]>(() => {
    if (!searchTerm) {
      return allRows;
    }
    const term = searchTerm.toLowerCase();
    return allRows.filter(
      (row) =>
        row.title.toLowerCase().includes(term) || row.conversationId.toLowerCase().includes(term)
    );
  }, [allRows, searchTerm]);

  const { selection, selectedIds, clearSelection } = useAttachmentSelection({
    items: filteredRows,
    getId: getRowId,
    enabled: onRemove != null,
  });

  const onRemoveSelected = useCallback(
    () => onRemove?.({ savedObjectIds: selectedIds }, { onSuccess: clearSelection }),
    [onRemove, selectedIds, clearSelection]
  );

  const columns = useMemo<Array<EuiBasicTableColumn<ExtractedChatRow>>>(() => {
    const baseColumns: Array<EuiBasicTableColumn<ExtractedChatRow>> = [
      {
        name: i18n.TITLE_COLUMN,
        field: 'title',
        'data-test-subj': 'cases-chat-attachments-table-title',
        render: (title: string, row: ExtractedChatRow) => {
          const href = getChatHref({
            application,
            conversationId: row.conversationId,
            agentId: row.agentId,
            templateId: row.templateId,
          });
          return href ? (
            <EuiLink
              href={href}
              target="_blank"
              data-test-subj={`cases-chat-attachments-table-link-${row.id}`}
            >
              {title}
            </EuiLink>
          ) : (
            title
          );
        },
      },
      {
        name: i18n.TYPE_COLUMN,
        field: 'templateId',
        width: '200px',
        'data-test-subj': 'cases-chat-attachments-table-type',
        render: (_templateId: string | undefined, row: ExtractedChatRow) => {
          const isInvestigation = isInvestigationChat({ templateId: row.templateId });
          return (
            <EuiBadge color={isInvestigation ? 'primary' : 'hollow'}>
              {isInvestigation ? i18n.TYPE_BADGE_INVESTIGATION : i18n.TYPE_BADGE_CHAT}
            </EuiBadge>
          );
        },
      },
      {
        name: i18n.DATE_ADDED_COLUMN,
        field: 'createdAt',
        'data-test-subj': 'cases-chat-attachments-table-date-added',
        render: (createdAt: string) => <FormattedRelativePreferenceDate value={createdAt} />,
      },
      {
        name: i18n.ATTACHED_BY_COLUMN,
        field: 'createdBy',
        'data-test-subj': 'cases-chat-attachments-table-created-by',
      },
    ];

    if (permissions.delete) {
      baseColumns.push({
        name: i18n.ACTIONS_COLUMN,
        width: '80px',
        actions: [
          {
            name: i18n.ACTIONS_COLUMN,
            render: (row: ExtractedChatRow) => (
              <SavedObjectDeleteButton caseId={caseData.id} commentId={row.id} />
            ),
          },
        ],
      });
    }

    return baseColumns;
  }, [application, caseData.id, permissions.delete]);

  const rowProps = useCallback(
    (row: ExtractedChatRow) => ({
      'data-test-subj': `cases-chat-attachments-table-row-${row.id}`,
    }),
    []
  );

  if (filteredRows.length === 0) {
    return (
      <EuiEmptyPrompt
        title={<h3>{i18n.NO_CHATS}</h3>}
        titleSize="xs"
        data-test-subj="cases-chat-attachments-table-empty"
      />
    );
  }

  return (
    <>
      <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiText
            size="xs"
            color="subdued"
            data-test-subj="cases-chat-attachments-table-results-count"
          >
            {i18n.SHOWING_COUNT(filteredRows.length)}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <RemoveSelectedAttachments
            count={selectedIds.length}
            onRemove={onRemoveSelected}
            isRemoving={isRemoving}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <EuiInMemoryTable
        tableCaption={i18n.TABLE_CAPTION}
        items={filteredRows}
        itemId="id"
        columns={columns}
        pagination={PAGINATION_PROP}
        rowProps={rowProps}
        selection={selection}
        data-test-subj="cases-chat-attachments-table"
      />
    </>
  );
};

ChatAttachmentsTable.displayName = 'ChatAttachmentsTable';
