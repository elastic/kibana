/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { useAlertGroupableFields } from '../../hooks/use_alert_groupable_fields';
import { AlertsGroupBySelector, type AlertsGroupBySelectorProps } from './alerts_group_by_selector';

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

  it('toggles built-in presets on click and resets to empty when None is clicked', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onGroupByChange = jest.fn();
    const { rerenderSelector } = renderSelector({ groupBy: ['rule'], onGroupByChange });

    await user.click(screen.getByTestId('alertsGroupBySelectorButton'));
    expect(screen.getByTestId('alertsGroupByOption-none')).toHaveAttribute(
      'role',
      'menuitemcheckbox'
    );
    expect(screen.getByTestId('alertsGroupByOption-none')).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('alertsGroupByOption-rule')).toHaveAttribute(
      'role',
      'menuitemcheckbox'
    );
    expect(screen.getByTestId('alertsGroupByOption-rule')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('alertsGroupByOption-group')).toHaveAttribute(
      'role',
      'menuitemcheckbox'
    );
    expect(screen.getByTestId('alertsGroupByOption-group')).toHaveAttribute(
      'aria-checked',
      'false'
    );

    await user.click(screen.getByTestId('alertsGroupByOption-group'));
    expect(onGroupByChange).toHaveBeenCalledWith(['rule', 'group']);

    await user.click(screen.getByTestId('alertsGroupByOption-rule'));
    expect(onGroupByChange).toHaveBeenCalledWith([]);

    await user.click(screen.getByTestId('alertsGroupByOption-none'));
    expect(onGroupByChange).toHaveBeenLastCalledWith([]);

    rerenderSelector({ groupBy: [] });
    await user.click(screen.getByTestId('alertsGroupBySelectorButton'));
    expect(screen.getByTestId('alertsGroupByOption-none')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('alertsGroupByOption-rule')).toHaveAttribute('aria-checked', 'false');
  });

  it('disables unselected options and Custom field once 3 levels are active', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onGroupByChange = jest.fn();
    renderSelector({ groupBy: ['rule', 'group', 'source'], onGroupByChange });

    await user.click(screen.getByTestId('alertsGroupBySelectorButton'));

    expect(screen.getByTestId('alertsGroupByOption-rule')).toBeEnabled();
    expect(screen.getByTestId('alertsGroupByOption-group')).toBeEnabled();
    expect(screen.getByTestId('alertsGroupByOption-source')).toBeEnabled();
    expect(screen.getByTestId('alertsGroupByOption-custom')).toBeDisabled();
  });

  it('defers groupable field lookup until the custom field panel is opened', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    renderSelector({ groupBy: [] });
    expect(useAlertGroupableFields).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('alertsGroupBySelectorButton'));
    expect(useAlertGroupableFields).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('alertsGroupByOption-custom'));
    expect(await screen.findByTestId('alertsGroupByCustomFieldPanel')).toBeInTheDocument();
    expect(useAlertGroupableFields).toHaveBeenCalled();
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

    await user.click(screen.getByTestId('alertsGroupBySelectorButton'));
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

    rerenderSelector({ groupBy: [] });

    await user.click(screen.getByTestId('alertsGroupBySelectorButton'));
    await waitFor(() => {
      expect(screen.getByTestId('alertsGroupByOption-data.host.name')).toBeInTheDocument();
    });

    await user.click(screen.getByTestId('alertsGroupByOption-custom'));
    const nextComboBoxInput = await screen.findByRole('combobox');
    await user.click(nextComboBoxInput);
    expect(screen.queryByRole('option', { name: 'data.host.name' })).not.toBeInTheDocument();
    expect(await screen.findByRole('option', { name: 'data.service.name' })).toBeInTheDocument();
  });
});
