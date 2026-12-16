/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { SECURITY_TIMELINE_ATTACHMENT_TYPE } from '@kbn/cases-plugin/common';

import { CaseViewTimelines } from './case_view_timelines';
import { useGetTimelinesByIds } from './use_get_timelines_by_ids';
import { useEditTimelineBatchActions } from '../../../timelines/components/open_timeline/edit_timeline_batch_actions';
import { TimelinesTable } from '../../../timelines/components/open_timeline/timelines_table';
import { createMockStore, TestProviders } from '../../../common/mock';
import { deleteNotes } from '../../../notes/store/notes.slice';
import { useUserPrivileges } from '../../../common/components/user_privileges';

jest.mock('./use_get_timelines_by_ids');
jest.mock('../../../common/components/user_privileges');
jest.mock('../../../timelines/components/open_timeline/helpers', () => ({
  ...jest.requireActual('../../../timelines/components/open_timeline/helpers'),
  useQueryTimelineById: () => jest.fn(),
}));

jest.mock('../../../timelines/components/open_timeline/timelines_table', () => ({
  TimelinesTable: jest.fn(() => <div data-test-subj="timelines-table" />),
}));

const mockGetBatchItemsPopoverContent = jest.fn(() => (
  <div data-test-subj="batch-popover-content" />
));

jest.mock('../../../timelines/components/open_timeline/edit_timeline_batch_actions', () => ({
  useEditTimelineBatchActions: jest.fn(() => ({
    getBatchItemsPopoverContent: mockGetBatchItemsPopoverContent,
    onCompleteBatchActions: jest.fn(),
  })),
}));

const mockedUseGetTimelinesByIds = useGetTimelinesByIds as jest.MockedFunction<
  typeof useGetTimelinesByIds
>;
const mockedTimelinesTable = TimelinesTable as unknown as jest.Mock;
const mockedUseEditTimelineBatchActions = useEditTimelineBatchActions as jest.Mock;
const mockedUseUserPrivileges = useUserPrivileges as jest.Mock;

const buildCaseData = (comments: Array<{ type: string; attachmentId?: string | string[] }>) =>
  ({
    id: 'case-1',
    title: 'Case 1',
    comments,
  }) as never;

