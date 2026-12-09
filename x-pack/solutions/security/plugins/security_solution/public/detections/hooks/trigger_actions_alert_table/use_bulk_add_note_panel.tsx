/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { EuiButton, EuiFlexGroup, EuiFlexItem, EuiPanel, EuiSpacer } from '@elastic/eui';
import type { MappingRuntimeFields } from '@elastic/elasticsearch/lib/api/types';
import type {
  AlertsTableProps,
  BulkActionsConfig,
  ContentPanelConfig,
  RenderContentPanelProps,
} from '@kbn/response-ops-alerts-table/types';
import type { BulkCreateAlertNotesRequestBody } from '../../../../common/api/timeline';
import { BULK_CREATE_ALERT_NOTES_LIMIT } from '../../../../common/constants';
import { MAX_NOTE_TEXT_LENGTH } from '../../../../common/workflows/step_types/common/constants';
import { MarkdownEditor } from '../../../common/components/markdown_editor';
import { useAppToasts } from '../../../common/hooks/use_app_toasts';
import { useKibana } from '../../../common/lib/kibana';
import { NotesEventTypes } from '../../../common/lib/telemetry';
import { useUserPrivileges } from '../../../common/components/user_privileges';
import { bulkCreateAlertNotes } from '../../../notes/api/api';
import { toBulkCloseRuntimeMappings } from '../../../common/components/toolbar/bulk_actions/runtime_mappings_for_bulk_close';
import * as i18n from './translations';

export const BULK_ADD_NOTE_ACTION_ID = 'bulk-add-alert-note';
export const BULK_ADD_NOTE_PANEL_ID = 'bulk-add-alert-note-panel';
const BULK_ADD_NOTE_PANEL_WIDTH = 400;
const MAX_FAILED_IDS_SHOWN = 10;

interface BulkAddNotePanelProps extends RenderContentPanelProps {
  onSubmit: (note: string, alertIds: string[], isAllSelected: boolean) => Promise<void>;
}

