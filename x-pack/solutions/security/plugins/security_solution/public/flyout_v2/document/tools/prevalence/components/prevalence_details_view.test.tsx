/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, fireEvent, render } from '@testing-library/react';
import React from 'react';
import type { EuiBasicTableColumn, OnTimeChangeProps } from '@elastic/eui';
import { useEntityStoreEuidApi } from '@kbn/entity-store/public';
import { buildDataTableRecord, type EsHitRecord } from '@kbn/discover-utils';
import {
  PrevalenceDetailsView,
  resetColdFrozenTierCalloutDismissedStateForTests,
} from './prevalence_details_view';
import {
  PREVALENCE_DETAILS_COLD_FROZEN_TIER_CALLOUT_DISMISS_BUTTON_TEST_ID,
  PREVALENCE_DETAILS_COLD_FROZEN_TIER_CALLOUT_TEST_ID,
  PREVALENCE_DETAILS_DATE_PICKER_TEST_ID,
  PREVALENCE_DETAILS_TABLE_ALERT_COUNT_CELL_TEST_ID,
  PREVALENCE_DETAILS_TABLE_COUNT_TEXT_BUTTON_TEST_ID,
  PREVALENCE_DETAILS_TABLE_DOC_COUNT_CELL_TEST_ID,
  PREVALENCE_DETAILS_TABLE_FIELD_CELL_TEST_ID,
  PREVALENCE_DETAILS_TABLE_HOST_PREVALENCE_CELL_TEST_ID,
  PREVALENCE_DETAILS_TABLE_INVESTIGATE_IN_TIMELINE_BUTTON_TEST_ID,
  PREVALENCE_DETAILS_TABLE_TEST_ID,
  PREVALENCE_DETAILS_TABLE_UPSELL_CELL_TEST_ID,
  PREVALENCE_DETAILS_TABLE_USER_PREVALENCE_CELL_TEST_ID,
  PREVALENCE_DETAILS_TABLE_VALUE_CELL_TEST_ID,
  PREVALENCE_DETAILS_UPSELL_TEST_ID,
} from '../test_ids';
import type { CellActionRenderer } from '../../../../shared/components/cell_actions';
import { getColumns } from '../utils/get_columns';
import type { PrevalenceDetailsRow } from '../utils/get_columns';
import { FLYOUT_STORAGE_KEYS } from '../../../main/constants/local_storage';
import { usePrevalence } from '../hooks/use_prevalence';
import { TestProviders } from '../../../../../common/mock';
import { licenseService } from '../../../../../common/hooks/use_license';
import { createTelemetryServiceMock } from '../../../../../common/lib/telemetry/telemetry_service.mock';
import { useUserPrivileges } from '../../../../../common/components/user_privileges';

jest.mock('../../../../../common/components/user_privileges');

const mockedTelemetry = createTelemetryServiceMock();
const mockStorage = jest.fn();
const mockStorageSet = jest.fn();
const mockUiSettingsGet = jest.fn();
let mockServerless: unknown;
jest.mock('../../../../../common/lib/kibana', () => {
  return {
    useKibana: () => ({
      services: {
        telemetry: mockedTelemetry,
        storage: { get: mockStorage, set: mockStorageSet },
        uiSettings: {
          get: mockUiSettingsGet,
        },
        serverless: mockServerless,
      },
    }),
  };
});

jest.mock('../hooks/use_prevalence');

const mockDatePicker = jest.fn();
jest.mock('@elastic/eui', () => {
  const actual = jest.requireActual('@elastic/eui');
  return {
    ...actual,
    EuiSuperDatePicker: (props: Record<string, unknown>) => {
      mockDatePicker(props);
      return <actual.EuiSuperDatePicker {...props} />;
    },
  };
});

jest.mock('@kbn/entity-store/public', () => ({
  ...jest.requireActual('@kbn/entity-store/public'),
  useEntityStoreEuidApi: jest.fn(() => null),
}));

