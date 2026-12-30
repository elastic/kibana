/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DropResult } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { useAlertGroupableFields } from '../../hooks/use_alert_groupable_fields';
import { AlertsGroupBySelector, type AlertsGroupBySelectorProps } from './alerts_group_by_selector';

let capturedDragEnd: ((result: DropResult) => void) | undefined;
jest.mock('@elastic/eui/test-env/components/drag_and_drop', () => {
  const actual = jest.requireActual('@elastic/eui/test-env/components/drag_and_drop');
  const { createElement } = jest.requireActual('react');
  return {
    ...actual,
    EuiDragDropContext: (props: { onDragEnd: (result: DropResult) => void }) => {
      capturedDragEnd = props.onDragEnd;
      return createElement(actual.EuiDragDropContext, props);
    },
  };
});

jest.mock('../../hooks/use_alert_groupable_fields', () => ({
  useAlertGroupableFields: jest.fn(() => ({
    fields: ['data.host.name', 'data.service.name', 'kibana.alert.severity'],
    isLoading: false,
  })),
}));

const mockHttp = httpServiceMock.createStartContract();

const renderSelector = (props: Partial<AlertsGroupBySelectorProps> = {}) => {
  const onGroupByChange = props.onGroupByChange ?? jest.fn();
  const queryClient = new QueryClient();
  const renderElement = (overrideProps: Partial<AlertsGroupBySelectorProps> = {}) => (
    <I18nProvider>
      <QueryClientProvider client={queryClient}>
        <AlertsGroupBySelector
          groupBy={[]}
          onGroupByChange={onGroupByChange}
          http={mockHttp}
          {...props}
          {...overrideProps}
        />
      </QueryClientProvider>
    </I18nProvider>
  );
  const utils = render(renderElement());
  return {
    ...utils,
    onGroupByChange,
    rerenderSelector: (nextProps: Partial<AlertsGroupBySelectorProps>) =>
      utils.rerender(renderElement(nextProps)),
  };
};

