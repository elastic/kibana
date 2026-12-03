/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ApprovedToolsControl, APPROVED_TOOLS_TEST_IDS as IDS } from './approved_tools_control';

const base = {
  toolsSeen: ['claude_code', 'cursor'],
  domainsSeen: ['example.org', 'example.net'],
  onSetUp: jest.fn(),
  onTurnOn: jest.fn(),
  onToggleTool: jest.fn(),
  onToggleDomain: jest.fn(),
};

describe('ApprovedToolsControl', () => {
  beforeEach(() => jest.clearAllMocks());

  it('says "Approved tools not set" until someone sets it up, with one button', () => {
    render(<ApprovedToolsControl {...base} lists={undefined} />);
    expect(screen.getByTestId(IDS.notSet)).toHaveTextContent('Approved tools not set');
    expect(screen.queryByTestId(IDS.toolSwitch('cursor'))).toBeNull();
    fireEvent.click(screen.getByTestId(IDS.setUp));
    expect(base.onSetUp).toHaveBeenCalledTimes(1);
  });

  it('shows a switch for each tool and domain seen, and reports a switch', () => {
    render(
      <ApprovedToolsControl
        {...base}
        lists={{ tools: new Set(['claude_code']), domains: new Set(['example.org']) }}
      />
    );
    expect(screen.getByTestId(IDS.toolSwitch('claude_code'))).toBeChecked();
    expect(screen.getByTestId(IDS.toolSwitch('cursor'))).not.toBeChecked();
    expect(screen.getByTestId(IDS.domainSwitch('example.net'))).not.toBeChecked();
    fireEvent.click(screen.getByTestId(IDS.toolSwitch('cursor')));
    expect(base.onToggleTool).toHaveBeenCalledWith('cursor', true);
    fireEvent.click(screen.getByTestId(IDS.domainSwitch('example.org')));
    expect(base.onToggleDomain).toHaveBeenCalledWith('example.org', false);
  });

  it('offers to turn the rules on while they are off, and not once they are on', () => {
    const lists = { tools: new Set(['claude_code']), domains: new Set(['example.org']) };
    const { rerender } = render(
      <ApprovedToolsControl {...base} lists={{ ...lists, alertsOn: false }} />
    );
    fireEvent.click(screen.getByTestId(IDS.turnOn));
    expect(base.onTurnOn).toHaveBeenCalledTimes(1);
    rerender(<ApprovedToolsControl {...base} lists={{ ...lists, alertsOn: true }} />);
    expect(screen.queryByTestId(IDS.turnOn)).toBeNull();
  });
});