describe('CaseViewTimelines', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedUseUserPrivileges.mockReturnValue({ timelinePrivileges: { read: true } });
    mockedUseGetTimelinesByIds.mockReturnValue({
      timelines: [],
      totalCount: 0,
      loading: false,
      refetch: jest.fn(),
    });
  });

  it('renders the empty prompt when no timeline attachments are present', () => {
    render(
      <TestProviders>
        <CaseViewTimelines caseData={buildCaseData([])} />
      </TestProviders>
    );

    expect(screen.getByTestId('case-view-timelines-empty')).toBeInTheDocument();
    expect(mockedUseGetTimelinesByIds).toHaveBeenCalledWith(expect.objectContaining({ ids: [] }));
  });

  it('passes savedObjectIds from timeline attachments to the hook (dedupe happens server-side)', () => {
    render(
      <TestProviders>
        <CaseViewTimelines
          caseData={buildCaseData([
            { type: SECURITY_TIMELINE_ATTACHMENT_TYPE, attachmentId: 'timeline-1' },
            { type: SECURITY_TIMELINE_ATTACHMENT_TYPE, attachmentId: 'timeline-1' },
            { type: SECURITY_TIMELINE_ATTACHMENT_TYPE, attachmentId: 'timeline-2' },
            { type: 'user', attachmentId: 'should-ignore' },
          ])}
        />
      </TestProviders>
    );

    const args = mockedUseGetTimelinesByIds.mock.calls[0][0];
    expect(args.ids).toEqual(['timeline-1', 'timeline-1', 'timeline-2']);
  });

  it('renders the timelines table when ids are present', () => {
    mockedUseGetTimelinesByIds.mockReturnValue({
      timelines: [
        {
          savedObjectId: 'timeline-1',
          title: 'Investigation A',
          description: 'desc',
          updated: 1700000000000,
          updatedBy: 'analyst',
        },
      ] as never,
      totalCount: 1,
      loading: false,
      refetch: jest.fn(),
    });

    render(
      <TestProviders>
        <CaseViewTimelines
          caseData={buildCaseData([
            { type: SECURITY_TIMELINE_ATTACHMENT_TYPE, attachmentId: 'timeline-1' },
          ])}
        />
      </TestProviders>
    );

    expect(screen.getByTestId('case-view-timelines')).toBeInTheDocument();
    expect(screen.getByTestId('timelines-table')).toBeInTheDocument();
  });

  it('shows a permission message and fetches nothing without Timeline read privileges', () => {
    mockedUseUserPrivileges.mockReturnValue({ timelinePrivileges: { read: false } });

    render(
      <TestProviders>
        <CaseViewTimelines
          caseData={buildCaseData([
            { type: SECURITY_TIMELINE_ATTACHMENT_TYPE, attachmentId: 'timeline-1' },
          ])}
        />
      </TestProviders>
    );

    expect(screen.getByTestId('case-view-timelines-no-privileges')).toBeInTheDocument();
    expect(screen.queryByTestId('timelines-table')).not.toBeInTheDocument();
    expect(mockedUseGetTimelinesByIds).toHaveBeenCalledWith(expect.objectContaining({ ids: [] }));
  });

  it('renders the table as a timelines table, not a templates table', () => {
    render(
      <TestProviders>
        <CaseViewTimelines
          caseData={buildCaseData([
            { type: SECURITY_TIMELINE_ATTACHMENT_TYPE, attachmentId: 'timeline-1' },
          ])}
        />
      </TestProviders>
    );

    expect(mockedTimelinesTable.mock.calls.at(-1)[0].timelineType).toBe('default');
  });

  it('does not forward the tab search term to the hook (attachments are filtered client-side)', () => {
    render(
      <TestProviders>
        <CaseViewTimelines
          caseData={buildCaseData([
            { type: SECURITY_TIMELINE_ATTACHMENT_TYPE, attachmentId: 'timeline-1' },
          ])}
          searchTerm="phishing"
        />
      </TestProviders>
    );

    const args = mockedUseGetTimelinesByIds.mock.calls[0][0];
    expect(args.search).toBeUndefined();
  });

  describe('Super Timeline — selection and batch actions', () => {
    const caseDataWithTimelines = buildCaseData([
      { type: SECURITY_TIMELINE_ATTACHMENT_TYPE, attachmentId: 'tl-1' },
      { type: SECURITY_TIMELINE_ATTACHMENT_TYPE, attachmentId: 'tl-2' },
    ]);

    it('passes selectable to actionTimelineToShow', () => {
      render(
        <TestProviders>
          <CaseViewTimelines caseData={caseDataWithTimelines} />
        </TestProviders>
      );

      const props = mockedTimelinesTable.mock.calls.at(-1)[0];
      expect(props.actionTimelineToShow).toContain('selectable');
      expect(props.actionTimelineToShow).not.toContain('export');
    });

    it('wires useEditTimelineBatchActions with TimelineTypeEnum.default', () => {
      render(
        <TestProviders>
          <CaseViewTimelines caseData={caseDataWithTimelines} />
        </TestProviders>
      );

      const { timelineType } = mockedUseEditTimelineBatchActions.mock.calls.at(-1)[0];
      expect(timelineType).toBe('default');
    });

    it('shows the batch actions button in the utility bar regardless of selection', () => {
      render(
        <TestProviders>
          <CaseViewTimelines caseData={caseDataWithTimelines} />
        </TestProviders>
      );

      expect(screen.getByTestId('case-view-timelines-batch-actions-button')).toBeInTheDocument();
    });

    it('opens the popover and renders batch content on button click', async () => {
      const user = userEvent.setup();
      render(
        <TestProviders>
          <CaseViewTimelines caseData={caseDataWithTimelines} />
        </TestProviders>
      );

      const { onSelectionChange } = mockedTimelinesTable.mock.calls.at(-1)[0];
      act(() => onSelectionChange([{ savedObjectId: 'tl-1' }, { savedObjectId: 'tl-2' }]));

      // UtilityBarAction wraps the trigger in a LinkIcon; the clickable element carries
      // the "-popover" suffix data-test-subj added by the Popover sub-component.
      await user.click(screen.getByTestId('case-view-timelines-batch-actions-button-popover'));

      expect(mockGetBatchItemsPopoverContent).toHaveBeenCalled();
      expect(screen.getByTestId('batch-popover-content')).toBeInTheDocument();
    });

    it('keeps the batch actions button visible after selection is cleared', () => {
      render(
        <TestProviders>
          <CaseViewTimelines caseData={caseDataWithTimelines} />
        </TestProviders>
      );

      const { onSelectionChange } = mockedTimelinesTable.mock.calls.at(-1)[0];
      act(() => onSelectionChange([{ savedObjectId: 'tl-1' }]));
      act(() => onSelectionChange([]));

      expect(screen.getByTestId('case-view-timelines-batch-actions-button')).toBeInTheDocument();
    });
  });

  it('collapses expanded notes and refetches after a note is deleted', () => {
    const refetch = jest.fn();
    mockedUseGetTimelinesByIds.mockReturnValue({
      timelines: [],
      totalCount: 1,
      loading: false,
      refetch,
    });
    const store = createMockStore();

    render(
      <TestProviders store={store}>
        <CaseViewTimelines
          caseData={buildCaseData([
            { type: SECURITY_TIMELINE_ATTACHMENT_TYPE, attachmentId: 'timeline-1' },
          ])}
        />
      </TestProviders>
    );

    const { onToggleShowNotes } = mockedTimelinesTable.mock.calls.at(-1)[0];
    act(() => onToggleShowNotes({ 'timeline-1': <div /> }));
    expect(mockedTimelinesTable.mock.calls.at(-1)[0].itemIdToExpandedNotesRowMap).toHaveProperty(
      'timeline-1'
    );
    expect(refetch).not.toHaveBeenCalled();

    act(() => {
      store.dispatch({ type: deleteNotes.pending.type });
      store.dispatch({ type: deleteNotes.fulfilled.type, payload: ['note-1'] });
    });

    expect(refetch).toHaveBeenCalledTimes(1);
    expect(mockedTimelinesTable.mock.calls.at(-1)[0].itemIdToExpandedNotesRowMap).toEqual({});
  });

  describe('remove from case', () => {
    const caseDataWithTimelines = buildCaseData([
      { type: SECURITY_TIMELINE_ATTACHMENT_TYPE, attachmentId: 'tl-1' },
      { type: SECURITY_TIMELINE_ATTACHMENT_TYPE, attachmentId: 'tl-2' },
    ]);

    it('adds no remove actions without onRemove', () => {
      render(
        <TestProviders>
          <CaseViewTimelines caseData={caseDataWithTimelines} />
        </TestProviders>
      );

      const tableProps = mockedTimelinesTable.mock.calls.at(-1)[0];
      expect(tableProps.actionTimelineToShow).not.toContain('removeFromCase');
      expect(tableProps.onRemoveFromCase).toBeUndefined();
      expect(
        mockedUseEditTimelineBatchActions.mock.calls.at(-1)[0].onRemoveSelectedFromCase
      ).toBeUndefined();
    });

    it('removes a single timeline from the row actions', () => {
      const onRemove = jest.fn();
      render(
        <TestProviders>
          <CaseViewTimelines caseData={caseDataWithTimelines} onRemove={onRemove} />
        </TestProviders>
      );

      const tableProps = mockedTimelinesTable.mock.calls.at(-1)[0];
      expect(tableProps.actionTimelineToShow).toContain('removeFromCase');

      tableProps.onRemoveFromCase('tl-1');

      expect(onRemove).toHaveBeenCalledWith({ attachmentIds: ['tl-1'] });
    });

    it('removes the selected timelines from the batch actions', () => {
      const onRemove = jest.fn();
      render(
        <TestProviders>
          <CaseViewTimelines caseData={caseDataWithTimelines} onRemove={onRemove} />
        </TestProviders>
      );

      const { onSelectionChange } = mockedTimelinesTable.mock.calls.at(-1)[0];
      act(() => onSelectionChange([{ savedObjectId: 'tl-1' }, { savedObjectId: 'tl-2' }]));

      mockedUseEditTimelineBatchActions.mock.calls.at(-1)[0].onRemoveSelectedFromCase();

      expect(onRemove).toHaveBeenCalledWith(
        { attachmentIds: ['tl-1', 'tl-2'] },
        { onSuccess: expect.any(Function) }
      );
    });
  });
});
