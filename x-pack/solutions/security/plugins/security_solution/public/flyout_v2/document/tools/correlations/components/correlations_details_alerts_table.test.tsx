/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, within } from '@testing-library/react';
import { TestProviders } from '../../../../../common/mock';
import {
  type CorrelationsCustomTableColumn,
  CorrelationsDetailsAlertsTable,
} from './correlations_details_alerts_table';
import { getColumns } from '../utils/get_columns';
import { usePaginatedAlerts } from '../hooks/use_paginated_alerts';
import { useIsInSecurityApp } from '../../../../../common/hooks/is_in_security_app';
import { mockContextValue } from '../../../../shared/mocks/mock_context';
import { TableId } from '@kbn/securitysolution-data-table';
import { useAlertsPrivileges } from '../../../../../detections/containers/detection_engine/alerts/use_alerts_privileges';

jest.mock('../hooks/use_paginated_alerts');

const mockInvestigateInTimelineButton = jest.fn();
jest.mock('../../../../../common/components/event_details/investigate_in_timeline_button', () => ({
  InvestigateInTimelineButton: (props: { children: React.ReactNode }) => {
    mockInvestigateInTimelineButton(props);
    return <div>{props.children}</div>;
  },
}));
jest.mock('../../../../../detections/containers/detection_engine/alerts/use_alerts_privileges');
jest.mock('../../../../../common/hooks/is_in_security_app');
jest.mock('../../../../../common/components/user_privileges', () => ({
  useUserPrivileges: () => ({
    timelinePrivileges: {
      read: true,
    },
    rulesPrivileges: {
      rules: {
        read: true,
      },
    },
  }),
}));

const useAlertsPrivilegesMock = useAlertsPrivileges as jest.Mock;

const TEST_ID = 'TEST';
const alertIds = ['id1', 'id2', 'id3'];
const mockOnShowAlert = jest.fn();

const renderCorrelationsTable = ({
  scopeId = mockContextValue.scopeId,
  columns,
  ids = alertIds,
  withoutAlertIds = false,
  loading = false,
  indexName,
  timelineDataViewId,
}: {
  scopeId?: string;
  columns?: Array<CorrelationsCustomTableColumn>;
  ids?: string[];
  withoutAlertIds?: boolean;
  loading?: boolean;
  indexName?: string;
  timelineDataViewId?: string;
} = {}) =>
  render(
    <TestProviders>
      <CorrelationsDetailsAlertsTable
        title={<p>{'title'}</p>}
        loading={loading}
        alertIds={withoutAlertIds ? undefined : ids}
        indexName={indexName}
        timelineDataViewId={timelineDataViewId}
        scopeId={scopeId}
        eventId={mockContextValue.eventId}
        data-test-subj={TEST_ID}
        columns={
          columns ??
          getColumns({
            dataTestSubj: TEST_ID,
            onShowAlert: mockOnShowAlert,
          })
        }
      />
    </TestProviders>
  );

