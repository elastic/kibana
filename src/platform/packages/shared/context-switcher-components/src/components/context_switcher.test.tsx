/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { ContextSwitcher } from './context_switcher';
import type { ContextSwitcherProps, SpaceItem } from './types';
import userEvent from '@testing-library/user-event';
import { waitForEuiPopoverClose, waitForEuiPopoverOpen } from '@elastic/eui/es/test/rtl';

const buildSpaces = (): SpaceItem[] => [
  {
    id: 'default',
    name: 'Default',
    solution: 'Security',
    solutionIcon: 'logoSecurity',
    badge: <span data-test-subj="space-badge-default">Security badge</span>,
  },
  {
    id: 'obs',
    name: 'Observability',
    solution: 'Observability',
    solutionIcon: 'logoObservability',
    badge: <span data-test-subj="space-badge-obs">Observability badge</span>,
  },
  { id: 'marketing', name: 'Marketing' },
];

const buildEnvironmentContext = (
  overrides?: Partial<ContextSwitcherProps['environmentContext']>
) => ({
  name: 'My Awesome Project',
  environmentType: 'project' as const,
  submenuItems: [
    {
      id: 'manage',
      label: 'Manage project',
      'data-test-subj': 'contextSwitcherSubmenuItem-manage',
    },
  ],
  submenuFooterAction: [
    {
      id: 'create-project',
      label: 'Create project',
      onClick: jest.fn(),
      'data-test-subj': 'contextSwitcherSubmenuFooterAction-createProject',
    },
  ],
  ...overrides,
});

const buildProps = (overrides?: Partial<ContextSwitcherProps>): ContextSwitcherProps => ({
  spaces: {
    active: buildSpaces()[0],
    items: buildSpaces(),
    onSelect: jest.fn(),
  },
  allowSpaceSolutionVisibility: true,
  ...overrides,
});

