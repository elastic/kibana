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
import { useEpisodeGroupableFields } from '../../hooks/use_episode_groupable_fields';
import {
  EpisodesGroupBySelector,
  type EpisodesGroupBySelectorProps,
} from './episodes_group_by_selector';

jest.mock('../../hooks/use_episode_groupable_fields', () => ({
  useEpisodeGroupableFields: jest.fn(() => ({
    fields: ['data.host.name', 'data.service.name', 'kibana.alert.severity'],
    isLoading: false,
  })),
}));

const mockHttp = httpServiceMock.createStartContract();

const renderSelector = (props: Partial<EpisodesGroupBySelectorProps> = {}) => {
  const onGroupByChange = props.onGroupByChange ?? jest.fn();
  const utils = render(
    <I18nProvider>
      <QueryClientProvider client={new QueryClient()}>
        <EpisodesGroupBySelector
          groupBy={[]}
          onGroupByChange={onGroupByChange}
          http={mockHttp}
          {...props}
        />
      </QueryClientProvider>
    </I18nProvider>
  );
  return { ...utils, onGroupByChange };
};

describe('EpisodesGroupBySelector', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useEpisodeGroupableFields).mockReturnValue({
      fields: ['data.host.name', 'data.service.name', 'kibana.alert.severity'],
      isLoading: false,
    });
  });

  it('displays Group by with no badge by default and shows the active level count badge when grouped', () => {
    const { rerender } = renderSelector({ groupBy: [] });
    expect(screen.getByTestId('episodesGroupBySelectorButton')).toHaveTextContent('Group by');

    rerender(
      <I18nProvider>
        <QueryClientProvider client={new QueryClient()}>
          <EpisodesGroupBySelector
            groupBy={['rule', 'data.host.name']}
            onGroupByChange={jest.fn()}
            http={mockHttp}
          />
        </QueryClientProvider>
      </I18nProvider>
    );

    expect(screen.getByTestId('episodesGroupBySelectorButton')).toHaveTextContent('Group by2');
  });

  it('toggles built-in presets on click and resets to empty when None is clicked', async () => {
    const onGroupByChange = jest.fn();
    renderSelector({ groupBy: ['rule'], onGroupByChange });

    await userEvent.click(screen.getByTestId('episodesGroupBySelectorButton'));
    await userEvent.click(screen.getByTestId('episodesGroupByOption-group'));
    expect(onGroupByChange).toHaveBeenCalledWith(['rule', 'group']);

    await userEvent.click(screen.getByTestId('episodesGroupByOption-rule'));
    expect(onGroupByChange).toHaveBeenCalledWith([]);

    await userEvent.click(screen.getByTestId('episodesGroupByOption-none'));
    expect(onGroupByChange).toHaveBeenLastCalledWith([]);
  });

  it('disables unselected options and Custom field once 3 levels are active', async () => {
    const onGroupByChange = jest.fn();
    renderSelector({ groupBy: ['rule', 'group', 'source'], onGroupByChange });

    await userEvent.click(screen.getByTestId('episodesGroupBySelectorButton'));

    expect(screen.getByTestId('episodesGroupByOption-rule')).toBeEnabled();
    expect(screen.getByTestId('episodesGroupByOption-group')).toBeEnabled();
    expect(screen.getByTestId('episodesGroupByOption-source')).toBeEnabled();
    expect(screen.getByTestId('episodesGroupByOption-custom')).toBeDisabled();
  });

  it('lets the user pick and add a custom field from the nested panel and remembers it in the menu', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const onGroupByChange = jest.fn();
    const { rerender } = renderSelector({ groupBy: [], onGroupByChange });

    await user.click(screen.getByTestId('episodesGroupBySelectorButton'));
    await user.click(screen.getByTestId('episodesGroupByOption-custom'));

    expect(await screen.findByTestId('episodesGroupByCustomFieldPanel')).toBeInTheDocument();
    expect(screen.getByTestId('episodesGroupByCustomFieldAddButton')).toBeDisabled();

    const comboBoxInput = screen.getByRole('combobox');
    await user.click(comboBoxInput);
    const option = await screen.findByRole('option', { name: 'data.host.name' });
    await user.click(option);

    const addButton = screen.getByTestId('episodesGroupByCustomFieldAddButton');
    expect(addButton).toBeEnabled();
    await user.click(addButton);

    expect(onGroupByChange).toHaveBeenCalledWith(['data.host.name']);

    rerender(
      <I18nProvider>
        <QueryClientProvider client={new QueryClient()}>
          <EpisodesGroupBySelector
            groupBy={['data.host.name']}
            onGroupByChange={onGroupByChange}
            http={mockHttp}
          />
        </QueryClientProvider>
      </I18nProvider>
    );

    await user.click(screen.getByTestId('episodesGroupBySelectorButton'));
    await waitFor(() => {
      expect(screen.getByTestId('episodesGroupByOption-data.host.name')).toBeInTheDocument();
    });
  });
});