const mockDispatch = jest.fn();
jest.mock('react-redux-v7', () => {
  const original = jest.requireActual('react-redux-v7');
  return {
    ...original,
    useDispatch: () => mockDispatch,
  };
});
jest.mock('../../../../../common/hooks/use_license', () => {
  const licenseServiceInstance = {
    isPlatinumPlus: jest.fn(),
  };
  return {
    licenseService: licenseServiceInstance,
    useLicense: () => {
      return licenseServiceInstance;
    },
  };
});

const NO_DATA_MESSAGE = 'No prevalence data available.';
const UPSELL_MESSAGE = 'Host and user prevalence are only available with a';

const SCOPE_ID = 'scopeId';
const mockHit = buildDataTableRecord({
  _id: 'event-id',
  _index: 'indexName',
} as EsHitRecord);

const mockPrevalenceReturnValue = {
  loading: false,
  error: false,
  data: [
    {
      field: 'field1',
      values: ['value1'],
      alertCount: 1,
      docCount: 1,
      hostPrevalence: 0.05,
      userPrevalence: 0.1,
    },
    {
      field: 'field2',
      values: ['value2'],
      alertCount: 1,
      docCount: 1,
      hostPrevalence: 0.5,
      userPrevalence: 0.05,
    },
    {
      field: 'host.name',
      values: ['test host'],
      alertCount: 1,
      docCount: 1,
      hostPrevalence: 0.05,
      userPrevalence: 0.1,
    },
    {
      field: 'user.name',
      values: ['test user'],
      alertCount: 1,
      docCount: 1,
      hostPrevalence: 0.05,
      userPrevalence: 0.1,
    },
  ],
};

const renderCellActions: CellActionRenderer = ({ children }) => <>{children}</>;

const renderPrevalenceDetailsView = ({
  hit = mockHit,
  isTimelineEnabled = true,
}: {
  hit?: typeof mockHit;
  isTimelineEnabled?: boolean;
} = {}) => {
  const columns = getColumns(renderCellActions, isTimelineEnabled, SCOPE_ID);
  return render(
    <TestProviders>
      <PrevalenceDetailsView
        hit={hit}
        investigationFields={[]}
        scopeId={SCOPE_ID}
        columns={columns}
      />
    </TestProviders>
  );
};

