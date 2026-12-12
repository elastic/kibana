/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Mock } from 'vitest';
import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithTestingProviders } from '../../../common/mock';
import { DateRangeFilter } from './date_range_filter';
import { ALL_CASES_FROM_DATE, DEFAULT_FILTER_OPTIONS } from '../../../containers/constants';
import { useRefreshCases } from '../hooks/use_on_refresh_cases';
import { useGetEarliestCase } from '../hooks/use_get_earliest_case';
import { basicCase } from '../../../containers/mock';

vi.mock('../hooks/use_on_refresh_cases');
vi.mock('../hooks/use_get_earliest_case');

const mockRefreshCases = vi.fn();
const mockDeselectCases = vi.fn();
const mockOnFilterOptionsChange = vi.fn();

const defaultProps = {
  filterOptions: DEFAULT_FILTER_OPTIONS,
  onFilterOptionsChange: mockOnFilterOptionsChange,
  isLoading: false,
  deselectCases: mockDeselectCases,
};

const SHOW_DATES_BUTTON_TEST_SUBJ = 'superDatePickerShowDatesButton';
const QUICK_MENU_BUTTON_TEST_SUBJ = 'superDatePickerToggleQuickMenuButton';
const COMMONLY_USED_TODAY_TEST_SUBJ = 'superDatePickerCommonlyUsed_Today';
const REFRESH_BUTTON_TEST_SUBJ = 'superDatePickerApplyTimeButton';

describe('DateRangeFilter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (useRefreshCases as Mock).mockReturnValue(mockRefreshCases);
    (useGetEarliestCase as Mock).mockReturnValue({
      earliestCase: basicCase,
      isLoading: false,
    });
  });

  it('should render with default props', () => {
    renderWithTestingProviders(<DateRangeFilter {...defaultProps} />);
    expect(screen.getByTestId('date-range-filter')).toBeInTheDocument();
    expect(screen.getByTestId(SHOW_DATES_BUTTON_TEST_SUBJ)).toHaveTextContent('Last 30 days');
  });

  it('should call onFilterOptionsChange when time changes', async () => {
    renderWithTestingProviders(<DateRangeFilter {...defaultProps} />);

    const quickMenuButton = screen.getByTestId(QUICK_MENU_BUTTON_TEST_SUBJ);
    await userEvent.click(quickMenuButton);

    const todayButton = screen.getByTestId(COMMONLY_USED_TODAY_TEST_SUBJ);
    await userEvent.click(todayButton);

    expect(mockOnFilterOptionsChange).toHaveBeenCalledWith({
      from: 'now/d',
      to: 'now/d',
    });
  });

  it('should call deselectCases and refreshCases when refresh is triggered', async () => {
    renderWithTestingProviders(<DateRangeFilter {...defaultProps} />);

    const refreshButton = screen.getByTestId(REFRESH_BUTTON_TEST_SUBJ);
    await userEvent.click(refreshButton);

    expect(mockDeselectCases).toHaveBeenCalled();
    expect(mockRefreshCases).toHaveBeenCalled();
  });

  it('should call onFilterOptionsChange with earliest case date when show all cases is clicked', async () => {
    renderWithTestingProviders(<DateRangeFilter {...defaultProps} />);

    const quickMenuButton = screen.getByTestId(QUICK_MENU_BUTTON_TEST_SUBJ);
    await userEvent.click(quickMenuButton);

    expect(screen.getByTestId('show-all-cases-link')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('show-all-cases-link'));

    expect(mockOnFilterOptionsChange).toHaveBeenCalledWith({
      from: basicCase.createdAt,
      to: 'now',
    });
  });

  it('should call onFilterOptionsChange with last 30 days when last 30 days is clicked', async () => {
    renderWithTestingProviders(<DateRangeFilter {...defaultProps} />);

    const quickMenuButton = screen.getByTestId(QUICK_MENU_BUTTON_TEST_SUBJ);
    await userEvent.click(quickMenuButton);

    expect(screen.getByTestId('last-30-days-link')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('last-30-days-link'));

    expect(mockOnFilterOptionsChange).toHaveBeenCalledWith({
      from: 'now-30d',
      to: 'now',
    });
  });

  it.each([
    ['is not available', false],
    ['is still loading', true],
  ])(
    'should use the all-time from date when the earliest case %s and show all cases is clicked',
    async (_, isLoading) => {
      (useGetEarliestCase as Mock).mockReturnValue({
        earliestCase: undefined,
        isLoading,
      });
      renderWithTestingProviders(<DateRangeFilter {...defaultProps} />);

      const quickMenuButton = screen.getByTestId(QUICK_MENU_BUTTON_TEST_SUBJ);
      await userEvent.click(quickMenuButton);

      expect(screen.getByTestId('show-all-cases-link')).toBeInTheDocument();
      await userEvent.click(screen.getByTestId('show-all-cases-link'));
      expect(mockOnFilterOptionsChange).toHaveBeenCalledWith({
        from: ALL_CASES_FROM_DATE,
        to: 'now',
      });
    }
  );
});
