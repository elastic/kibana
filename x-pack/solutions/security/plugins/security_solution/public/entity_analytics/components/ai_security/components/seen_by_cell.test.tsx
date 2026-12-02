/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { AgentSources, SeenByCell } from './seen_by_cell';
import type { AgentInventoryRow } from '../types';

jest.mock('../hooks/use_source_packages', () => ({
  useSourcePackages: () => new Map(),
}));

describe('SeenByCell', () => {
  it('shows each source once, as a badge with its integration icon and name', () => {
    const row = {
      dataSources: [
        'endpoint-agent_activity',
        'endpoint-process',
        'claude_code-telemetry',
        'cursor',
      ],
    } as unknown as AgentInventoryRow;
    render(<SeenByCell row={row} />);
    expect(screen.getByTestId('aiSecuritySourceBadge-endpoint')).toHaveTextContent(
      'Elastic Defend'
    );
    expect(screen.getByTestId('aiSecuritySourceBadge-claude_code')).toHaveTextContent(
      'Claude Code'
    );
    expect(screen.getByTestId('aiSecuritySourceBadge-cursor')).toHaveTextContent('Cursor');
    expect(screen.getAllByTestId(/aiSecuritySourceBadge-/)).toHaveLength(3);
  });

  it('keeps the name in the badge where there is room', () => {
    render(<AgentSources dataSources={['endpoint-process']} />);
    expect(screen.getByTestId('aiSecuritySourceBadge-endpoint')).toHaveTextContent(
      'Elastic Defend'
    );
  });

  it('shows a dash for a source it does not know', () => {
    render(<AgentSources dataSources={['something-else']} />);
    expect(screen.getByText('-')).toBeInTheDocument();
  });
});
