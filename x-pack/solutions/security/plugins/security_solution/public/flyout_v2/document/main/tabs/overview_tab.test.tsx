/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import type { DataTableRecord } from '@kbn/discover-utils';
import type { CellActionRenderer } from '../../../shared/components/cell_actions';
import { OverviewTab } from './overview_tab';

const mockSectionProps: Record<string, Record<string, unknown>> = {};
// A function declaration, so the hoisted jest.mock factories below can use it.
function mockSection(name: string) {
  return (props: Record<string, unknown>): JSX.Element => {
    mockSectionProps[name] = props;
    return <div data-test-subj={`mock${name}`} />;
  };
}

jest.mock('../components/ai_summary_section', () => ({
  AISummarySection: mockSection('AISummarySection'),
}));
jest.mock('../components/about_section', () => ({
  AboutSection: mockSection('AboutSection'),
}));
jest.mock('../components/investigation_section', () => ({
  InvestigationSection: mockSection('InvestigationSection'),
}));
jest.mock('../components/visualizations_section', () => ({
  VisualizationsSection: mockSection('VisualizationsSection'),
}));
jest.mock('../components/insights_section', () => ({
  InsightsSection: mockSection('InsightsSection'),
}));
jest.mock('../components/response_section', () => ({
  ResponseSection: mockSection('ResponseSection'),
}));

const hit = { id: 'doc-1', raw: {}, flattened: {} } as DataTableRecord;
const renderCellActions = jest.fn() as unknown as CellActionRenderer;
const onAlertUpdated = jest.fn();

describe('OverviewTab', () => {
  it('renders every section in order and forwards the props each one needs', () => {
    const { container } = render(
      <OverviewTab
        hit={hit}
        renderCellActions={renderCellActions}
        onAlertUpdated={onAlertUpdated}
      />
    );

    const sections = Array.from(container.querySelectorAll('[data-test-subj^="mock"]')).map((el) =>
      el.getAttribute('data-test-subj')
    );
    expect(sections).toEqual([
      'mockAISummarySection',
      'mockAboutSection',
      'mockInvestigationSection',
      'mockVisualizationsSection',
      'mockInsightsSection',
      'mockResponseSection',
    ]);

    expect(mockSectionProps.AISummarySection).toEqual({ hit });
    expect(mockSectionProps.AboutSection).toEqual({ hit });
    expect(mockSectionProps.InvestigationSection).toEqual({ hit, renderCellActions });
    expect(mockSectionProps.VisualizationsSection).toEqual({
      hit,
      renderCellActions,
      onAlertUpdated,
    });
    expect(mockSectionProps.InsightsSection).toEqual({ hit, renderCellActions, onAlertUpdated });
    expect(mockSectionProps.ResponseSection).toEqual({ hit });
    expect(screen.getByTestId('mockResponseSection')).toBeInTheDocument();
  });
});
