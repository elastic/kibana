/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderWithI18n } from '@kbn/test-jest-helpers';

import type { Agent } from '../../../../types';
import { useStartServices } from '../../../../hooks';

import { AgentDetailsJsonFlyout } from './agent_details_json_flyout';

jest.mock('../../../../hooks');

const mockUseStartServices = useStartServices as jest.Mock;

describe('AgentDetailsJsonFlyout', () => {
  const agent: Agent = {
    id: '123',
    packages: [],
    type: 'PERMANENT',
    active: true,
    enrolled_at: `${Date.now()}`,
    user_provided_metadata: {},
    local_metadata: {},
  };

  beforeEach(() => {
    mockUseStartServices.mockReturnValue({
      docLinks: {
        links: {
          fleet: {
            troubleshooting: 'https://elastic.co',
            edotCollectorTroubleshooting: 'https://elastic.co/edot',
          },
        },
      },
    });
  });

  const renderComponent = (overrides: Partial<Agent> = {}) => {
    return renderWithI18n(
      <AgentDetailsJsonFlyout agent={{ ...agent, ...overrides }} onClose={jest.fn()} />
    );
  };

  it('renders a title with the agent id if host name is not defined', () => {
    const result = renderComponent();
    expect(result.getByText("'123' agent details")).toBeInTheDocument();
  });

  it('renders a title with the agent host name if defined', () => {
    agent.local_metadata = {
      host: {
        hostname: '456',
      },
    };
    const result = renderComponent();
    expect(result.getByText("'456' agent details")).toBeInTheDocument();
  });

  it('renders collector wording for an OpAMP collector', () => {
    const result = renderComponent({
      type: 'OPAMP',
      local_metadata: { host: { hostname: '456' } },
    });
    expect(result.getByText("'456' collector details")).toBeInTheDocument();
    expect(result.queryByText(/agent details/)).not.toBeInTheDocument();
    expect(result.getByText(/raw collector data tracked by Fleet/)).toBeInTheDocument();
    expect(result.getByText(/troubleshooting the OpenTelemetry collector/)).toBeInTheDocument();
    expect(result.queryByText(/Elastic Agent/)).not.toBeInTheDocument();
    expect(result.getByRole('link')).toHaveAttribute('href', 'https://elastic.co/edot');
  });

  it('renders agent wording for a regular agent', () => {
    const result = renderComponent({ local_metadata: { host: { hostname: '456' } } });
    expect(result.getByText("'456' agent details")).toBeInTheDocument();
    expect(result.getByText(/raw agent data tracked by Fleet/)).toBeInTheDocument();
    expect(result.getByText(/troubleshooting Elastic Agent/)).toBeInTheDocument();
    expect(result.getByRole('link')).toHaveAttribute('href', 'https://elastic.co');
  });

  it.each([
    ['PERMANENT', 'agent'],
    ['OPAMP', 'collector'],
  ] as const)('downloads a %s as <name>-%s-details.json', (type, kind) => {
    const result = renderComponent({ type, local_metadata: { host: { hostname: '456' } } });
    const anchorMocked = { href: '', click: jest.fn(), download: '' } as any;
    jest.spyOn(document, 'createElement').mockReturnValueOnce(anchorMocked);

    result.getByRole('button', { name: 'Download JSON' }).click();
    expect(anchorMocked.download).toBe(`456-${kind}-details.json`);
    expect(anchorMocked.click).toHaveBeenCalled();
  });

  it('does not add a link to the page after clicking Download', () => {
    const result = renderComponent();
    const downloadButton = result.getByRole('button', { name: 'Download JSON' });
    const anchorMocked = {
      href: '',
      click: jest.fn(),
      download: '',
      setAttribute: jest.fn(),
    } as any;
    const createElementSpyOn = jest
      .spyOn(document, 'createElement')
      .mockReturnValueOnce(anchorMocked);

    downloadButton.click();
    expect(createElementSpyOn).toHaveBeenCalledWith('a');
    expect(result.queryAllByRole('link')).toHaveLength(1); // The only link is the one from the flyout's description.
    expect(result.getByRole('link')).toHaveAttribute('href', 'https://elastic.co');
  });
});