describe('AlertsGroupBySelector', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    capturedDragEnd = undefined;
    jest.mocked(useAlertGroupableFields).mockReturnValue({
      fields: ['data.host.name', 'data.service.name', 'kibana.alert.severity'],
      isLoading: false,
    });
  });

  it('displays Group by with no badge by default and shows the active level count badge when grouped', () => {
    const { rerenderSelector } = renderSelector({ groupBy: [] });
    expect(screen.getByTestId('alertsGroupBySelectorButton')).toHaveTextContent('Group by');

    rerenderSelector({ groupBy: ['rule', 'data.host.name'] });
    expect(screen.getByTestId('alertsGroupBySelectorButton')).toHaveTextContent('Group by2');
  });

  it('renders checkbox menu items for grouping options, toggles them while keeping the menu open, and toggles closed via the button', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onGroupByChange = jest.fn();
    const { rerenderSelector } = renderSelector({ groupBy: ['rule'], onGroupByChange });

    await user.click(screen.getByTestId('alertsGroupBySelectorButton'));
    expect(screen.getByTestId('alertsGroupByOption-none')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('alertsGroupByOption-rule')).toHaveAttribute('role', 'checkbox');
    expect(screen.getByTestId('alertsGroupByOption-rule')).toBeChecked();
    expect(screen.getByTestId('alertsGroupByOption-group')).toHaveAttribute('role', 'checkbox');
    expect(screen.getByTestId('alertsGroupByOption-group')).not.toBeChecked();
    expect(screen.getByTestId('alertsGroupByDivider')).toBeInTheDocument();
    expect(screen.queryByTestId('alertsGroupByDragHandle-rule')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('alertsGroupByOption-group'));
    expect(onGroupByChange).toHaveBeenCalledWith(['rule', 'group']);
    expect(screen.getByTestId('alertsGroupByContextMenu')).toBeInTheDocument();

    await user.click(screen.getByTestId('alertsGroupByOption-rule'));
    expect(onGroupByChange).toHaveBeenCalledWith([]);
    expect(screen.getByTestId('alertsGroupByContextMenu')).toBeInTheDocument();

    await user.click(screen.getByTestId('alertsGroupByOption-none'));
    expect(onGroupByChange).toHaveBeenLastCalledWith([]);
    expect(screen.getByTestId('alertsGroupByContextMenu')).toBeInTheDocument();

    rerenderSelector({ groupBy: [] });
    expect(screen.getByTestId('alertsGroupByOption-none')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('alertsGroupByOption-rule')).not.toBeChecked();
    expect(screen.queryByTestId('alertsGroupByDivider')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('alertsGroupBySelectorButton'));
    await waitFor(() => {
      expect(screen.queryByTestId('alertsGroupByContextMenu')).not.toBeInTheDocument();
    });
  });

  it('pins selected groupings in nesting order with drag handles and reorders them via drag and drop', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onGroupByChange = jest.fn();
    renderSelector({ groupBy: ['rule', 'group', 'data.host.name'], onGroupByChange });

    await user.click(screen.getByTestId('alertsGroupBySelectorButton'));

    const selectedOrder = screen
      .getAllByTestId(/^alertsGroupBySelectedItem-/)
      .map((el) => el.getAttribute('data-test-subj'));
    expect(selectedOrder).toEqual([
      'alertsGroupBySelectedItem-rule',
      'alertsGroupBySelectedItem-group',
      'alertsGroupBySelectedItem-data.host.name',
    ]);
    expect(screen.getByTestId('alertsGroupByDragHandle-rule')).toBeInTheDocument();
    expect(screen.getByTestId('alertsGroupByDragHandle-group')).toBeInTheDocument();
    expect(screen.getByTestId('alertsGroupByDragHandle-data.host.name')).toBeInTheDocument();
    expect(screen.getByTestId('alertsGroupByDivider')).toBeInTheDocument();

    act(() => {
      capturedDragEnd?.({
        draggableId: 'data.host.name',
        type: 'DEFAULT',
        source: { droppableId: 'alertsGroupBySelectedOrder', index: 2 },
        destination: { droppableId: 'alertsGroupBySelectedOrder', index: 0 },
        reason: 'DROP',
        mode: 'FLUID',
        combine: null,
      });
    });

    expect(onGroupByChange).toHaveBeenCalledWith(['data.host.name', 'rule', 'group']);

    onGroupByChange.mockClear();
    act(() => {
      capturedDragEnd?.({
        draggableId: 'rule',
        type: 'DEFAULT',
        source: { droppableId: 'alertsGroupBySelectedOrder', index: 0 },
        destination: null,
        reason: 'CANCEL',
        mode: 'FLUID',
        combine: null,
      });
    });
    expect(onGroupByChange).not.toHaveBeenCalled();
  });

  it('disables unselected checkboxes and Custom field once 3 levels are active', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onGroupByChange = jest.fn();
    renderSelector({ groupBy: ['rule', 'group', 'data.host.name'], onGroupByChange });

    await user.click(screen.getByTestId('alertsGroupBySelectorButton'));

    expect(screen.getByTestId('alertsGroupByOption-rule')).toBeEnabled();
    expect(screen.getByTestId('alertsGroupByOption-group')).toBeEnabled();
    expect(screen.getByTestId('alertsGroupByOption-data.host.name')).toBeEnabled();
    expect(screen.getByTestId('alertsGroupByOption-source')).toBeDisabled();
    expect(screen.getByTestId('alertsGroupByOption-custom')).toBeDisabled();
  });

  it('defers groupable field lookup until the custom field panel is opened and supports navigating back', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    renderSelector({ groupBy: [] });
    expect(useAlertGroupableFields).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('alertsGroupBySelectorButton'));
    expect(useAlertGroupableFields).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('alertsGroupByOption-custom'));
    expect(await screen.findByTestId('alertsGroupByCustomFieldPanel')).toBeInTheDocument();
    expect(useAlertGroupableFields).toHaveBeenCalled();

    await user.click(screen.getByTestId('contextMenuPanelTitleButton'));
    expect(screen.getByTestId('alertsGroupByContextMenu')).toBeInTheDocument();
  });

  it('renders custom fields passed via groupBy prop and retains them in order after unchecking or selecting None', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onGroupByChange = jest.fn();
    const { rerenderSelector } = renderSelector({
      groupBy: ['data.cluster.name', 'data.region'],
      onGroupByChange,
    });

    await user.click(screen.getByTestId('alertsGroupBySelectorButton'));
    expect(screen.getByTestId('alertsGroupByOption-data.cluster.name')).toBeInTheDocument();
    expect(screen.getByTestId('alertsGroupByOption-data.region')).toBeInTheDocument();

    await user.click(screen.getByTestId('alertsGroupByOption-data.region'));
    expect(onGroupByChange).toHaveBeenCalledWith(['data.cluster.name']);

    rerenderSelector({ groupBy: ['data.cluster.name'] });

    const optionTestIds = screen
      .getAllByTestId(/^alertsGroupByOption-data\./)
      .map((el) => el.getAttribute('data-test-subj'));
    expect(optionTestIds).toEqual([
      'alertsGroupByOption-data.cluster.name',
      'alertsGroupByOption-data.region',
    ]);

    await user.click(screen.getByTestId('alertsGroupByOption-none'));
    expect(onGroupByChange).toHaveBeenLastCalledWith([]);

    rerenderSelector({ groupBy: [] });

    expect(screen.getByTestId('alertsGroupByOption-data.cluster.name')).toBeInTheDocument();
    expect(screen.getByTestId('alertsGroupByOption-data.region')).toBeInTheDocument();
  });

  it('lets the user pick and add a custom field from the nested panel, remembers it after unselecting, and excludes it from combo box options', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onGroupByChange = jest.fn();
    const { rerenderSelector } = renderSelector({ groupBy: [], onGroupByChange });

    await user.click(screen.getByTestId('alertsGroupBySelectorButton'));
    await user.click(screen.getByTestId('alertsGroupByOption-custom'));

    expect(await screen.findByTestId('alertsGroupByCustomFieldPanel')).toBeInTheDocument();
    expect(screen.getByTestId('alertsGroupByCustomFieldAddButton')).toBeDisabled();

    const comboBoxInput = screen.getByRole('combobox');
    await user.click(comboBoxInput);
    const option = await screen.findByRole('option', { name: 'data.host.name' });
    await user.click(option);

    const addButton = screen.getByTestId('alertsGroupByCustomFieldAddButton');
    expect(addButton).toBeEnabled();
    await user.click(addButton);

    expect(onGroupByChange).toHaveBeenCalledWith(['data.host.name']);
    expect(screen.getByTestId('alertsGroupByContextMenu')).toBeInTheDocument();

    rerenderSelector({ groupBy: [] });

    await waitFor(() => {
      expect(screen.getByTestId('alertsGroupByOption-data.host.name')).toBeInTheDocument();
    });

    await user.click(screen.getByTestId('alertsGroupByOption-custom'));
    const nextComboBoxInput = await screen.findByRole('combobox');
    await user.click(nextComboBoxInput);
    expect(screen.queryByRole('option', { name: 'data.host.name' })).not.toBeInTheDocument();
    expect(await screen.findByRole('option', { name: 'data.service.name' })).toBeInTheDocument();
  });

  it('supports controlled isOpen and onOpenChange props', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onOpenChange = jest.fn();
    const { rerenderSelector } = renderSelector({
      groupBy: [],
      isOpen: false,
      onOpenChange,
    });

    expect(screen.queryByTestId('alertsGroupByContextMenu')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('alertsGroupBySelectorButton'));
    expect(onOpenChange).toHaveBeenCalledWith(true);

    rerenderSelector({ groupBy: [], isOpen: true, onOpenChange });
    expect(screen.getByTestId('alertsGroupByContextMenu')).toBeInTheDocument();

    await user.click(screen.getByTestId('alertsGroupBySelectorButton'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('supports controlled customFields and onCustomFieldsChange props', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onCustomFieldsChange = jest.fn();
    const { rerenderSelector } = renderSelector({
      groupBy: ['data.cluster.name'],
      customFields: [],
      onCustomFieldsChange,
    });

    await user.click(screen.getByTestId('alertsGroupBySelectorButton'));
    await user.click(screen.getByTestId('alertsGroupByOption-data.cluster.name'));
    expect(onCustomFieldsChange).toHaveBeenCalledWith(['data.cluster.name']);

    rerenderSelector({
      groupBy: [],
      customFields: ['data.cluster.name'],
      onCustomFieldsChange,
    });
    expect(screen.getByTestId('alertsGroupByOption-data.cluster.name')).toBeInTheDocument();
    expect(screen.getByTestId('alertsGroupByOption-data.cluster.name')).not.toBeChecked();
  });

  it('resets back to the options panel when closed externally in controlled mode', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onOpenChange = jest.fn();
    const { rerenderSelector } = renderSelector({
      groupBy: [],
      isOpen: true,
      onOpenChange,
    });

    await user.click(screen.getByTestId('alertsGroupByOption-custom'));
    expect(await screen.findByTestId('alertsGroupByCustomFieldPanel')).toBeInTheDocument();

    rerenderSelector({ groupBy: [], isOpen: false, onOpenChange });
    rerenderSelector({ groupBy: [], isOpen: true, onOpenChange });

    expect(screen.getByTestId('alertsGroupByContextMenu')).toBeInTheDocument();
    expect(screen.queryByTestId('alertsGroupByCustomFieldPanel')).not.toBeInTheDocument();
  });

  it('preserves keyboard focus on the toggled option when it moves between selected and unselected lists', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });

    const StatefulSelector = () => {
      const [groupBy, setGroupBy] = React.useState<string[]>([]);
      return (
        <I18nProvider>
          <QueryClientProvider client={new QueryClient()}>
            <AlertsGroupBySelector groupBy={groupBy} onGroupByChange={setGroupBy} http={mockHttp} />
          </QueryClientProvider>
        </I18nProvider>
      );
    };

    render(<StatefulSelector />);

    await user.click(screen.getByTestId('alertsGroupBySelectorButton'));
    const ruleOptionBeforeSelect = screen.getByTestId('alertsGroupByOption-rule');
    act(() => {
      ruleOptionBeforeSelect.focus();
    });
    expect(ruleOptionBeforeSelect).toHaveFocus();

    await user.keyboard('{Enter}');
    const ruleOptionAfterSelect = screen.getByTestId('alertsGroupByOption-rule');
    expect(ruleOptionAfterSelect).toBeChecked();
    expect(ruleOptionAfterSelect).toHaveFocus();

    await user.keyboard(' ');
    const ruleOptionAfterDeselect = screen.getByTestId('alertsGroupByOption-rule');
    expect(ruleOptionAfterDeselect).not.toBeChecked();
    expect(ruleOptionAfterDeselect).toHaveFocus();
  });
});
