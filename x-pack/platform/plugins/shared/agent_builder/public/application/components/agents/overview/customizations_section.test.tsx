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
import { CustomizationsSection } from './customizations_section';
import type { CustomizationsSectionProps } from './customizations_section';

const renderSection = (props: Partial<CustomizationsSectionProps> = {}) =>
  render(
    <CustomizationsSection
      currentInstructions=""
      showWorkflowSection
      workflowIds={[]}
      postExecutionWorkflowIds={[]}
      canEditAgent
      onOpenEditFlyout={jest.fn()}
      {...props}
    />
  );

describe('CustomizationsSection', () => {
  it('says no instructions are set and opens the flyout from the card', async () => {
    const onOpenEditFlyout = jest.fn();

    renderSection({ onOpenEditFlyout });

    expect(screen.getByTestId('agentOverviewInstructions')).toHaveTextContent(
      'No custom instructions are set'
    );
    await userEvent.click(screen.getByTestId('agentOverviewInstructionsCard'));
    expect(onOpenEditFlyout).toHaveBeenCalledTimes(1);
  });

  it('shows the instructions text when set', () => {
    renderSection({ currentInstructions: 'Be concise.' });

    expect(screen.getByTestId('agentOverviewInstructions')).toHaveTextContent('Be concise.');
  });

  it('shows workflow counts only when the workflows UI is enabled', () => {
    const { rerender } = renderSection({
      workflowIds: ['a', 'b'],
      postExecutionWorkflowIds: ['c'],
    });

    expect(screen.getByTestId('agentOverviewPreExecutionWorkflowsCount')).toHaveTextContent('2');
    expect(screen.getByTestId('agentOverviewPostExecutionWorkflowsCount')).toHaveTextContent('1');

    rerender(
      <CustomizationsSection
        currentInstructions=""
        showWorkflowSection={false}
        workflowIds={['a', 'b']}
        postExecutionWorkflowIds={['c']}
        canEditAgent
        onOpenEditFlyout={jest.fn()}
      />
    );

    expect(screen.queryByTestId('agentOverviewPreExecutionWorkflowsCard')).not.toBeInTheDocument();
  });

  it('renders no buttons when the agent is read-only', () => {
    renderSection({ canEditAgent: false });

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
