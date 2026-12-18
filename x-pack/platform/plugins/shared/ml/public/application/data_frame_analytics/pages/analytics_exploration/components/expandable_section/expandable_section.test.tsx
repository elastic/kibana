/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import { ExpandableSection } from './expandable_section';

jest.mock('../../hooks/use_exploration_url_state', () => ({
  getDefaultExplorationPageUrlState: (overrides?: Record<string, boolean>) => ({
    analysis: false,
    ...overrides,
  }),
  useExplorationUrlState: (overrides?: Record<string, boolean>) => {
    const [state, setState] = useState({ analysis: false, ...overrides });
    return [state, (update: Record<string, boolean>) => setState((s) => ({ ...s, ...update }))];
  },
}));

describe('ExpandableSection', () => {
  const renderSection = () =>
    render(
      <ExpandableSection
        dataTestId="analysis"
        title="Analysis"
        urlStateKey="analysis"
        content={<div data-test-subj="sectionContent">content</div>}
      />
    );

  it('exposes the collapsed state on the toggle button', () => {
    renderSection();

    const toggle = screen.getByTestId('mlDFExpandableSection-analysis-toggle-button');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).not.toHaveAttribute('aria-controls');
    expect(screen.queryByTestId('sectionContent')).not.toBeInTheDocument();
  });

  it('updates aria-expanded and points aria-controls to the content when toggled', () => {
    renderSection();

    const toggle = screen.getByTestId('mlDFExpandableSection-analysis-toggle-button');
    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const content = screen.getByTestId('mlDFExpandableSection-analysis-content');
    expect(toggle.getAttribute('aria-controls')).toBe(content.id);

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).not.toHaveAttribute('aria-controls');
  });
});
