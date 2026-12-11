/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { TimelineItem } from '@kbn/response-ops-alerts-table/types';
import { TestProviders } from '../../../common/mock';
import { useUserPrivileges } from '../../../common/components/user_privileges';
import { useAppToasts } from '../../../common/hooks/use_app_toasts';
import { bulkCreateAlertNotes } from '../../../notes/api/api';
import { BULK_CREATE_ALERT_NOTES_LIMIT } from '../../../../common/constants';
import { useBulkAddNotePanel } from './use_bulk_add_note_panel';

jest.mock('../../../common/components/user_privileges');
jest.mock('../../../common/hooks/use_app_toasts');
jest.mock('../../../notes/api/api');

const bulkCreateAlertNotesMock = bulkCreateAlertNotes as jest.Mock;
const toasts = { addSuccess: jest.fn(), addWarning: jest.fn(), addError: jest.fn() };

const alertItems = [{ _id: 'a' }, { _id: 'b' }] as unknown as TimelineItem[];

const tableQuery = { bool: { filter: [{ term: { 'host.name': 'h1' } }] } };
const runtimeMappings = {
  'dv.field': { type: 'keyword' as const, script: { source: 'emit("x")' } },
};
const renderBulkAddNotePanel = () =>
  renderHook(() => useBulkAddNotePanel({ tableQuery, runtimeMappings }), {
    wrapper: TestProviders,
  });

const renderPanel = ({ isAllSelected = false } = {}) => {
  const { result } = renderBulkAddNotePanel();
  const panelProps = {
    alertItems,
    isAllSelected,
    setIsBulkActionsLoading: jest.fn(),
    clearSelection: jest.fn(),
    refresh: jest.fn(),
    closePopoverMenu: jest.fn(),
  };
  render(
    <TestProviders>{result.current.addNotePanels[0].renderContent(panelProps)}</TestProviders>
  );
  return panelProps;
};

const submitNote = async (text: string) => {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: text } });
  fireEvent.click(screen.getByTestId('bulk-add-note-submit'));
};

const createdNote = (alertId: string) => ({ note_id: `n-${alertId}`, alert_id: alertId });

describe('useBulkAddNotePanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useUserPrivileges as jest.Mock).mockReturnValue({
      notesPrivileges: { crud: true },
      timelinePrivileges: { read: true },
    });
    (useAppToasts as jest.Mock).mockReturnValue(toasts);
  });

  it('offers the action only to users who can write notes', () => {
    (useUserPrivileges as jest.Mock).mockReturnValue({
      notesPrivileges: { crud: false },
      timelinePrivileges: { read: true },
    });

    const { result } = renderBulkAddNotePanel();

    expect(result.current.addNoteItems).toEqual([]);
    expect(result.current.addNotePanels).toEqual([]);
  });

  it('is available for select all and capped at the selection limit', () => {
    const { result } = renderBulkAddNotePanel();

    expect(result.current.addNoteItems[0]).toEqual(
      expect.objectContaining({
        disableOnQuery: false,
        selectionLimit: expect.objectContaining({ max: BULK_CREATE_ALERT_NOTES_LIMIT }),
      })
    );
  });

  it('requires note text before submitting', () => {
    renderPanel();

    expect(screen.getByTestId('bulk-add-note-submit')).toBeDisabled();
  });

  it('sends the selected alert ids and reports success, then refreshes the table', async () => {
    bulkCreateAlertNotesMock.mockResolvedValue({
      created: [createdNote('a'), createdNote('b')],
      errors: [],
    });
    const panelProps = renderPanel();

    await submitNote('Seen on host');

    await waitFor(() => expect(panelProps.refresh).toHaveBeenCalled());
    expect(bulkCreateAlertNotesMock).toHaveBeenCalledWith({
      notes: [{ alert_ids: ['a', 'b'], note: 'Seen on host' }],
    });
    expect(toasts.addSuccess).toHaveBeenCalledWith('Added the note to 2 alerts.');
    expect(panelProps.clearSelection).toHaveBeenCalled();
  });

  it('sends the table query instead of ids when all matching alerts are selected', async () => {
    bulkCreateAlertNotesMock.mockResolvedValue({
      created: [createdNote('a'), createdNote('b'), createdNote('c')],
      errors: [],
    });
    const panelProps = renderPanel({ isAllSelected: true });

    await submitNote('Seen on host');

    await waitFor(() => expect(panelProps.refresh).toHaveBeenCalled());
    expect(bulkCreateAlertNotesMock).toHaveBeenCalledWith({
      query: tableQuery,
      runtime_mappings: {
        'dv.field': { type: 'keyword', script: { source: 'emit("x")' } },
      },
      note: 'Seen on host',
    });
    expect(toasts.addSuccess).toHaveBeenCalledWith('Added the note to 3 alerts.');
  });

  it('reports a partial failure with the failed alerts', async () => {
    bulkCreateAlertNotesMock.mockResolvedValue({
      created: [createdNote('a')],
      errors: [{ alert_id: 'b', message: 'Too many notes', status_code: 403 }],
    });
    const panelProps = renderPanel();

    await submitNote('Seen on host');

    await waitFor(() => expect(panelProps.refresh).toHaveBeenCalled());
    expect(toasts.addWarning).toHaveBeenCalledWith({
      title: 'Added the note to 1 alert. 1 alert failed.',
      text: 'Failed alerts (1 of 1 shown): b',
    });
  });

  it('reports a full failure as an error', async () => {
    bulkCreateAlertNotesMock.mockResolvedValue({
      created: [],
      errors: [
        { alert_id: 'a', message: 'Too many notes', status_code: 403 },
        { alert_id: 'b', message: 'Too many notes', status_code: 403 },
      ],
    });
    const panelProps = renderPanel();

    await submitNote('Seen on host');

    await waitFor(() => expect(panelProps.refresh).toHaveBeenCalled());
    expect(toasts.addError).toHaveBeenCalledWith(new Error('Too many notes'), {
      title: 'Failed to add the note',
    });
  });

  it('reports a rejected request as an error', async () => {
    bulkCreateAlertNotesMock.mockRejectedValue(new Error('Bad Request'));
    const panelProps = renderPanel();

    await submitNote('Seen on host');

    await waitFor(() => expect(panelProps.refresh).toHaveBeenCalled());
    expect(toasts.addError).toHaveBeenCalledWith(new Error('Bad Request'), {
      title: 'Failed to add the note',
    });
  });
});