const BulkAddNotePanel = ({
  alertItems,
  isAllSelected = false,
  setIsBulkActionsLoading,
  clearSelection,
  refresh,
  closePopoverMenu,
  onSubmit,
}: BulkAddNotePanelProps) => {
  const [note, setNote] = useState('');
  const [isMarkdownInvalid, setIsMarkdownInvalid] = useState(false);

  const isSubmitDisabled =
    note.trim().length === 0 || note.length > MAX_NOTE_TEXT_LENGTH || isMarkdownInvalid;

  const handleSubmit = useCallback(async () => {
    closePopoverMenu();
    setIsBulkActionsLoading(true);
    try {
      await onSubmit(
        note,
        alertItems.map(({ _id }) => _id),
        isAllSelected
      );
    } finally {
      setIsBulkActionsLoading(false);
      clearSelection?.();
      refresh?.();
    }
  }, [
    alertItems,
    clearSelection,
    closePopoverMenu,
    isAllSelected,
    note,
    onSubmit,
    refresh,
    setIsBulkActionsLoading,
  ]);

  return (
    <EuiPanel paddingSize="s" hasShadow={false} data-test-subj="bulk-add-note-panel-content">
      <MarkdownEditor
        dataTestSubj="bulk-add-note-markdown"
        value={note}
        onChange={setNote}
        ariaLabel={i18n.BULK_ADD_NOTE_ARIA_LABEL}
        setIsMarkdownInvalid={setIsMarkdownInvalid}
        height={120}
      />
      <EuiSpacer size="s" />
      <EuiFlexGroup justifyContent="flexEnd" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiButton
            size="s"
            fill
            onClick={handleSubmit}
            disabled={isSubmitDisabled}
            data-test-subj="bulk-add-note-submit"
          >
            {i18n.BULK_ADD_NOTE_SUBMIT}
          </EuiButton>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};

export interface UseBulkAddNotePanelResult {
  addNoteItems: BulkActionsConfig[];
  addNotePanels: ContentPanelConfig[];
}

export interface UseBulkAddNotePanelProps {
  /** The query the alerts table runs. A "select all" adds the note to the alerts it matches. */
  tableQuery: AlertsTableProps['query'];
  runtimeMappings?: MappingRuntimeFields;
}

/** Bulk action that adds one note to each selected alert. */
export const useBulkAddNotePanel = ({
  tableQuery,
  runtimeMappings,
}: UseBulkAddNotePanelProps): UseBulkAddNotePanelResult => {
  const {
    notesPrivileges: { crud: canWriteNotes },
  } = useUserPrivileges();
  const { addSuccess, addWarning, addError } = useAppToasts();
  const { telemetry } = useKibana().services;

  const bulkRuntimeMappings = useMemo(
    () => toBulkCloseRuntimeMappings(runtimeMappings),
    [runtimeMappings]
  );

  const submit = useCallback(
    async (note: string, alertIds: string[], isAllSelected: boolean) => {
      const request: BulkCreateAlertNotesRequestBody = isAllSelected
        ? { query: tableQuery, runtime_mappings: bulkRuntimeMappings, note }
        : { notes: [{ alert_ids: alertIds, note }] };
      const selectionMode = isAllSelected ? 'selectAll' : 'ids';
      try {
        const { created, errors } = await bulkCreateAlertNotes(request);
        telemetry.reportEvent(NotesEventTypes.BulkAddNoteSubmitted, {
          selectionMode,
          selectedCount: isAllSelected ? created.length + errors.length : alertIds.length,
          createdCount: created.length,
        });
        if (errors.length > 0) {
          telemetry.reportEvent(NotesEventTypes.BulkAddNoteFailed, {
            selectionMode,
            failureCount: errors.length,
          });
        }
        if (errors.length === 0) {
          addSuccess(i18n.BULK_ADD_NOTE_SUCCESS(created.length));
          return;
        }
        if (created.length === 0) {
          addError(new Error(errors[0].message), { title: i18n.BULK_ADD_NOTE_FAILURE });
          return;
        }
        const failedIds = errors.slice(0, MAX_FAILED_IDS_SHOWN).map(({ alert_id: id }) => id);
        addWarning({
          title: i18n.BULK_ADD_NOTE_PARTIAL_FAILURE(created.length, errors.length),
          text: i18n.BULK_ADD_NOTE_FAILED_ALERTS(
            failedIds.join(', '),
            failedIds.length,
            errors.length
          ),
        });
      } catch (error) {
        telemetry.reportEvent(
          NotesEventTypes.BulkAddNoteFailed,
          isAllSelected ? { selectionMode } : { selectionMode, failureCount: alertIds.length }
        );
        addError(error, { title: i18n.BULK_ADD_NOTE_FAILURE });
      }
    },
    [addError, addSuccess, addWarning, bulkRuntimeMappings, tableQuery, telemetry]
  );

  const renderContent = useCallback(
    (props: RenderContentPanelProps) => <BulkAddNotePanel {...props} onSubmit={submit} />,
    [submit]
  );

  return useMemo(
    () =>
      canWriteNotes
        ? {
            addNoteItems: [
              {
                key: BULK_ADD_NOTE_ACTION_ID,
                'data-test-subj': 'bulk-add-alert-note-action',
                label: i18n.BULK_ADD_NOTE,
                name: i18n.BULK_ADD_NOTE,
                panel: BULK_ADD_NOTE_PANEL_ID,
                disableOnQuery: false,
                selectionLimit: {
                  max: BULK_CREATE_ALERT_NOTES_LIMIT,
                  reason: i18n.BULK_ADD_NOTE_SELECTION_TOO_LARGE(BULK_CREATE_ALERT_NOTES_LIMIT),
                },
                icon: 'editorComment' as const,
              },
            ],
            addNotePanels: [
              {
                id: BULK_ADD_NOTE_PANEL_ID,
                title: i18n.BULK_ADD_NOTE,
                'data-test-subj': 'bulk-add-note-context-menu-panel',
                width: BULK_ADD_NOTE_PANEL_WIDTH,
                renderContent,
              },
            ],
          }
        : { addNoteItems: [], addNotePanels: [] },
    [canWriteNotes, renderContent]
  );
};
