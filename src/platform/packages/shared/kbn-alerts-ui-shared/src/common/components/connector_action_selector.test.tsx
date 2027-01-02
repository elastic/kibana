/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ConnectorActionDef } from '../apis/fetch_connector_spec';
import { ConnectorActionSelector } from './connector_action_selector';

// 12 actions → 2 pages at default page size; zero-padded so lex sort = numeric sort.
const ACTIONS: ConnectorActionDef[] = Array.from({ length: 12 }, (_, i) => ({
  name: `action${String(i + 1).padStart(2, '0')}`,
  description: `Description ${i + 1}`,
  isTool: true,
}));

function Fixture({
  initialSelected,
  onValueChange,
  actions = ACTIONS,
}: {
  initialSelected: string[] | null;
  onValueChange?: (value: string[] | null) => void;
  actions?: ConnectorActionDef[];
}) {
  const [value, setValue] = useState<string[] | null>(initialSelected);
  const errorMessage =
    Array.isArray(value) && value.length === 0
      ? 'Select at least one action, or enable All.'
      : undefined;
  return (
    <ConnectorActionSelector
      value={value}
      onChange={(next) => {
        setValue(next);
        onValueChange?.(next);
      }}
      actions={actions}
      readOnly={false}
      errorMessage={errorMessage}
    />
  );
}

function rowCheckbox(actionName: string) {
  const row = screen.getByTestId(`connectorActionSelectorRow-${actionName}`);
  return within(row).getByRole('checkbox');
}

describe('ConnectorActionSelector — cross-page selection', () => {
  it('preserves page-1 selections after navigating to page 2 and back', async () => {
    const user = userEvent.setup();

    render(<Fixture initialSelected={['action01', 'action02']} />);

    expect(rowCheckbox('action01')).toBeChecked();
    expect(rowCheckbox('action02')).toBeChecked();
    expect(rowCheckbox('action03')).not.toBeChecked();

    await user.click(screen.getByTestId('pagination-button-next'));

    expect(screen.getByTestId('connectorActionSelectorRow-action11')).toBeTruthy();
    expect(rowCheckbox('action11')).not.toBeChecked();
    expect(rowCheckbox('action12')).not.toBeChecked();

    await user.click(screen.getByTestId('pagination-button-previous'));

    // regression: page-1 selections must survive a page-2 round-trip
    expect(rowCheckbox('action01')).toBeChecked();
    expect(rowCheckbox('action02')).toBeChecked();
    expect(rowCheckbox('action03')).not.toBeChecked();
  });

  it('merges page-2 selections with existing page-1 selections', async () => {
    const user = userEvent.setup();

    render(<Fixture initialSelected={['action01', 'action02']} />);

    await user.click(screen.getByTestId('pagination-button-next'));
    await user.click(rowCheckbox('action11'));

    await user.click(screen.getByTestId('pagination-button-previous'));
    expect(rowCheckbox('action01')).toBeChecked();
    expect(rowCheckbox('action02')).toBeChecked();

    await user.click(screen.getByTestId('pagination-button-next'));
    expect(rowCheckbox('action11')).toBeChecked();
    expect(rowCheckbox('action12')).not.toBeChecked();
  });

  it('lets the user deselect an action right after Select all', async () => {
    const user = userEvent.setup();

    render(<Fixture initialSelected={['action01']} />);

    await user.click(screen.getByTestId('connectorActionSelectorSelectAll'));
    await user.click(rowCheckbox('action01'));

    expect(rowCheckbox('action01')).not.toBeChecked();
    expect(screen.getByText('11 selected')).toBeInTheDocument();
  });

  it('keeps every action selected after Select all when names differ in case', async () => {
    const user = userEvent.setup();
    const onValueChange = jest.fn();
    // Only a case-sensitive sort puts `listUserZones` before `listUsers`, and so on page 1.
    const actions = [
      ...ACTIONS.slice(0, 9),
      { name: 'listUsers', isTool: true },
      { name: 'listUserZones', isTool: true },
    ];

    render(
      <Fixture initialSelected={['action01']} onValueChange={onValueChange} actions={actions} />
    );

    await user.click(screen.getByTestId('connectorActionSelectorSelectAll'));

    expect(rowCheckbox('listUsers')).toBeChecked();
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(screen.getByText('11 selected')).toBeInTheDocument();
  });

  it('counter reflects total selected across all pages', async () => {
    const user = userEvent.setup();

    render(<Fixture initialSelected={['action01', 'action02']} />);

    expect(screen.getByText('2 selected')).toBeInTheDocument();

    await user.click(screen.getByTestId('pagination-button-next'));
    await user.click(rowCheckbox('action11'));

    expect(screen.getByText('3 selected')).toBeInTheDocument();
  });
});

describe('ConnectorActionSelector — mode switching', () => {
  it('preserves a specific selection when toggling All → Custom', async () => {
    const user = userEvent.setup();
    const onValueChange = jest.fn();

    render(<Fixture initialSelected={['action01', 'action03']} onValueChange={onValueChange} />);

    await user.click(screen.getByRole('button', { name: 'All' }));
    expect(onValueChange).toHaveBeenLastCalledWith(null);

    await user.click(screen.getByRole('button', { name: 'Custom' }));
    expect(onValueChange).toHaveBeenLastCalledWith(['action01', 'action03']);
    expect(rowCheckbox('action01')).toBeChecked();
    expect(rowCheckbox('action03')).toBeChecked();
  });

  it('shows an error when custom mode has zero actions selected', async () => {
    const user = userEvent.setup();

    render(<Fixture initialSelected={['action01']} />);

    await user.click(screen.getByTestId('connectorActionSelectorClearSelection'));

    expect(screen.getByText('Select at least one action, or enable All.')).toBeInTheDocument();
  });
});

