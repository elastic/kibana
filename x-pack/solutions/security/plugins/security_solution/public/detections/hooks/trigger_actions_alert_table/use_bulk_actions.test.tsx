/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';

import { useBulkActionsByTableType } from './use_bulk_actions';
import { useGlobalTime } from '../../../common/containers/use_global_time';
import { useDeepEqualSelector } from '../../../common/hooks/use_selector';
import * as useBulkAlertAssigneesItemsModule from '../../../common/components/toolbar/bulk_actions/use_bulk_alert_assignees_items';
import * as useBulkAlertTagsItemsModule from '../../../common/components/toolbar/bulk_actions/use_bulk_alert_tags_items';
import * as useAddBulkToTimelineActionModule from '../../components/alerts_table/timeline_actions/use_add_bulk_to_timeline';
import * as useBulkAlertActionItemsModule from './use_alert_actions';
import * as useBulkRunAlertWorkflowPanelModule from './use_bulk_run_alert_workflow_panel';
import * as useBulkAddNotePanelModule from './use_bulk_add_note_panel';
import { TableId } from '@kbn/securitysolution-data-table';
import { PageScope } from '../../../data_view_manager/constants';
import { useUserPrivileges } from '../../../common/components/user_privileges';

jest.mock('../../../common/containers/use_global_time');
jest.mock('../../../common/hooks/use_selector');
jest.mock('../../../common/components/user_privileges');
jest.mock('../../../common/components/toolbar/bulk_actions/use_bulk_alert_assignees_items');
jest.mock('../../../common/components/toolbar/bulk_actions/use_bulk_alert_tags_items');
jest.mock('../../components/alerts_table/timeline_actions/use_add_bulk_to_timeline');
jest.mock('./use_alert_actions');
jest.mock('./use_bulk_run_alert_workflow_panel');
jest.mock('./use_bulk_add_note_panel');

describe('useBulkActionsByTableType', () => {
  const mockRefresh = jest.fn();
  const mockTableId = 'test-table' as TableId;
  const mockQuery = { bool: { must: [{ match_all: {} }] } };

  beforeEach(() => {
    jest.clearAllMocks();

    (useUserPrivileges as jest.Mock).mockReturnValue({
      timelinePrivileges: { read: true },
    });

    (useGlobalTime as jest.Mock).mockReturnValue({
      from: '2020-07-07T08:20:18.966Z',
      to: '2020-07-08T08:20:18.966Z',
    });

    (useDeepEqualSelector as jest.Mock).mockImplementation(() => []);

    (useBulkAlertAssigneesItemsModule.useBulkAlertAssigneesItems as jest.Mock).mockReturnValue({
      alertAssigneesItems: [{ id: 'assignee' }],
      alertAssigneesPanels: [{ id: 'assigneePanel' }],
    });

    (useBulkAlertTagsItemsModule.useBulkAlertTagsItems as jest.Mock).mockReturnValue({
      alertTagsItems: [{ id: 'tag' }],
      alertTagsPanels: [{ id: 'tagPanel' }],
    });

    (useAddBulkToTimelineActionModule.useAddBulkToTimelineAction as jest.Mock).mockReturnValue([
      {
        key: 'add-bulk-to-timeline',
      },
    ]);

    (useBulkAlertActionItemsModule.useBulkAlertActionItems as jest.Mock).mockReturnValue({
      items: [{ id: 'action1' }, { id: 'action2' }],
      panels: [],
    });

    (useBulkRunAlertWorkflowPanelModule.useBulkRunAlertWorkflowPanel as jest.Mock).mockReturnValue({
      runWorkflowItems: [{ key: 'bulk-run-alert-workflow' }],
      runWorkflowPanels: [{ id: 'run-workflow-panel' }],
    });

    (useBulkAddNotePanelModule.useBulkAddNotePanel as jest.Mock).mockReturnValue({
      addNoteItems: [{ key: 'bulk-add-alert-note' }],
      addNotePanels: [{ id: 'add-note-panel' }],
    });
  });

  it('correctly combines bulk actions and panels from hooks', () => {
    const { result } = renderHook(() =>
      useBulkActionsByTableType(mockTableId, mockQuery, mockRefresh)
    );

    expect(result.current).toEqual([
      {
        id: 0,
        items: [
          { id: 'action1' },
          { id: 'action2' },
          { key: 'bulk-run-alert-workflow' },
          { key: 'add-bulk-to-timeline' },
          { id: 'tag' },
          { id: 'assignee' },
          { key: 'bulk-add-alert-note' },
        ],
      },
      { id: 'run-workflow-panel' },
      { id: 'tagPanel' },
      { id: 'assigneePanel' },
      { id: 'add-note-panel' },
    ]);
  });

  it('does not offer add note on the Attacks page alerts table', () => {
    const { result } = renderHook(() =>
      useBulkActionsByTableType(TableId.alertsOnAttacksPage, mockQuery, mockRefresh)
    );

    const [{ items }, ...panels] = result.current;
    expect(items).not.toContainEqual({ key: 'bulk-add-alert-note' });
    expect(panels).not.toContainEqual({ id: 'add-note-panel' });
  });

  it('passes correct parameters to dependent hooks', () => {
    renderHook(() => useBulkActionsByTableType(mockTableId, mockQuery, mockRefresh));

    expect(useBulkAlertActionItemsModule.useBulkAlertActionItems).toHaveBeenCalledWith({
      scopeId: PageScope.alerts,
      filters: [],
      from: '2020-07-07T08:20:18.966Z',
      to: '2020-07-08T08:20:18.966Z',
      tableId: mockTableId,
      refetch: expect.any(Function),
      runtimeMappings: undefined,
    });

    expect(useAddBulkToTimelineActionModule.useAddBulkToTimelineAction).toHaveBeenCalledWith({
      localFilters: [],
      from: '2020-07-07T08:20:18.966Z',
      to: '2020-07-08T08:20:18.966Z',
      scopeId: PageScope.alerts,
      tableId: mockTableId,
    });

    // The run-workflow panel needs the table query to resolve a "select all" selection beyond
    // the loaded page.
    expect(useBulkRunAlertWorkflowPanelModule.useBulkRunAlertWorkflowPanel).toHaveBeenCalledWith({
      tableQuery: mockQuery,
      scopeId: PageScope.alerts,
      tableId: mockTableId,
    });
  });

  // Inside a case the table runs the case's attached alert ids instead of the page query, so a
  // "select all" must resolve with that query or it would reach alerts outside the case.
  it('passes the query the table runs to the run-workflow panel when a host overrides it', () => {
    const caseQuery = { ids: { values: ['alert-1', 'alert-2'] } };

    renderHook(() =>
      useBulkActionsByTableType(mockTableId, mockQuery, mockRefresh, undefined, caseQuery)
    );

    expect(useBulkRunAlertWorkflowPanelModule.useBulkRunAlertWorkflowPanel).toHaveBeenCalledWith(
      expect.objectContaining({ tableQuery: caseQuery })
    );
  });

  it('forwards runtimeMappings to useBulkAlertActionItems', () => {
    const runtimeMappings = { object_name: { type: 'keyword' as const } };

    renderHook(() =>
      useBulkActionsByTableType(mockTableId, mockQuery, mockRefresh, runtimeMappings)
    );

    expect(useBulkAlertActionItemsModule.useBulkAlertActionItems).toHaveBeenCalledWith(
      expect.objectContaining({ runtimeMappings })
    );
  });
});
