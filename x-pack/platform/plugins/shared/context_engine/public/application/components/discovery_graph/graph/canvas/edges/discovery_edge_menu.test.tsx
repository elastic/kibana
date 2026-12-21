/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import type { DiscoveryEdgeLink } from '../../../types';
import { DiscoveryEdgeMenu, type DiscoveryEdgeMenuProps } from './discovery_edge_menu';

const euiWrapper = ({ children }: { children: React.ReactNode }) => (
  <EuiProvider>
    <I18nProvider>{children}</I18nProvider>
  </EuiProvider>
);

const makeLink = ({
  label,
  typeLabel,
  groupId,
  kiNodeId,
}: {
  label: string;
  typeLabel: string;
  groupId: 'fact' | 'entity';
  kiNodeId: string;
}): DiscoveryEdgeLink => ({
  label,
  typeLabel,
  groupId,
  relation: 'relates_to',
  destination: { focusId: 'focus', kiNodeId },
});

const defaultProps = (): DiscoveryEdgeMenuProps => ({
  links: [
    makeLink({ label: 'Alpha', typeLabel: 'Query', groupId: 'fact', kiNodeId: 'ki:alpha' }),
    makeLink({ label: 'Beta', typeLabel: 'User', groupId: 'entity', kiNodeId: 'ki:beta' }),
  ],
  anchor: { x: 12, y: 34 },
  isTruncated: false,
  onSelect: jest.fn(),
  onClose: jest.fn(),
});

const renderMenu = (overrides: Partial<DiscoveryEdgeMenuProps> = {}) => {
  const props = { ...defaultProps(), ...overrides };
  render(<DiscoveryEdgeMenu {...props} />, { wrapper: euiWrapper });
  return props;
};

const waitForMenu = async (): Promise<void> => {
  await waitFor(() => {
    expect(screen.getByTestId('contextDiscoveryGraphEdgeMenu')).toBeInTheDocument();
  });
  await waitFor(() => {
    expect(screen.getAllByRole('option').length).toBeGreaterThan(0);
  });
};

const getRowTestSubjInOrder = (): string[] =>
  screen.getAllByRole('option').map((row) => row.getAttribute('data-test-subj') ?? '');

describe('DiscoveryEdgeMenu', () => {
  it('shows the truncated footer only when isTruncated is true', async () => {
    const { rerender } = render(<DiscoveryEdgeMenu {...defaultProps()} />, {
      wrapper: euiWrapper,
    });

    await waitForMenu();
    expect(
      screen.queryByTestId('contextDiscoveryGraphEdgeMenuTruncatedFooter')
    ).not.toBeInTheDocument();

    rerender(<DiscoveryEdgeMenu {...defaultProps()} isTruncated />);
    await waitFor(() => {
      expect(
        screen.getByTestId('contextDiscoveryGraphEdgeMenuTruncatedFooter')
      ).toBeInTheDocument();
    });
  });

  it('lists rows sorted by group, type label, and title regardless of input order', async () => {
    const entityA = makeLink({
      label: 'Entity doc',
      typeLabel: 'User',
      groupId: 'entity',
      kiNodeId: 'ki:entity',
    });
    const factZ = makeLink({
      label: 'Fact doc',
      typeLabel: 'Query',
      groupId: 'fact',
      kiNodeId: 'ki:fact',
    });
    const factPolicy = makeLink({
      label: 'Same group',
      typeLabel: 'Policy',
      groupId: 'fact',
      kiNodeId: 'ki:policy',
    });
    const factQueryB = makeLink({
      label: 'B title',
      typeLabel: 'Query',
      groupId: 'fact',
      kiNodeId: 'ki:query-b',
    });
    const factQueryA = makeLink({
      label: 'A title',
      typeLabel: 'Query',
      groupId: 'fact',
      kiNodeId: 'ki:query-a',
    });

    renderMenu({
      links: [entityA, factQueryB, factZ, factQueryA, factPolicy],
    });

    await waitForMenu();

    expect(getRowTestSubjInOrder()).toEqual([
      'contextDiscoveryGraphEdgeMenuRow-ki:policy',
      'contextDiscoveryGraphEdgeMenuRow-ki:query-a',
      'contextDiscoveryGraphEdgeMenuRow-ki:query-b',
      'contextDiscoveryGraphEdgeMenuRow-ki:fact',
      'contextDiscoveryGraphEdgeMenuRow-ki:entity',
    ]);
  });

  it('calls onSelect with the chosen row destination', async () => {
    const destination = {
      focusId: 'type:query',
      kiNodeId: 'ki:chosen',
    };
    const user = userEvent.setup();
    const props = renderMenu({
      links: [
        {
          ...makeLink({
            label: 'Chosen',
            typeLabel: 'Query',
            groupId: 'fact',
            kiNodeId: destination.kiNodeId,
          }),
          destination,
        },
      ],
    });

    await waitForMenu();

    await user.click(screen.getByTestId('contextDiscoveryGraphEdgeMenuRow-ki:chosen'));

    expect(props.onSelect).toHaveBeenCalledWith(destination);
  });

  it('shows the relation before the type name on each row', async () => {
    renderMenu({
      links: [
        {
          ...makeLink({
            label: 'Alpha',
            typeLabel: 'known issue',
            groupId: 'fact',
            kiNodeId: 'ki:alpha',
          }),
          relation: 'about',
        },
      ],
    });

    await waitForMenu();

    expect(screen.getByText('About · Known issue')).toBeInTheDocument();
  });

  it('shows search only when there are more than eight links', async () => {
    const eightLinks = Array.from({ length: 8 }, (_, index) =>
      makeLink({
        label: `Doc ${index}`,
        typeLabel: 'Query',
        groupId: 'fact',
        kiNodeId: `ki:${index}`,
      })
    );

    const { unmount } = render(<DiscoveryEdgeMenu {...defaultProps()} links={eightLinks} />, {
      wrapper: euiWrapper,
    });

    await waitForMenu();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    unmount();

    const nineLinks = [
      ...eightLinks,
      makeLink({
        label: 'Extra',
        typeLabel: 'Query',
        groupId: 'fact',
        kiNodeId: 'ki:extra',
      }),
    ];

    renderMenu({ links: nineLinks });
    await waitFor(() => {
      expect(screen.getByRole('searchbox')).toBeInTheDocument();
    });
  });
});
