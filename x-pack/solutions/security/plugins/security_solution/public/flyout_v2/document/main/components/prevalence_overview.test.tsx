/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { buildDataTableRecord, type EsHitRecord } from '@kbn/discover-utils';
import { TestProviders } from '../../../../common/mock';
import {
  SUMMARY_ROW_TEXT_TEST_ID,
  SUMMARY_ROW_VALUE_TEST_ID,
  PREVALENCE_TEST_ID,
} from './test_ids';
import { PrevalenceOverview } from './prevalence_overview';
import {
  EXPANDABLE_PANEL_HEADER_RIGHT_SECTION_TEST_ID,
  EXPANDABLE_PANEL_HEADER_TITLE_ICON_TEST_ID,
  EXPANDABLE_PANEL_HEADER_TITLE_LINK_TEST_ID,
  EXPANDABLE_PANEL_HEADER_TITLE_TEXT_TEST_ID,
  EXPANDABLE_PANEL_LOADING_TEST_ID,
  EXPANDABLE_PANEL_TOGGLE_ICON_TEST_ID,
} from '../../../shared/components/test_ids';
import { usePrevalence } from '../../tools/prevalence/hooks/use_prevalence';
import { useKibana } from '../../../../common/lib/kibana';
import { mockSearchHit } from '../../../../flyout/document_details/shared/mocks/mock_search_hit';

jest.mock('../../tools/prevalence/hooks/use_prevalence');
jest.mock('../../../../common/lib/kibana');

const mockNavigateToLeftPanel = jest.fn();
const mockUiSettingsGet = jest.fn();
let mockServerless: unknown;

const TOGGLE_ICON_TEST_ID = EXPANDABLE_PANEL_TOGGLE_ICON_TEST_ID(PREVALENCE_TEST_ID);
const TITLE_LINK_TEST_ID = EXPANDABLE_PANEL_HEADER_TITLE_LINK_TEST_ID(PREVALENCE_TEST_ID);
const TITLE_ICON_TEST_ID = EXPANDABLE_PANEL_HEADER_TITLE_ICON_TEST_ID(PREVALENCE_TEST_ID);
const TITLE_TEXT_TEST_ID = EXPANDABLE_PANEL_HEADER_TITLE_TEXT_TEST_ID(PREVALENCE_TEST_ID);
const RIGHT_SECTION_TEXT_TEST_ID =
  EXPANDABLE_PANEL_HEADER_RIGHT_SECTION_TEST_ID(PREVALENCE_TEST_ID);

const NO_DATA_MESSAGE = 'No prevalence data available.';

const renderPrevalenceOverview = (
  searchHit: EsHitRecord = mockSearchHit as EsHitRecord,
  onShowPrevalence?: () => void,
  showIcon?: boolean
) => {
  const goToPrevalence = onShowPrevalence || mockNavigateToLeftPanel;
  return render(
    <TestProviders>
      <PrevalenceOverview
        hit={buildDataTableRecord(searchHit)}
        investigationFields={[]}
        onShowPrevalenceDetails={goToPrevalence}
        showIcon={showIcon}
      />
    </TestProviders>
  );
};