describe('ConnectorActionSelector — auth type support', () => {
  // The only action the integration key can run is not a read action, as in the PagerDuty connector.
  const AUTH_ACTIONS: ConnectorActionDef[] = [
    ...ACTIONS.map((action) => ({
      ...action,
      scope: 'read' as const,
      supportedAuthTypes: ['api_key'],
    })),
    {
      name: 'sendEvent',
      isTool: true,
      scope: 'destroy',
      supportedAuthTypes: ['integration_key'],
    },
  ];
  const READ_ACTION_NAMES = ACTIONS.map(({ name }) => name);
  const UNSUPPORTED_LABEL = 'Not available with the selected authentication method.';

  const onValueChange = jest.fn();

  function AuthFixture({
    authType,
    initialSelected = null,
    readOnly,
  }: {
    authType?: string;
    initialSelected?: string[] | null;
    readOnly?: boolean;
  }) {
    const [value, setValue] = useState<string[] | null>(initialSelected);
    const onChange = useCallback((next: string[] | null) => {
      setValue(next);
      onValueChange(next);
    }, []);
    return (
      <ConnectorActionSelector
        value={value}
        onChange={onChange}
        actions={AUTH_ACTIONS}
        authType={authType}
        readOnly={readOnly}
      />
    );
  }

  beforeEach(() => jest.clearAllMocks());

  it('preselects the only supported action in Custom mode, and disables the others', async () => {
    const user = userEvent.setup();
    render(<AuthFixture authType="integration_key" />);

    await user.click(screen.getByRole('button', { name: 'Custom' }));

    expect(onValueChange).toHaveBeenLastCalledWith(['sendEvent']);
    // Supported actions come first, so `sendEvent` is on page 1 although its name sorts last.
    expect(rowCheckbox('sendEvent')).toBeChecked();
    expect(rowCheckbox('sendEvent')).toBeEnabled();
    expect(rowCheckbox('action01')).not.toBeChecked();
    expect(rowCheckbox('action01')).toBeDisabled();
    expect(screen.getAllByText(UNSUPPORTED_LABEL)).toHaveLength(9);
  });

  it('preselects the supported read actions when there are any', async () => {
    const user = userEvent.setup();
    render(<AuthFixture authType="api_key" />);

    await user.click(screen.getByRole('button', { name: 'Custom' }));

    expect(onValueChange).toHaveBeenLastCalledWith(READ_ACTION_NAMES);
  });

  it('selects only supported actions with Select all', async () => {
    const user = userEvent.setup();
    render(<AuthFixture authType="api_key" initialSelected={['action01']} />);

    await user.click(screen.getByTestId('connectorActionSelectorSelectAll'));

    expect(onValueChange).toHaveBeenLastCalledWith(READ_ACTION_NAMES);
  });

  it('replaces the selection when the new auth type can run none of it', () => {
    const { rerender } = render(
      <AuthFixture authType="api_key" initialSelected={['action01', 'action02']} />
    );
    expect(onValueChange).not.toHaveBeenCalled();

    rerender(<AuthFixture authType="integration_key" />);

    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange).toHaveBeenCalledWith(['sendEvent']);
  });

  it('keeps the supported part of the selection when the auth type changes', () => {
    const { rerender } = render(
      <AuthFixture authType="integration_key" initialSelected={['action02', 'sendEvent']} />
    );

    // Switching the auth method unregisters its field for a moment, so the auth type is unknown.
    rerender(<AuthFixture />);
    rerender(<AuthFixture authType="api_key" />);

    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange).toHaveBeenCalledWith(['action02']);
  });

  it('keeps a saved selection that the auth type cannot run, and asks for a supported action', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<AuthFixture initialSelected={['action01']} />);
    // The form sets the auth type after the first render.
    rerender(<AuthFixture authType="integration_key" />);

    expect(onValueChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('connectorActionSelectorNoneSupported')).toBeInTheDocument();

    await user.click(rowCheckbox('sendEvent'));
    expect(onValueChange).toHaveBeenLastCalledWith(['action01', 'sendEvent']);
    expect(screen.queryByTestId('connectorActionSelectorNoneSupported')).not.toBeInTheDocument();

    await user.click(rowCheckbox('action01'));
    expect(onValueChange).toHaveBeenLastCalledWith(['sendEvent']);
    expect(rowCheckbox('action01')).toBeDisabled();
  });

  it('does not restore unsupported actions when toggling All → Custom', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<AuthFixture authType="api_key" initialSelected={['action01']} />);
    await user.click(screen.getByRole('button', { name: 'All' }));

    rerender(<AuthFixture authType="integration_key" />);
    await user.click(screen.getByRole('button', { name: 'Custom' }));

    expect(onValueChange).toHaveBeenLastCalledWith(['sendEvent']);
  });

  it('keeps every action available when the auth type is unknown', async () => {
    const user = userEvent.setup();
    render(<AuthFixture initialSelected={['action01', 'sendEvent']} />);

    expect(onValueChange).not.toHaveBeenCalled();
    expect(screen.queryByText(UNSUPPORTED_LABEL)).not.toBeInTheDocument();

    await user.click(screen.getByTestId('connectorActionSelectorSelectAll'));
    expect(onValueChange).toHaveBeenLastCalledWith([...READ_ACTION_NAMES, 'sendEvent']);
  });

  it('does not change the selection when read only', () => {
    render(<AuthFixture authType="integration_key" initialSelected={['action01']} readOnly />);

    expect(onValueChange).not.toHaveBeenCalled();
  });
});
