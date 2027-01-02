/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { EuiProvider } from '@elastic/eui';
import { ContextSection } from './context_section';
import type { ContextSectionProps } from './context_section';

jest.mock('../../../hooks/use_is_context_engine_enabled', () => ({
  useIsContextEngineEnabled: () => mockIsContextEngineEnabled,
}));
jest.mock('../../../hooks/ai_indices/use_agent_ai_indices_by_id', () => ({
  useAgentAiIndicesById: () => ({
    aiIndices: mockAgentAiIndices,
    warnings: mockWarnings,
    isLoading: mockIsLoading,
    error: undefined,
  }),
}));

let mockIsContextEngineEnabled = true;
let mockAgentAiIndices: Array<{ id: string; is_default: boolean }> = [];
let mockWarnings: Array<{ message: string; agent_type?: string }> | undefined;
let mockIsLoading = false;

const renderSection = (props: Partial<ContextSectionProps> = {}) =>
  render(
    <EuiProvider>
      <IntlProvider locale="en">
        <ContextSection agentId="my-agent" canEditAgent onOpenEditFlyout={jest.fn()} {...props} />
      </IntlProvider>
    </EuiProvider>
  );

describe('ContextSection', () => {
  beforeEach(() => {
    mockIsContextEngineEnabled = true;
    mockAgentAiIndices = [];
    mockWarnings = undefined;
    mockIsLoading = false;
  });

  it('renders nothing when the Context Engine is off', () => {
    mockIsContextEngineEnabled = false;

    renderSection();

    expect(screen.queryByTestId('agentOverviewAiIndicesCard')).not.toBeInTheDocument();
  });

  it('counts the defaults and the assigned indices the hook returns', () => {
    mockAgentAiIndices = [
      { id: 'sig-events', is_default: true },
      { id: 'sales', is_default: false },
    ];

    renderSection();

    expect(screen.getByTestId('agentOverviewAiIndicesCount')).toHaveTextContent('2');
  });

  it('shows a spinner instead of a count while loading', () => {
    mockIsLoading = true;

    const { container } = renderSection();

    expect(screen.queryByTestId('agentOverviewAiIndicesCount')).not.toBeInTheDocument();
    expect(container.querySelector('.euiLoadingSpinner')).toBeTruthy();
  });

  it('opens the edit flyout when the card is clicked', async () => {
    const onOpenEditFlyout = jest.fn();

    renderSection({ onOpenEditFlyout });

    await userEvent.click(screen.getByTestId('agentOverviewAiIndicesCard'));

    expect(onOpenEditFlyout).toHaveBeenCalledTimes(1);
  });

  it('renders a locked, non-interactive card when the agent is read-only', () => {
    renderSection({ canEditAgent: false });

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(
      screen.getByTestId('agentOverviewAiIndicesCard').querySelector('[data-euiicon-type="lock"]')
    ).toBeTruthy();
  });

  it('shows the warnings panel above the card', () => {
    mockWarnings = [{ message: 'Index missing', agent_type: 'security' }];

    renderSection();

    expect(screen.getByTestId('agentOverviewAiIndicesWarnings')).toBeInTheDocument();
  });
});