describe('<PrevalenceOverview />', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (usePrevalence as jest.Mock).mockReturnValue({
      loading: false,
      error: false,
      data: [],
    });
    mockServerless = undefined;
    (useKibana as jest.Mock).mockImplementation(() => ({
      services: {
        storage: {
          get: () => undefined,
        },
        uiSettings: {
          get: mockUiSettingsGet,
        },
        serverless: mockServerless,
      },
    }));
    mockUiSettingsGet.mockReturnValue(true);
  });

  it('should render wrapper component', () => {
    const { getByTestId, queryByTestId } = renderPrevalenceOverview();
    expect(queryByTestId(TOGGLE_ICON_TEST_ID)).not.toBeInTheDocument();
    expect(getByTestId(TITLE_LINK_TEST_ID)).toBeInTheDocument();
    expect(getByTestId(TITLE_LINK_TEST_ID)).toHaveTextContent('Prevalence');
    expect(getByTestId(TITLE_ICON_TEST_ID)).toBeInTheDocument();
    expect(queryByTestId(TITLE_TEXT_TEST_ID)).not.toBeInTheDocument();
  });

  it('should show default time range badge', () => {
    const { getByTestId } = renderPrevalenceOverview();

    expect(getByTestId(RIGHT_SECTION_TEXT_TEST_ID)).toHaveTextContent('Time range applied');
  });

  it('should show custom time range badge', () => {
    (useKibana as jest.Mock).mockReturnValue({
      services: {
        storage: {
          get: () => ({ from: 'now-7d', to: 'now-3d' }),
        },
        uiSettings: {
          get: mockUiSettingsGet,
        },
      },
    });

    const { getByTestId } = renderPrevalenceOverview();

    expect(getByTestId(RIGHT_SECTION_TEXT_TEST_ID)).toHaveTextContent('Custom time range applied');
  });

  it('should show badge for excluded cold and frozen tiers', () => {
    const { getByTestId } = renderPrevalenceOverview();

    expect(getByTestId(RIGHT_SECTION_TEXT_TEST_ID)).toHaveTextContent('Cold/Frozen tiers off');
  });

  it('should show badge for included cold and frozen tiers', () => {
    mockUiSettingsGet.mockReturnValue(false);

    const { getByTestId } = renderPrevalenceOverview();

    expect(getByTestId(RIGHT_SECTION_TEXT_TEST_ID)).toHaveTextContent('Cold/Frozen tiers on');
  });

  it('should not show cold and frozen tiers badge in serverless and still show time range badge', () => {
    mockServerless = {};

    const { getByTestId } = renderPrevalenceOverview();

    expect(getByTestId(RIGHT_SECTION_TEXT_TEST_ID)).not.toHaveTextContent('Cold/Frozen tiers');
    expect(getByTestId(RIGHT_SECTION_TEXT_TEST_ID)).toHaveTextContent('Time range applied');
  });

  it('should render link without icon if showIcon is false', () => {
    const { getByTestId, queryByTestId } = renderPrevalenceOverview(
      mockSearchHit as EsHitRecord,
      undefined,
      false
    );
    expect(getByTestId(TITLE_LINK_TEST_ID)).toBeInTheDocument();
    expect(queryByTestId(TITLE_ICON_TEST_ID)).not.toBeInTheDocument();
  });

  it('should render loading', () => {
    (usePrevalence as jest.Mock).mockReturnValue({
      loading: true,
      error: false,
      data: [],
    });

    const { getByTestId, queryByText } = renderPrevalenceOverview();

    expect(getByTestId(EXPANDABLE_PANEL_LOADING_TEST_ID(PREVALENCE_TEST_ID))).toBeInTheDocument();
    expect(queryByText(NO_DATA_MESSAGE)).not.toBeInTheDocument();
  });

  it('should render no-data message', () => {
    (usePrevalence as jest.Mock).mockReturnValue({
      loading: false,
      error: false,
      data: [],
    });

    const { getByText } = renderPrevalenceOverview();
    expect(getByText(NO_DATA_MESSAGE)).toBeInTheDocument();
  });

  it('should render only data with prevalence less than 10%', () => {
    const field1 = 'field1';
    const field2 = 'field2';
    const field3 = 'field3';
    (usePrevalence as jest.Mock).mockReturnValue({
      loading: false,
      error: false,
      data: [
        {
          field: field1,
          values: ['value1'],
          alertCount: 1,
          docCount: 1,
          hostPrevalence: 0.05,
          userPrevalence: 0.1,
        },
        {
          field: field2,
          values: ['value2', 'value22'],
          alertCount: 1,
          docCount: 1,
          hostPrevalence: 0.06,
          userPrevalence: 0.2,
        },
        {
          field: field3,
          values: ['value3'],
          alertCount: 1,
          docCount: 1,
          hostPrevalence: 0.5,
          userPrevalence: 0.05,
        },
      ],
    });

    const { queryByTestId, getByTestId, queryByText } = renderPrevalenceOverview();

    expect(getByTestId(TITLE_LINK_TEST_ID)).toHaveTextContent('Prevalence');

    const textDataTestSubj1 = SUMMARY_ROW_TEXT_TEST_ID(`${PREVALENCE_TEST_ID}${field1}`);
    const valueDataTestSubj1 = SUMMARY_ROW_VALUE_TEST_ID(`${PREVALENCE_TEST_ID}${field1}`);
    expect(getByTestId(textDataTestSubj1)).toHaveTextContent('field1, value1');
    expect(getByTestId(valueDataTestSubj1)).toHaveTextContent('Uncommon');

    const textDataTestSubj2 = SUMMARY_ROW_TEXT_TEST_ID(`${PREVALENCE_TEST_ID}${field2}`);
    const valueDataTestSubj2 = SUMMARY_ROW_VALUE_TEST_ID(`${PREVALENCE_TEST_ID}${field2}`);
    expect(getByTestId(textDataTestSubj2)).toHaveTextContent('field2, value2');
    expect(getByTestId(valueDataTestSubj2)).toHaveTextContent('Uncommon');

    const textDataTestSubj3 = SUMMARY_ROW_TEXT_TEST_ID(`${PREVALENCE_TEST_ID}${field3}`);
    const valueDataTestSubj3 = SUMMARY_ROW_VALUE_TEST_ID(`${PREVALENCE_TEST_ID}${field3}`);
    expect(queryByTestId(textDataTestSubj3)).not.toBeInTheDocument();
    expect(queryByTestId(valueDataTestSubj3)).not.toBeInTheDocument();

    expect(queryByText(NO_DATA_MESSAGE)).not.toBeInTheDocument();
  });

  it('should navigate to left section Insights tab when clicking on button', () => {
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

    const { getByTestId } = renderPrevalenceOverview();

    getByTestId(TITLE_LINK_TEST_ID).click();
    expect(mockNavigateToLeftPanel).toHaveBeenCalled();
  });

  it('should use default interval values to fetch prevalence data', () => {
    renderPrevalenceOverview();

    expect(usePrevalence).toHaveBeenCalledWith(
      expect.objectContaining({
        interval: { from: 'now-30d', to: 'now' },
      })
    );
  });

  it('should use values from local storage to fetch prevalence data', () => {
    (useKibana as jest.Mock).mockReturnValue({
      services: {
        storage: {
          get: () => ({ start: 'now-7d', end: 'now-3d' }),
        },
        uiSettings: {
          get: mockUiSettingsGet,
        },
      },
    });

    renderPrevalenceOverview();

    expect(usePrevalence).toHaveBeenCalledWith(
      expect.objectContaining({
        interval: { from: 'now-7d', to: 'now-3d' },
      })
    );
  });

  it('should fetch prevalence data when the investigation fields are resolved', () => {
    renderPrevalenceOverview();

    expect(usePrevalence).toHaveBeenCalledWith(expect.objectContaining({ enabled: true }));
  });

  it('should wait for the investigation fields before fetching prevalence data', () => {
    render(
      <TestProviders>
        <PrevalenceOverview
          hit={buildDataTableRecord(mockSearchHit as EsHitRecord)}
          investigationFields={[]}
          isLoadingInvestigationFields
          onShowPrevalenceDetails={mockNavigateToLeftPanel}
        />
      </TestProviders>
    );

    expect(usePrevalence).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
  });
});