describe('CorrelationsDetailsAlertsTable', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAlertsPrivilegesMock.mockReturnValue({
      hasAlertsRead: true,
    });
    jest.mocked(useIsInSecurityApp).mockReturnValue(true);
    jest.mocked(usePaginatedAlerts).mockReturnValue({
      setPagination: jest.fn(),
      setSorting: jest.fn(),
      data: [
        {
          _id: '1',
          _index: 'index',
          fields: {
            '@timestamp': ['2022-01-01'],
            'kibana.alert.rule.name': ['Rule1'],
            'kibana.alert.reason': ['Reason1'],
            'kibana.alert.severity': ['Severity1'],
            'kibana.alert.rule.uuid': ['uuid1'],
          },
        },
        {
          _id: '1',
          _index: 'index',
          fields: {
            '@timestamp': ['2022-01-02'],
            'kibana.alert.rule.name': ['Rule2'],
            'kibana.alert.reason': ['Reason2'],
            'kibana.alert.severity': ['Severity2'],
            'kibana.alert.rule.uuid': ['uuid2'],
          },
        },
      ],
      loading: false,
      paginationConfig: {
        pageIndex: 0,
        pageSize: 5,
        totalItemCount: 10,
        pageSizeOptions: [5, 10, 20],
      },
      sorting: { sort: { field: '@timestamp', direction: 'asc' }, enableAllColumns: true },
      error: false,
    });
  });

  it('renders EuiBasicTable with correct props', () => {
    const { getByTestId, getAllByTestId, queryAllByRole } = renderCorrelationsTable();

    expect(getByTestId(`${TEST_ID}InvestigateInTimeline`)).toBeInTheDocument();
    expect(getByTestId(`${TEST_ID}Table`)).toBeInTheDocument();
    expect(getAllByTestId(`${TEST_ID}AlertPreviewButton`)).toHaveLength(2);

    expect(jest.mocked(usePaginatedAlerts)).toHaveBeenCalled();

    expect(queryAllByRole('columnheader').length).toBe(5);
    expect(queryAllByRole('row').length).toBe(3); // 1 header row and 2 data rows
    expect(queryAllByRole('row')[1].textContent).toContain('Jan 1, 2022 @ 00:00:00.000');
    expect(queryAllByRole('row')[1].textContent).toContain('Reason1');
    expect(queryAllByRole('row')[1].textContent).toContain('Rule1');
    expect(queryAllByRole('row')[1].textContent).toContain('Severity1');
  });

  it('renders open preview button and calls onAlertPreview when clicked', () => {
    const { getByTestId, getAllByTestId } = renderCorrelationsTable({
      scopeId: TableId.rulePreview,
    });

    expect(getByTestId(`${TEST_ID}InvestigateInTimeline`)).toBeInTheDocument();
    expect(getAllByTestId(`${TEST_ID}AlertPreviewButton`).length).toBe(2);

    getAllByTestId(`${TEST_ID}AlertPreviewButton`)[0].click();
    expect(mockOnShowAlert).toHaveBeenCalledWith('1', 'index', 'Alert: Rule1');
  });

  it('renders rule links', () => {
    const { getAllByTestId } = renderCorrelationsTable();
    expect(getAllByTestId(`${TEST_ID}RuleLink`).length).toBe(2);
  });

  it('does not render InvestigateInTimeline button when not in Security Solution', () => {
    jest.mocked(useIsInSecurityApp).mockReturnValue(false);
    const { queryByTestId } = renderCorrelationsTable();
    expect(queryByTestId(`${TEST_ID}InvestigateInTimeline`)).not.toBeInTheDocument();
  });

  it('renders custom columns when columns prop is provided', () => {
    const columns: Array<CorrelationsCustomTableColumn> = [
      {
        field: 'kibana.alert.attack_discovery.title',
        name: 'Title',
      },
      {
        field: 'kibana.alert.workflow_status',
        name: 'Status',
      },
      {
        field: 'kibana.alert.attack_discovery.alert_ids',
        name: 'Alert count',
        preserveArray: true,
        render: (value: unknown) => (Array.isArray(value) ? value.length : ''),
      },
    ];

    jest.mocked(usePaginatedAlerts).mockReturnValue({
      setPagination: jest.fn(),
      setSorting: jest.fn(),
      data: [
        {
          _id: '1',
          _index: 'index',
          fields: {
            'kibana.alert.attack_discovery.title': ['Attack 1'],
            'kibana.alert.workflow_status': ['open'],
            'kibana.alert.attack_discovery.alert_ids': ['a-1', 'a-2'],
          },
        },
      ],
      loading: false,
      paginationConfig: {
        pageIndex: 0,
        pageSize: 5,
        totalItemCount: 1,
        pageSizeOptions: [5, 10, 20],
      },
      sorting: { sort: { field: '@timestamp', direction: 'asc' }, enableAllColumns: true },
      error: false,
    });

    const { queryAllByRole, getByText } = renderCorrelationsTable({ columns });
    expect(queryAllByRole('columnheader').length).toBe(3);
    expect(getByText('Attack 1')).toBeInTheDocument();
    expect(getByText('open')).toBeInTheDocument();
    expect(getByText('2')).toBeInTheDocument();
  });

  it('fetches the alerts of the provided index', () => {
    renderCorrelationsTable({ indexName: 'my-index' });
    expect(usePaginatedAlerts).toHaveBeenCalledWith(alertIds, 'my-index');
  });

  it('fetches with an empty list and hides the timeline button when there are no alert ids', () => {
    const { queryByTestId } = renderCorrelationsTable({ withoutAlertIds: true });

    expect(usePaginatedAlerts).toHaveBeenCalledWith([], undefined);
    expect(queryByTestId(`${TEST_ID}InvestigateInTimeline`)).not.toBeInTheDocument();
  });

  it('hides the timeline button for an empty list of alert ids', () => {
    const { queryByTestId } = renderCorrelationsTable({ ids: [] });
    expect(queryByTestId(`${TEST_ID}InvestigateInTimeline`)).not.toBeInTheDocument();
  });

  it('investigates fewer than 5 alerts in timeline with one data provider per alert', () => {
    renderCorrelationsTable({ timelineDataViewId: 'data-view-id' });

    const { dataProviders, filters, dataViewId } = mockInvestigateInTimelineButton.mock.calls[0][0];
    expect(filters).toBeNull();
    expect(dataViewId).toBe('data-view-id');
    expect(dataProviders).toHaveLength(alertIds.length);
    expect(dataProviders[0]).toEqual(
      expect.objectContaining({
        id: `${mockContextValue.scopeId}-${mockContextValue.eventId}-event_id-0-id1`,
        queryMatch: expect.objectContaining({ field: '_id', value: 'id1' }),
      })
    );
  });

  it('investigates 5 or more alerts in timeline with a single _id filter', () => {
    const manyIds = ['id1', 'id2', 'id3', 'id4', 'id5'];
    renderCorrelationsTable({ ids: manyIds });

    const { dataProviders, filters } = mockInvestigateInTimelineButton.mock.calls[0][0];
    expect(dataProviders).toBeNull();
    expect(filters).toHaveLength(1);
    expect(filters[0].meta).toEqual(
      expect.objectContaining({ key: '_id', params: manyIds, value: manyIds.join() })
    );
    expect(filters[0].query.bool.should).toEqual(
      manyIds.map((id) => ({ match_phrase: { _id: id } }))
    );
  });

  it('renders the missing privilege message instead of the table without alerts read privilege', () => {
    useAlertsPrivilegesMock.mockReturnValue({ hasAlertsRead: false });
    jest.mocked(usePaginatedAlerts).mockReturnValue({
      ...jest.mocked(usePaginatedAlerts)(alertIds, undefined),
      error: true,
    });

    const { getByTestId, queryByTestId } = renderCorrelationsTable();

    // FlyoutMissingAlertsPrivilege's data-test-subj is dropped by NoPrivileges.
    expect(getByTestId('noPrivilegesPage')).toBeInTheDocument();
    expect(queryByTestId(`${TEST_ID}Table`)).not.toBeInTheDocument();
    expect(queryByTestId(`${TEST_ID}InvestigateInTimeline`)).not.toBeInTheDocument();
  });

  it('hides the table content when the fetch errors out', () => {
    jest.mocked(usePaginatedAlerts).mockReturnValue({
      setPagination: jest.fn(),
      setSorting: jest.fn(),
      data: [],
      loading: false,
      paginationConfig: { pageIndex: 0, pageSize: 5, totalItemCount: 0, pageSizeOptions: [5] },
      sorting: { sort: { field: '@timestamp', direction: 'asc' }, enableAllColumns: true },
      error: true,
    });

    const { queryByTestId } = renderCorrelationsTable();
    expect(queryByTestId(`${TEST_ID}Table`)).not.toBeInTheDocument();
  });

  it('updates the pagination when the page changes', () => {
    const setPagination = jest.fn();
    jest.mocked(usePaginatedAlerts).mockReturnValue({
      ...jest.mocked(usePaginatedAlerts)(alertIds, undefined),
      setPagination,
    });

    const { getByTestId } = renderCorrelationsTable();
    fireEvent.click(within(getByTestId(`${TEST_ID}Table`)).getByTestId('pagination-button-next'));

    expect(setPagination).toHaveBeenCalledWith({ pageIndex: 1, pageSize: 5 });
  });

  it('updates the sorting when a sortable column header is clicked', () => {
    const setSorting = jest.fn();
    jest.mocked(usePaginatedAlerts).mockReturnValue({
      ...jest.mocked(usePaginatedAlerts)(alertIds, undefined),
      setSorting,
    });
    const columns: Array<CorrelationsCustomTableColumn> = [
      { field: 'kibana.alert.rule.name', name: 'Rule', sortable: true },
    ];

    const { getByText } = renderCorrelationsTable({ columns });
    fireEvent.click(getByText('Rule'));

    expect(setSorting).toHaveBeenCalledWith(
      expect.objectContaining({ field: 'kibana.alert.rule.name' })
    );
  });
});
