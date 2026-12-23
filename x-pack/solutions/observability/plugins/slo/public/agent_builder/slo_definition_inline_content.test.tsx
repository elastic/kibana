/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { screen } from '@testing-library/react';
import React from 'react';
import { useGetPreviewData, type UseGetPreviewData } from '../hooks/use_get_preview_data';
import { render } from '../utils/test_helper';
import { buildSloDefinitionAttachment, sloDefinition } from './mocks';
import SloDefinitionInlineContent from './slo_definition_inline_content';

jest.mock('../hooks/use_get_preview_data');
jest.mock('../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      charts: { theme: { useChartsBaseTheme: () => ({}) } },
      uiSettings: { get: () => '0.[00]%' },
    },
  }),
}));
jest.mock('../pages/slo_edit/components/common/data_preview_chart', () => ({
  PreviewChart: () => <div data-test-subj="previewChart" />,
}));

const useGetPreviewDataMock = jest.mocked(useGetPreviewData);

const previewState = (overrides: Partial<UseGetPreviewData>): UseGetPreviewData => ({
  data: undefined,
  isInitialLoading: false,
  isLoading: false,
  isSuccess: false,
  isError: false,
  ...overrides,
});

const renderInlineContent = (attachment = buildSloDefinitionAttachment()) =>
  render(<SloDefinitionInlineContent attachment={attachment} isSidebar={false} />);

describe('SloDefinitionInlineContent', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useGetPreviewDataMock.mockReturnValue(
      previewState({
        isSuccess: true,
        data: { results: [{ date: '2026-12-23T09:00:00.000Z', sliValue: 0.99 }] },
      })
    );
  });

  it('summarizes the definition', () => {
    renderInlineContent();

    const summary = screen.getByTestId('sloDefinitionSummary');
    expect(summary).toHaveTextContent(sloDefinition.description);
    expect(summary).toHaveTextContent('Custom Query');
    expect(summary).toHaveTextContent('99.5%');
    expect(summary).toHaveTextContent('30 days rolling');
    expect(summary).toHaveTextContent('Occurrences');
    expect(summary).toHaveTextContent('checkout');
  });

  it('previews the indicator over the last 24 hours', () => {
    renderInlineContent();

    expect(screen.getByTestId('previewChart')).toBeInTheDocument();
    const [{ indicator, range, isValid }] = useGetPreviewDataMock.mock.calls[0];
    expect(isValid).toBe(true);
    expect(indicator).toEqual(sloDefinition.indicator);
    expect(range.to.getTime() - range.from.getTime()).toBe(24 * 60 * 60 * 1000);
  });

  it('previews each group of a grouped definition', () => {
    renderInlineContent(
      buildSloDefinitionAttachment({
        data: { definition: { ...sloDefinition, groupBy: 'service.name' } },
      })
    );

    expect(useGetPreviewDataMock.mock.calls[0][0].groupBy).toEqual(['service.name']);
  });

  it.each(['*', '', ['*']])('treats a groupBy of %j as no grouping', (groupBy) => {
    renderInlineContent(
      buildSloDefinitionAttachment({ data: { definition: { ...sloDefinition, groupBy } } })
    );

    expect(screen.getByTestId('sloDefinitionSummary')).not.toHaveTextContent('Group by');
    expect(useGetPreviewDataMock.mock.calls[0][0].groupBy).toEqual([]);
  });

  it('shows the slice window and target of a timeslices definition', () => {
    renderInlineContent(
      buildSloDefinitionAttachment({
        data: {
          definition: {
            ...sloDefinition,
            budgetingMethod: 'timeslices',
            objective: { target: 0.99, timesliceTarget: 0.95, timesliceWindow: '5m' },
          },
        },
      })
    );

    expect(screen.getByTestId('sloDefinitionSummary')).toHaveTextContent(
      'Timeslices (5 minutes slices, 95% target)'
    );
  });

  it.each([
    [{ projectRoutings: '_alias:linked' }, '_alias:linked'],
    [{ preventCrossProjectSearch: true }, '_alias:_origin'],
    [undefined, undefined],
  ])('previews the projects selected by the settings %j', (settings, expected) => {
    renderInlineContent(
      buildSloDefinitionAttachment({ data: { definition: { ...sloDefinition, settings } } })
    );

    expect(useGetPreviewDataMock.mock.calls[0][0].projectRoutings).toBe(expected);
  });

  it('reports when the preview cannot be computed', () => {
    useGetPreviewDataMock.mockReturnValue(previewState({ isError: true }));

    renderInlineContent();

    expect(screen.getByTestId('sloDefinitionPreviewChartError')).toBeInTheDocument();
    expect(screen.queryByTestId('previewChart')).not.toBeInTheDocument();
  });

  it('reports when the indicator has no data', () => {
    useGetPreviewDataMock.mockReturnValue(previewState({ isSuccess: true, data: { results: [] } }));

    renderInlineContent();

    expect(screen.getByTestId('sloDefinitionPreviewChartEmpty')).toBeInTheDocument();
  });
});