describe('ContextSwitcher', () => {
  it('renders the trigger button with the active space name', () => {
    render(<ContextSwitcher {...buildProps()} />);
    const trigger = screen.getByTestId('contextSwitcherTriggerButton');
    expect(trigger).toBeInTheDocument();
    expect(trigger).toHaveAttribute('data-space-name', 'Default');
    expect(screen.getByText('Default')).toBeInTheDocument();
  });

  it('updates the trigger when the active space prop changes', () => {
    const items = buildSpaces();
    const props = buildProps({ spaces: { active: items[0], items, onSelect: jest.fn() } });

    const { rerender } = render(<ContextSwitcher {...props} />);
    expect(screen.getByTestId('contextSwitcherTriggerButton')).toHaveAttribute(
      'data-space-name',
      'Default'
    );

    rerender(<ContextSwitcher {...props} spaces={{ ...props.spaces, active: items[1] }} />);
    expect(screen.getByTestId('contextSwitcherTriggerButton')).toHaveAttribute(
      'data-space-name',
      'Observability'
    );
  });

  it('shows spaces that are provided after the first render', async () => {
    const user = userEvent.setup();
    const items = buildSpaces().slice(0, 1);
    const props = buildProps({ spaces: { active: items[0], items, onSelect: jest.fn() } });

    const { rerender } = render(<ContextSwitcher {...props} />);

    await user.click(screen.getByTestId('contextSwitcherTriggerButton'));
    await waitForEuiPopoverOpen();
    expect(screen.queryByTestId('space-marketing')).not.toBeInTheDocument();

    rerender(<ContextSwitcher {...props} spaces={{ ...props.spaces, items: buildSpaces() }} />);
    expect(await screen.findByTestId('space-marketing')).toBeInTheDocument();
  });

  it('shows the updated environment name when the environmentContext prop changes', () => {
    const items = buildSpaces();
    const props = buildProps({
      spaces: { active: items[0], items, onSelect: jest.fn() },
      environmentContext: buildEnvironmentContext(),
    });

    const { rerender } = render(<ContextSwitcher {...props} />);
    expect(screen.getByTestId('contextSwitcherTriggerButton')).toHaveTextContent(
      'My Awesome Project: Default'
    );

    rerender(
      <ContextSwitcher
        {...props}
        environmentContext={buildEnvironmentContext({ name: 'Renamed Project' })}
      />
    );
    expect(screen.getByTestId('contextSwitcherTriggerButton')).toHaveTextContent(
      'Renamed Project: Default'
    );
  });

  it('opens the popover on trigger click and shows spaces', async () => {
    const user = userEvent.setup();

    render(<ContextSwitcher {...buildProps()} />);

    await user.click(screen.getByTestId('contextSwitcherTriggerButton'));
    await waitForEuiPopoverOpen();
    expect(screen.getByTestId('contextSwitcherPopover')).toBeInTheDocument();
    expect(screen.getByTestId('space-default')).toBeInTheDocument();
    expect(screen.getByTestId('space-obs')).toBeInTheDocument();
    expect(screen.queryByTestId('contextSwitcherSpacesRow')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextSwitcherEnvironmentRow')).not.toBeInTheDocument();
  });

  it('calls onOpen when popover opens', async () => {
    const user = userEvent.setup();
    const onOpen = jest.fn();

    render(<ContextSwitcher {...buildProps({ onOpen })} />);

    await user.click(screen.getByTestId('contextSwitcherTriggerButton'));
    await waitForEuiPopoverOpen();

    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('calls spaces.onSelect and closes popover when a space is selected', async () => {
    const user = userEvent.setup();
    const onSelect = jest.fn();
    const props = buildProps();
    props.spaces.onSelect = onSelect;

    render(<ContextSwitcher {...props} />);

    const trigger = screen.getByTestId('contextSwitcherTriggerButton');
    await user.click(trigger);
    await waitForEuiPopoverOpen();
    expect(trigger).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByTestId('space-obs'));
    expect(onSelect).toHaveBeenCalledWith('obs', expect.any(Object));
    await waitForEuiPopoverClose();
    expect(trigger).toHaveAttribute('aria-pressed', 'false');
  });

  it('keeps popover open for cmd/ctrl click', async () => {
    const user = userEvent.setup();
    const onSelect = jest.fn();
    const props = buildProps();
    props.spaces.onSelect = onSelect;

    render(<ContextSwitcher {...props} />);

    const trigger = screen.getByTestId('contextSwitcherTriggerButton');
    await user.click(trigger);
    await waitForEuiPopoverOpen();

    await user.keyboard('{Meta>}');
    await user.click(screen.getByTestId('space-obs'));
    await user.keyboard('{/Meta}');

    expect(onSelect).toHaveBeenCalledWith('obs', expect.objectContaining({ metaKey: true }));
    expect(trigger).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps popover open for shift click', async () => {
    const user = userEvent.setup();
    const onSelect = jest.fn();
    const props = buildProps();
    props.spaces.onSelect = onSelect;

    render(<ContextSwitcher {...props} />);

    const trigger = screen.getByTestId('contextSwitcherTriggerButton');
    await user.click(trigger);
    await waitForEuiPopoverOpen();

    await user.keyboard('{Shift>}');
    await user.click(screen.getByTestId('space-obs'));
    await user.keyboard('{/Shift}');

    expect(onSelect).toHaveBeenCalledWith('obs', expect.objectContaining({ shiftKey: true }));
    expect(trigger).toHaveAttribute('aria-pressed', 'true');
  });

  it('displays environment label when environmentContext is provided with single space', () => {
    const props = buildProps({ environmentContext: buildEnvironmentContext() });
    props.spaces.items = [buildSpaces()[0]];

    render(<ContextSwitcher {...props} />);

    const trigger = screen.getByTestId('contextSwitcherTriggerButton');
    expect(trigger).toHaveTextContent('My Awesome Project');
    expect(trigger).not.toHaveTextContent('Default');
  });

  it('displays combined label when environmentContext is provided with multiple spaces', () => {
    const props = buildProps({ environmentContext: buildEnvironmentContext() });

    render(<ContextSwitcher {...props} />);

    const trigger = screen.getByTestId('contextSwitcherTriggerButton');
    expect(trigger).toHaveTextContent('My Awesome Project: Default');
    expect(trigger).toHaveAttribute('data-space-name', 'Default');
  });

  it('shows the spaces row, footer links and environment links in the root panel when environmentContext is present', async () => {
    const user = userEvent.setup();
    const props = buildProps({
      environmentContext: buildEnvironmentContext(),
      footerLinks: [{ id: 'connection-details', label: 'Connection details' }],
    });

    render(<ContextSwitcher {...props} />);

    await user.click(screen.getByTestId('contextSwitcherTriggerButton'));
    await waitForEuiPopoverOpen();
    expect(screen.getByTestId('contextSwitcherSpacesRow')).toHaveTextContent('Default');
    expect(screen.getByText('Connection details')).toBeInTheDocument();
    expect(screen.getByTestId('contextSwitcherSubmenuItem-manage')).toBeInTheDocument();
    expect(
      screen.getByTestId('contextSwitcherSubmenuFooterAction-createProject')
    ).toBeInTheDocument();
    // the spaces list is only shown once the spaces row is opened
    expect(screen.queryByTestId('space-default')).not.toBeInTheDocument();
    expect(screen.queryByTestId('space-obs')).not.toBeInTheDocument();
  });

  it('navigates to the spaces panel and back to root', async () => {
    // EuiContextMenu panels keep `pointer-events: none` until their CSS animation ends, which never fires in jsdom.
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const props = buildProps({ environmentContext: buildEnvironmentContext() });

    render(<ContextSwitcher {...props} />);

    await user.click(screen.getByTestId('contextSwitcherTriggerButton'));
    await waitForEuiPopoverOpen();
    await user.click(screen.getByTestId('contextSwitcherSpacesRow'));
    // the back button is rendered by EuiContextMenu as part of the panel title
    expect(await screen.findByTestId('contextMenuPanelTitleButton')).toBeInTheDocument();
    expect(screen.getByTestId('space-default')).toBeInTheDocument();
    expect(screen.getByTestId('space-obs')).toBeInTheDocument();

    // back to root view
    await user.click(screen.getByTestId('contextMenuPanelTitleButton'));
    expect(screen.getByTestId('contextSwitcherSpacesRow')).toBeInTheDocument();
    expect(screen.getByTestId('contextSwitcherSubmenuItem-manage')).toBeInTheDocument();
  });

  it('renders the spaces panel heading without the Manage button inside h2 and keeps the back button label clean', async () => {
    const user = userEvent.setup();
    const onManageClick = jest.fn();
    const props = buildProps({
      environmentContext: buildEnvironmentContext(),
      spaces: {
        active: buildSpaces()[0],
        items: buildSpaces(),
        onSelect: jest.fn(),
        headerAction: {
          id: 'manageSpaces',
          label: 'Manage',
          onClick: onManageClick,
          'data-test-subj': 'manageSpaces',
        },
      },
    });

    render(<ContextSwitcher {...props} />);

    const trigger = screen.getByTestId('contextSwitcherTriggerButton');
    await user.click(trigger);
    await waitForEuiPopoverOpen();
    await user.click(screen.getByTestId('contextSwitcherSpacesRow'));

    const heading = await screen.findByRole('heading', { level: 2 });
    const manageButton = screen.getByTestId('manageSpaces');
    const backButton = screen.getByTestId('contextMenuPanelTitleButton');

    expect(heading).toHaveTextContent('My spaces');
    expect(heading).not.toContainElement(manageButton);
    expect(backButton).toHaveAccessibleName('Close current panel: My spaces');

    await user.click(manageButton);
    expect(onManageClick).toHaveBeenCalledTimes(1);
    await waitForEuiPopoverClose();
    expect(trigger).toHaveAttribute('aria-pressed', 'false');
  });

  it('calls spaces.onSelect and closes the popover when selecting a space from the spaces panel', async () => {
    // EuiContextMenu panels keep `pointer-events: none` until their CSS animation ends, which never fires in jsdom.
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onSelect = jest.fn();
    const props = buildProps({ environmentContext: buildEnvironmentContext() });
    props.spaces.onSelect = onSelect;

    render(<ContextSwitcher {...props} />);

    const trigger = screen.getByTestId('contextSwitcherTriggerButton');
    await user.click(trigger);
    await waitForEuiPopoverOpen();
    await user.click(screen.getByTestId('contextSwitcherSpacesRow'));
    await user.click(await screen.findByTestId('space-obs'));

    expect(onSelect).toHaveBeenCalledWith('obs', expect.any(Object));
    await waitForEuiPopoverClose();
    expect(trigger).toHaveAttribute('aria-pressed', 'false');
  });

  it.each([
    ['a footer link', () => screen.getByText('Connection details')],
    ['an environment link', () => screen.getByTestId('contextSwitcherSubmenuItem-manage')],
    [
      'the environment footer action',
      () => screen.getByTestId('contextSwitcherSubmenuFooterAction-createProject'),
    ],
  ])('calls onClick and closes the popover when clicking %s', async (_name, getElement) => {
    const user = userEvent.setup();
    const onFooterLinkClick = jest.fn();
    const onEnvironmentLinkClick = jest.fn();
    const onFooterActionClick = jest.fn();
    const env = buildEnvironmentContext({
      submenuItems: [
        {
          id: 'manage',
          label: 'Manage project',
          onClick: onEnvironmentLinkClick,
          'data-test-subj': 'contextSwitcherSubmenuItem-manage',
        },
      ],
      submenuFooterAction: [
        {
          id: 'create-project',
          label: 'Create project',
          onClick: onFooterActionClick,
          'data-test-subj': 'contextSwitcherSubmenuFooterAction-createProject',
        },
      ],
    });
    const props = buildProps({
      footerLinks: [
        { id: 'connection-details', label: 'Connection details', onClick: onFooterLinkClick },
      ],
      environmentContext: env,
    });

    render(<ContextSwitcher {...props} />);

    const trigger = screen.getByTestId('contextSwitcherTriggerButton');
    await user.click(trigger);
    await waitForEuiPopoverOpen();
    expect(trigger).toHaveAttribute('aria-pressed', 'true');

    await user.click(getElement());

    const calls = [onFooterLinkClick, onEnvironmentLinkClick, onFooterActionClick].map(
      (fn) => fn.mock.calls.length
    );
    expect(calls.reduce((a, b) => a + b, 0)).toBe(1);
    await waitForEuiPopoverClose();
    expect(trigger).toHaveAttribute('aria-pressed', 'false');
  });

  describe('space solution visibility', () => {
    const openPopover = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(screen.getByTestId('contextSwitcherTriggerButton'));
      await waitForEuiPopoverOpen();
    };

    it('shows the solution badge in the spaces list when allowSpaceSolutionVisibility is true', async () => {
      const user = userEvent.setup();
      render(<ContextSwitcher {...buildProps({ allowSpaceSolutionVisibility: true })} />);

      await openPopover(user);

      expect(screen.getByTestId('space-badge-default')).toBeInTheDocument();
      expect(screen.getByTestId('space-badge-obs')).toBeInTheDocument();
    });

    it('hides the solution badge in the spaces list when allowSpaceSolutionVisibility is false', async () => {
      const user = userEvent.setup();
      render(<ContextSwitcher {...buildProps({ allowSpaceSolutionVisibility: false })} />);

      await openPopover(user);

      expect(screen.getByTestId('space-default')).toBeInTheDocument();
      expect(screen.queryByTestId('space-badge-default')).not.toBeInTheDocument();
      expect(screen.queryByTestId('space-badge-obs')).not.toBeInTheDocument();
    });

    it('hides the solution badge in the spaces panel when allowSpaceSolutionVisibility is false', async () => {
      // EuiContextMenu panels keep `pointer-events: none` until their CSS animation ends, which never fires in jsdom.
      const user = userEvent.setup({ pointerEventsCheck: 0 });
      render(
        <ContextSwitcher
          {...buildProps({
            allowSpaceSolutionVisibility: false,
            environmentContext: buildEnvironmentContext({ environmentType: 'deployment' }),
          })}
        />
      );

      await openPopover(user);
      await user.click(screen.getByTestId('contextSwitcherSpacesRow'));

      expect(await screen.findByTestId('space-obs')).toBeInTheDocument();
      expect(screen.queryByTestId('space-badge-obs')).not.toBeInTheDocument();
    });

    it('shows the active space solution on the spaces row of a deployment when allowSpaceSolutionVisibility is true', async () => {
      const user = userEvent.setup();
      render(
        <ContextSwitcher
          {...buildProps({
            allowSpaceSolutionVisibility: true,
            environmentContext: buildEnvironmentContext({ environmentType: 'deployment' }),
          })}
        />
      );

      await openPopover(user);

      expect(screen.getByTestId('contextSwitcherSpacesRow')).toHaveTextContent('Security space');
    });

    it('does not show the active space solution on the spaces row of a deployment when allowSpaceSolutionVisibility is false', async () => {
      const user = userEvent.setup();
      render(
        <ContextSwitcher
          {...buildProps({
            allowSpaceSolutionVisibility: false,
            environmentContext: buildEnvironmentContext({ environmentType: 'deployment' }),
          })}
        />
      );

      await openPopover(user);

      const row = screen.getByTestId('contextSwitcherSpacesRow');
      expect(row).not.toHaveTextContent('Security space');
      expect(row).toHaveTextContent('Space');
    });

    it('updates the open popover when allowSpaceSolutionVisibility changes', async () => {
      const user = userEvent.setup();
      const props = buildProps({ allowSpaceSolutionVisibility: false });

      const { rerender } = render(<ContextSwitcher {...props} />);
      await openPopover(user);
      expect(screen.queryByTestId('space-badge-default')).not.toBeInTheDocument();

      rerender(<ContextSwitcher {...props} allowSpaceSolutionVisibility />);
      expect(await screen.findByTestId('space-badge-default')).toBeInTheDocument();

      rerender(<ContextSwitcher {...props} allowSpaceSolutionVisibility={false} />);
      await waitFor(() =>
        expect(screen.queryByTestId('space-badge-default')).not.toBeInTheDocument()
      );
    });
  });

  it('renders a separator before environment links when footerLinks is empty', async () => {
    const user = userEvent.setup();
    render(
      <ContextSwitcher
        {...buildProps({
          footerLinks: [],
          environmentContext: buildEnvironmentContext({
            submenuItems: [{ id: 'manage', label: 'Manage project' }],
            submenuFooterAction: [],
          }),
        })}
      />
    );

    await user.click(screen.getByTestId('contextSwitcherTriggerButton'));
    await waitForEuiPopoverOpen();

    expect(screen.getByRole('separator')).toBeInTheDocument();
  });
});