describe('PrevalenceDetailsView', () => {
  const licenseServiceMock = licenseService as jest.Mocked<typeof licenseService>;

  beforeEach(() => {
    jest.clearAllMocks();
    resetColdFrozenTierCalloutDismissedStateForTests();
    mockServerless = undefined;
    mockUiSettingsGet.mockReturnValue(true);
    licenseServiceMock.isPlatinumPlus.mockReturnValue(true);
    (useUserPrivileges as jest.Mock).mockReturnValue({ timelinePrivileges: { read: true } });
    (usePrevalence as jest.Mock).mockReturnValue(mockPrevalenceReturnValue);
  });

  it('renders the date picker', () => {
    const { getByTestId } = renderPrevalenceDetailsView();

    expect(getByTestId(PREVALENCE_DETAILS_DATE_PICKER_TEST_ID)).toBeInTheDocument();
  });

  it('renders the table with all data when license is platinum', () => {
    const { getByTestId, getAllByTestId, queryByTestId, queryByText } =
      renderPrevalenceDetailsView();

    expect(getByTestId(PREVALENCE_DETAILS_TABLE_TEST_ID)).toBeInTheDocument();
    expect(getAllByTestId(PREVALENCE_DETAILS_TABLE_FIELD_CELL_TEST_ID).length).toBeGreaterThan(1);
    expect(getAllByTestId(PREVALENCE_DETAILS_TABLE_VALUE_CELL_TEST_ID).length).toBeGreaterThan(1);
    expect(getAllByTestId(PREVALENCE_DETAILS_TABLE_DOC_COUNT_CELL_TEST_ID).length).toBeGreaterThan(
      1
    );
    expect(
      getAllByTestId(PREVALENCE_DETAILS_TABLE_HOST_PREVALENCE_CELL_TEST_ID).length
    ).toBeGreaterThan(1);
    expect(
      getAllByTestId(PREVALENCE_DETAILS_TABLE_USER_PREVALENCE_CELL_TEST_ID).length
    ).toBeGreaterThan(1);
    expect(queryByTestId(PREVALENCE_DETAILS_UPSELL_TEST_ID)).not.toBeInTheDocument();
    expect(queryByText(NO_DATA_MESSAGE)).not.toBeInTheDocument();
  });

  it('renders the upsell callout and hides prevalence data when license is not platinum', () => {
    licenseServiceMock.isPlatinumPlus.mockReturnValue(false);
    (usePrevalence as jest.Mock).mockReturnValue({
      loading: false,
      error: false,
      data: [
        {
          field: 'field1',
          values: ['value1'],
          alertCount: 1,
          docCount: 1,
          hostPrevalence: 0.05,
          userPrevalence: 0.1,
        },
      ],
    });

    const { getByTestId, getAllByTestId } = renderPrevalenceDetailsView();

    expect(getByTestId(PREVALENCE_DETAILS_UPSELL_TEST_ID)).toHaveTextContent(UPSELL_MESSAGE);
    expect(getAllByTestId(PREVALENCE_DETAILS_TABLE_UPSELL_CELL_TEST_ID).length).toEqual(2);
    expect(
      getByTestId(PREVALENCE_DETAILS_TABLE_HOST_PREVALENCE_CELL_TEST_ID)
    ).not.toHaveTextContent('5%');
    expect(
      getByTestId(PREVALENCE_DETAILS_TABLE_USER_PREVALENCE_CELL_TEST_ID)
    ).not.toHaveTextContent('10%');
  });

  it('does not render upsell callout when there is an error', () => {
    licenseServiceMock.isPlatinumPlus.mockReturnValue(false);
    (usePrevalence as jest.Mock).mockReturnValue({ loading: false, error: true, data: [] });

    const { queryByTestId } = renderPrevalenceDetailsView();

    expect(queryByTestId(PREVALENCE_DETAILS_UPSELL_TEST_ID)).not.toBeInTheDocument();
  });

  it('renders formatted numbers in alert and document count columns as clickable buttons', () => {
    (usePrevalence as jest.Mock).mockReturnValue({
      loading: false,
      error: false,
      data: [
        {
          field: 'field1',
          values: ['value1'],
          alertCount: 1000,
          docCount: 2000000,
          hostPrevalence: 0.05,
          userPrevalence: 0.1,
        },
      ],
    });

    const { getByTestId, getAllByTestId } = renderPrevalenceDetailsView();

    expect(getByTestId(PREVALENCE_DETAILS_TABLE_FIELD_CELL_TEST_ID)).toHaveTextContent('field1');
    expect(getByTestId(PREVALENCE_DETAILS_TABLE_VALUE_CELL_TEST_ID)).toHaveTextContent('value1');
    expect(getByTestId(PREVALENCE_DETAILS_TABLE_ALERT_COUNT_CELL_TEST_ID)).toHaveTextContent('1k');
    expect(getByTestId(PREVALENCE_DETAILS_TABLE_DOC_COUNT_CELL_TEST_ID)).toHaveTextContent('2M');
    expect(getByTestId(PREVALENCE_DETAILS_TABLE_HOST_PREVALENCE_CELL_TEST_ID)).toHaveTextContent(
      '5%'
    );
    expect(getByTestId(PREVALENCE_DETAILS_TABLE_USER_PREVALENCE_CELL_TEST_ID)).toHaveTextContent(
      '10%'
    );
    expect(
      getAllByTestId(PREVALENCE_DETAILS_TABLE_INVESTIGATE_IN_TIMELINE_BUTTON_TEST_ID).length
    ).toBeGreaterThan(1);
  });

  it('renders count columns as plain text when timeline interactions are disabled', () => {
    (usePrevalence as jest.Mock).mockReturnValue({
      loading: false,
      error: false,
      data: [
        {
          field: 'field1',
          values: ['value1'],
          alertCount: 1000,
          docCount: 2000000,
          hostPrevalence: 0.05,
          userPrevalence: 0.1,
        },
      ],
    });

    const { getAllByTestId, queryAllByTestId } = renderPrevalenceDetailsView({
      isTimelineEnabled: false,
    });

    expect(getAllByTestId(PREVALENCE_DETAILS_TABLE_COUNT_TEXT_BUTTON_TEST_ID).length).toBe(2);
    expect(
      queryAllByTestId(PREVALENCE_DETAILS_TABLE_INVESTIGATE_IN_TIMELINE_BUTTON_TEST_ID).length
    ).toBe(0);
  });

  it('renders count columns as plain text when user lacks timeline read privileges', () => {
    (useUserPrivileges as jest.Mock).mockReturnValue({ timelinePrivileges: { read: false } });
    (usePrevalence as jest.Mock).mockReturnValue({
      loading: false,
      error: false,
      data: [
        {
          field: 'field1',
          values: ['value1'],
          alertCount: 1000,
          docCount: 2000000,
          hostPrevalence: 0.05,
          userPrevalence: 0.1,
        },
      ],
    });

    const { queryAllByTestId } = renderPrevalenceDetailsView();

    expect(
      queryAllByTestId(PREVALENCE_DETAILS_TABLE_INVESTIGATE_IN_TIMELINE_BUTTON_TEST_ID).length
    ).not.toBeGreaterThan(1);
  });

  it('renders no data message when the fetch errors out', () => {
    (usePrevalence as jest.Mock).mockReturnValue({ loading: false, error: true, data: [] });

    const { getByText } = renderPrevalenceDetailsView();
    expect(getByText(NO_DATA_MESSAGE)).toBeInTheDocument();
  });

  it('renders no data message when data is empty', () => {
    (usePrevalence as jest.Mock).mockReturnValue({ loading: false, error: false, data: [] });

    const { getByText } = renderPrevalenceDetailsView();
    expect(getByText(NO_DATA_MESSAGE)).toBeInTheDocument();
  });

  it('renders cold/frozen tier callout with excluded state text when ui setting is enabled', () => {
    const { getByTestId } = renderPrevalenceDetailsView();

    expect(getByTestId(PREVALENCE_DETAILS_COLD_FROZEN_TIER_CALLOUT_TEST_ID)).toHaveTextContent(
      'Some data excluded'
    );
    expect(getByTestId(PREVALENCE_DETAILS_COLD_FROZEN_TIER_CALLOUT_TEST_ID)).toHaveTextContent(
      'Cold and frozen tiers are excluded to improve performance.'
    );
  });

  it('renders cold/frozen tier callout with performance optimization text when ui setting is disabled', () => {
    mockUiSettingsGet.mockReturnValue(false);

    const { getByTestId } = renderPrevalenceDetailsView();

    expect(getByTestId(PREVALENCE_DETAILS_COLD_FROZEN_TIER_CALLOUT_TEST_ID)).toHaveTextContent(
      'Performance optimization'
    );
    expect(getByTestId(PREVALENCE_DETAILS_COLD_FROZEN_TIER_CALLOUT_TEST_ID)).toHaveTextContent(
      'This view loads more slowly because cold and frozen tiers are included.'
    );
  });

  it('does not render cold/frozen tier callout in serverless', () => {
    mockServerless = {};

    const { queryByTestId } = renderPrevalenceDetailsView();

    expect(
      queryByTestId(PREVALENCE_DETAILS_COLD_FROZEN_TIER_CALLOUT_TEST_ID)
    ).not.toBeInTheDocument();
  });

  it('keeps callout hidden in the same tab session after dismissing', () => {
    const { getByTestId, queryByTestId, unmount } = renderPrevalenceDetailsView();

    fireEvent.click(
      getByTestId(PREVALENCE_DETAILS_COLD_FROZEN_TIER_CALLOUT_DISMISS_BUTTON_TEST_ID)
    );
    expect(
      queryByTestId(PREVALENCE_DETAILS_COLD_FROZEN_TIER_CALLOUT_TEST_ID)
    ).not.toBeInTheDocument();

    unmount();

    const anotherHit = buildDataTableRecord({
      _id: 'event-id-2',
      _index: 'indexName',
    } as EsHitRecord);

    const { queryByTestId: queryByTestIdAfterReopening } = renderPrevalenceDetailsView({
      hit: anotherHit,
    });

    expect(
      queryByTestIdAfterReopening(PREVALENCE_DETAILS_COLD_FROZEN_TIER_CALLOUT_TEST_ID)
    ).not.toBeInTheDocument();
  });

  it('shows callout again after tab session reset', () => {
    const { getByTestId, queryByTestId } = renderPrevalenceDetailsView();

    fireEvent.click(
      getByTestId(PREVALENCE_DETAILS_COLD_FROZEN_TIER_CALLOUT_DISMISS_BUTTON_TEST_ID)
    );
    expect(
      queryByTestId(PREVALENCE_DETAILS_COLD_FROZEN_TIER_CALLOUT_TEST_ID)
    ).not.toBeInTheDocument();

    resetColdFrozenTierCalloutDismissedStateForTests();
    const { getByTestId: getByTestIdAfterReset } = renderPrevalenceDetailsView();

    expect(
      getByTestIdAfterReset(PREVALENCE_DETAILS_COLD_FROZEN_TIER_CALLOUT_TEST_ID)
    ).toBeInTheDocument();
  });

  it('uses default interval values to fetch prevalence data', () => {
    renderPrevalenceDetailsView();

    expect(usePrevalence).toHaveBeenCalledWith(
      expect.objectContaining({
        interval: { from: 'now-30d', to: 'now' },
      })
    );
  });

  it('uses values from local storage to fetch prevalence data', () => {
    mockStorage.mockReturnValue({ start: 'now-7d', end: 'now-3d' });

    renderPrevalenceDetailsView();

    expect(usePrevalence).toHaveBeenCalledWith(
      expect.objectContaining({
        interval: { from: 'now-7d', to: 'now-3d' },
      })
    );
  });

  describe('table rows and time range', () => {
    const mockRowRender = jest.fn();
    const captureColumns: Array<EuiBasicTableColumn<PrevalenceDetailsRow>> = [
      {
        field: 'field',
        name: 'capture',
        render: (_: string, row: PrevalenceDetailsRow) => {
          mockRowRender(row);
          return null;
        },
      },
    ];
    const hitWithEntities = buildDataTableRecord({
      _id: 'event-id',
      _index: 'indexName',
      fields: { 'host.name': ['test host'], 'user.name': ['test user'] },
    } as EsHitRecord);

    const renderWithCapture = () =>
      render(
        <TestProviders>
          <PrevalenceDetailsView
            hit={hitWithEntities}
            investigationFields={['host.name']}
            scopeId={SCOPE_ID}
            columns={captureColumns}
          />
        </TestProviders>
      );
    const lastRow = (): PrevalenceDetailsRow =>
      mockRowRender.mock.calls[mockRowRender.mock.calls.length - 1][0];
    const changeTime = (props: Partial<OnTimeChangeProps>) => {
      const { onTimeChange } = mockDatePicker.mock.calls[mockDatePicker.mock.calls.length - 1][0];
      act(() => {
        onTimeChange({ isQuickSelection: false, isInvalid: false, ...props });
      });
    };

    beforeEach(() => {
      mockStorage.mockReturnValue(undefined);
      (usePrevalence as jest.Mock).mockReturnValue({
        loading: false,
        error: false,
        data: [mockPrevalenceReturnValue.data[0]],
      });
    });

    it('decorates each row with the time range, license, scope, privileges and document', () => {
      licenseServiceMock.isPlatinumPlus.mockReturnValue(false);
      (useUserPrivileges as jest.Mock).mockReturnValue({ timelinePrivileges: { read: false } });

      renderWithCapture();

      expect(usePrevalence).toHaveBeenCalledWith(
        expect.objectContaining({ hit: hitWithEntities, investigationFields: ['host.name'] })
      );
      expect(lastRow()).toEqual(
        expect.objectContaining({
          ...mockPrevalenceReturnValue.data[0],
          from: expect.any(String),
          to: expect.any(String),
          isPlatinumPlus: false,
          scopeId: SCOPE_ID,
          canUseTimeline: false,
          documentHit: hitWithEntities,
        })
      );
      expect(Date.parse(lastRow().from)).toBeLessThan(Date.parse(lastRow().to));
    });

    it('does not render rows when the fetch errors out', () => {
      (usePrevalence as jest.Mock).mockReturnValue({
        loading: false,
        error: true,
        data: [mockPrevalenceReturnValue.data[0]],
      });
      renderWithCapture();
      expect(mockRowRender).not.toHaveBeenCalled();
    });

    it('resolves the host and user entity identifiers of the document', () => {
      const getEntityIdentifiersFromDocument = jest.fn((definition: string) => ({
        [`${definition}.name`]: `test ${definition}`,
      }));
      (useEntityStoreEuidApi as jest.Mock).mockReturnValue({
        euid: { getEntityIdentifiersFromDocument },
        getBuiltInEntityDefinition: (type: string) => type,
      });

      renderWithCapture();

      expect(getEntityIdentifiersFromDocument).toHaveBeenCalledWith(
        'host',
        hitWithEntities.flattened
      );
      expect(lastRow().documentHostEntityIdentifiers).toEqual({ 'host.name': 'test host' });
      expect(lastRow().documentUserEntityIdentifiers).toEqual({ 'user.name': 'test user' });
      (useEntityStoreEuidApi as jest.Mock).mockReturnValue(null);
    });

    it('leaves the entity identifiers unset when the entity store api is unavailable', () => {
      renderWithCapture();
      expect(lastRow().documentHostEntityIdentifiers).toBeUndefined();
      expect(lastRow().documentUserEntityIdentifiers).toBeUndefined();
    });

    it('persists a valid time range, refetches with it and passes the absolute range to the rows', () => {
      renderWithCapture();

      changeTime({ start: '2024-01-01T00:00:00.000Z', end: '2024-01-02T00:00:00.000Z' });

      expect(mockStorageSet).toHaveBeenCalledWith(FLYOUT_STORAGE_KEYS.PREVALENCE_TIME_RANGE, {
        start: '2024-01-01T00:00:00.000Z',
        end: '2024-01-02T00:00:00.000Z',
      });
      expect(usePrevalence).toHaveBeenLastCalledWith(
        expect.objectContaining({
          interval: { from: '2024-01-01T00:00:00.000Z', to: '2024-01-02T00:00:00.000Z' },
        })
      );
      expect(lastRow().from).toBe('2024-01-01T00:00:00.000Z');
      expect(lastRow().to).toBe('2024-01-02T00:00:00.000Z');
    });

    it('ignores an invalid time range', () => {
      renderWithCapture();

      changeTime({ start: 'now-1d', end: 'now', isInvalid: true });

      expect(mockStorageSet).not.toHaveBeenCalled();
      expect(usePrevalence).toHaveBeenLastCalledWith(
        expect.objectContaining({ interval: { from: 'now-30d', to: 'now' } })
      );
    });

    it('keeps the previous absolute range when the new values cannot be parsed', () => {
      renderWithCapture();
      const { from, to } = lastRow();

      changeTime({ start: 'not-a-date', end: 'also-not-a-date' });

      expect(usePrevalence).toHaveBeenLastCalledWith(
        expect.objectContaining({ interval: { from: 'not-a-date', to: 'also-not-a-date' } })
      );
      expect(lastRow().from).toBe(from);
      expect(lastRow().to).toBe(to);
    });
  });
});
