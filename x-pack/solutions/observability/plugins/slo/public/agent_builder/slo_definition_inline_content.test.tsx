/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { screen } from '@testing-library/react';
import React from 'react';
import { buildSlo } from '../data/slo/slo';
import { useGetPreviewData, type UseGetPreviewData } from '../hooks/use_get_preview_data';
import { pluginContextDefaultValue, render } from '../utils/test_helper';
import { buildSloDefinitionAttachment, buildSloDefinitionSaver, sloDefinition } from './mocks';
import SloDefinitionCanvasContent from './slo_definition_canvas_content';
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
const fetchMock = jest.spyOn(pluginContextDefaultValue.sloClient, 'fetch');

const { tags: _tags, ...definitionWithoutTags } = sloDefinition;
const buildProposedChange = (sloId: string) =>
  buildSloDefinitionAttachment({ data: { sloId, definition: definitionWithoutTags } });

const previewState = (overrides: Partial<UseGetPreviewData>): UseGetPreviewData => ({
  data: undefined,
  isInitialLoading: false,
  isLoading: false,
  isSuccess: false,
  isError: false,
  ...overrides,
});

const renderInlineContent = (attachment = buildSloDefinitionAttachment()) =>
  render(
    <SloDefinitionInlineContent
      attachment={attachment}
      isSidebar={false}
      saver={buildSloDefinitionSaver()}
    />
  );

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

  // Each test uses its own SLO id, because the rendered components share a query cache.
  describe('change to an existing SLO', () => {
    const existingSlo = buildSlo({ groupBy: ['service.name'], tags: ['production'] });

    it('shows and previews the stored values the proposal leaves out', async () => {
      fetchMock.mockResolvedValue(existingSlo);

      renderInlineContent(buildProposedChange('stored-values'));

      const summary = await screen.findByTestId('sloDefinitionSummary');
      expect(summary).toHaveTextContent('service.name');
      expect(summary).toHaveTextContent('production');
      expect(useGetPreviewDataMock.mock.calls[0][0].groupBy).toEqual(['service.name']);
      expect(fetchMock).toHaveBeenCalledWith(
        'GET /api/observability/slos/{id} 2023-10-31',
        expect.objectContaining({
          params: expect.objectContaining({ path: { id: 'stored-values' } }),
        })
      );
    });

    it('shows the stored values for a revision of an SLO saved from the card', async () => {
      fetchMock.mockResolvedValue(existingSlo);

      renderInlineContent(
        buildSloDefinitionAttachment({
          origin: 'saved-from-card',
          data: { definition: definitionWithoutTags },
        })
      );

      expect(screen.queryByTestId('sloDefinitionSummary')).not.toBeInTheDocument();
      expect(await screen.findByTestId('sloDefinitionSummary')).toHaveTextContent('production');
    });

    it('shows the stored values in the full definition', async () => {
      fetchMock.mockResolvedValue(existingSlo);

      render(
        <SloDefinitionCanvasContent
          attachment={buildProposedChange('full-definition')}
          isSidebar={false}
          saver={buildSloDefinitionSaver()}
        />
      );

      expect(await screen.findByTestId('sloDefinitionCanvasContent')).toHaveTextContent(
        /"tags": \[\s*"production"\s*\]/
      );
    });

    it('does not show the proposal before the existing SLO is loaded', () => {
      fetchMock.mockReturnValue(new Promise(() => {}));

      renderInlineContent(buildProposedChange('loading'));

      expect(screen.getByTestId('sloDefinitionLoading')).toBeInTheDocument();
      expect(screen.queryByTestId('sloDefinitionSummary')).not.toBeInTheDocument();
    });

    it('warns when the existing SLO cannot be loaded', async () => {
      fetchMock.mockRejectedValue(new Error('not found'));

      renderInlineContent(buildProposedChange('missing'));

      expect(await screen.findByTestId('sloDefinitionExistingSloError')).toBeInTheDocument();
      expect(screen.getByTestId('sloDefinitionSummary')).toBeInTheDocument();
    });
  });

  it.each([
    ['inline', SloDefinitionInlineContent],
    ['canvas', SloDefinitionCanvasContent],
  ])('redraws the header of a saved attachment from the %s content', (_, Content) => {
    const registerActionButtons = jest.fn();

    render(
      <Content
        attachment={buildSloDefinitionAttachment()}
        isSidebar={false}
        saver={buildSloDefinitionSaver({ isSaved: () => true })}
        registerActionButtons={registerActionButtons}
      />
    );

    expect(registerActionButtons).toHaveBeenCalledWith([]);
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
