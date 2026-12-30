/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, act, waitFor } from '@testing-library/react';
import { AlertEpisodesTagFilter } from './tag_filter';
import * as inlineFilterPopoverModule from './inline_filter_popover';
import type { ExpressionsStart } from '@kbn/expressions-plugin/public';
import { createMockSpaces } from '../../hooks/test_utils';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import * as useFetchEpisodeTagOptionsModule from '../../hooks/use_fetch_episode_tag_options';
import { TAG_FILTER_SEARCH_LIMIT } from '../../constants';
import userEvent from '@testing-library/user-event';

const InlineFilterPopoverSpy = jest.spyOn(inlineFilterPopoverModule, 'InlineFilterPopover');

jest.mock('../../hooks/use_fetch_episode_tag_options', () => ({
  useFetchEpisodeTagOptions: jest.fn(),
}));

const mockUseFetchEpisodeTagOptions = jest.mocked(
  useFetchEpisodeTagOptionsModule.useFetchEpisodeTagOptions
);

type TagOptionsResult = ReturnType<
  typeof useFetchEpisodeTagOptionsModule.useFetchEpisodeTagOptions
>;

const tagOptionsResult = (
  tags: string[] | undefined,
  { isLoading = false, isIncomplete = false } = {}
): TagOptionsResult =>
  ({
    data: tags ? { tags, isIncomplete } : undefined,
    isLoading,
  }) as unknown as TagOptionsResult;

describe('TagFilter', () => {
  const defaultProps = {
    selectedTags: null as string[] | null,
    onTagsChange: jest.fn(),
    services: {
      expressions: {} as ExpressionsStart,
      http: httpServiceMock.createStartContract(),
      spaces: createMockSpaces(),
    },
    timeRange: { from: 'now-24h', to: 'now' },
    'data-test-subj': 'test-tag-filter',
  };

  const user = userEvent.setup({ delay: null });

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseFetchEpisodeTagOptions.mockReturnValue(tagOptionsResult(['alpha', 'beta']));
  });

  describe('rendering', () => {
    it('renders the filter button with correct label', () => {
      render(<AlertEpisodesTagFilter {...defaultProps} />);
      expect(screen.getByText('Tags')).toBeInTheDocument();
    });

    it('shows hasActiveFilters when tags are selected', () => {
      render(<AlertEpisodesTagFilter {...defaultProps} selectedTags={['alpha']} />);
      const button = screen.getByTestId('test-tag-filter-button');
      expect(button).toHaveClass('euiFilterButton-hasActiveFilters');
    });
  });

  const openPopover = () => user.click(screen.getByTestId('test-tag-filter-button'));

  describe('InlineFilterPopover props', () => {
    it('passes tag options from the hook', async () => {
      render(<AlertEpisodesTagFilter {...defaultProps} />);
      await openPopover();
      expect(InlineFilterPopoverSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          options: [
            { label: 'alpha', value: 'alpha' },
            { label: 'beta', value: 'beta' },
          ],
          singleSelect: false,
        }),
        {}
      );
    });

    it('calls onTagsChange when selection changes', async () => {
      const onTagsChange = jest.fn();
      render(<AlertEpisodesTagFilter {...defaultProps} onTagsChange={onTagsChange} />);
      await openPopover();

      const props = InlineFilterPopoverSpy.mock.calls[0][0];
      act(() => {
        props.onSelectionChange(['alpha', 'beta']);
      });

      expect(onTagsChange).toHaveBeenCalledWith(['alpha', 'beta']);
    });

    it('calls onTagsChange with undefined when cleared', async () => {
      const onTagsChange = jest.fn();
      render(<AlertEpisodesTagFilter {...defaultProps} onTagsChange={onTagsChange} />);
      await openPopover();

      const props = InlineFilterPopoverSpy.mock.calls[0][0];
      act(() => {
        props.onSelectionChange([]);
      });

      expect(onTagsChange).toHaveBeenCalledWith(undefined);
    });
  });

  describe('search', () => {
    const lastOptions = () => InlineFilterPopoverSpy.mock.lastCall?.[0].options;

    beforeEach(() => {
      mockUseFetchEpisodeTagOptions.mockImplementation(({ search }) =>
        tagOptionsResult(search ? ['prod-rule', 'production'] : ['alpha', 'prod-alert'])
      );
    });

    it('searches alert and rule tags with the debounced text', async () => {
      render(<AlertEpisodesTagFilter {...defaultProps} />);
      await openPopover();

      act(() => {
        InlineFilterPopoverSpy.mock.calls[0][0].onSearchChange?.(' prod ');
      });

      await waitFor(() =>
        expect(mockUseFetchEpisodeTagOptions).toHaveBeenCalledWith(
          expect.objectContaining({ search: 'prod' })
        )
      );
      await waitFor(() =>
        expect(lastOptions()).toEqual([
          { label: 'prod-alert', value: 'prod-alert' },
          { label: 'prod-rule', value: 'prod-rule' },
          { label: 'production', value: 'production' },
        ])
      );
    });

    it('keeps selected tags listed while searching', async () => {
      render(<AlertEpisodesTagFilter {...defaultProps} selectedTags={['alpha']} />);
      await openPopover();

      act(() => {
        InlineFilterPopoverSpy.mock.calls[0][0].onSearchChange?.('prod');
      });

      await waitFor(() =>
        expect(lastOptions()).toEqual([
          { label: 'alpha', value: 'alpha' },
          { label: 'prod-alert', value: 'prod-alert' },
          { label: 'prod-rule', value: 'prod-rule' },
          { label: 'production', value: 'production' },
        ])
      );
    });

    it('keeps a selected tag listed when it is not among the default options', async () => {
      render(<AlertEpisodesTagFilter {...defaultProps} selectedTags={['rule-only']} />);
      await openPopover();

      expect(lastOptions()).toEqual([
        { label: 'rule-only', value: 'rule-only' },
        { label: 'alpha', value: 'alpha' },
        { label: 'prod-alert', value: 'prod-alert' },
      ]);
    });

    it('lists the given rule tags after the alert tags without a search', async () => {
      render(<AlertEpisodesTagFilter {...defaultProps} ruleTags={['prod-alert', 'team-a']} />);
      await openPopover();

      expect(lastOptions()).toEqual([
        { label: 'alpha', value: 'alpha' },
        { label: 'prod-alert', value: 'prod-alert' },
        { label: 'team-a', value: 'team-a' },
      ]);
      expect(screen.getByTestId('test-tag-filter-button')).toHaveTextContent('3');
    });

    it('matches the given rule tags locally while searching', async () => {
      render(<AlertEpisodesTagFilter {...defaultProps} ruleTags={['Team-A', 'team-b']} />);
      await openPopover();

      act(() => {
        InlineFilterPopoverSpy.mock.calls[0][0].onSearchChange?.('team-a');
      });

      expect(lastOptions()).toEqual([{ label: 'Team-A', value: 'Team-A' }]);
    });

    it('ranks exact matches, then prefix matches, then matches anywhere', async () => {
      render(<AlertEpisodesTagFilter {...defaultProps} ruleTags={['api-prod', 'Prod']} />);
      await openPopover();

      act(() => {
        InlineFilterPopoverSpy.mock.calls[0][0].onSearchChange?.('prod');
      });

      expect(lastOptions()).toEqual([
        { label: 'Prod', value: 'Prod' },
        { label: 'prod-alert', value: 'prod-alert' },
        { label: 'api-prod', value: 'api-prod' },
      ]);
    });

    it('keeps an exact match that only the search returns ahead of the option cap', async () => {
      const partialMatches = Array.from(
        { length: TAG_FILTER_SEARCH_LIMIT },
        (_, index) => `api-prod-${index}`
      );
      mockUseFetchEpisodeTagOptions.mockImplementation(({ search }) =>
        tagOptionsResult(search ? ['prod'] : partialMatches)
      );
      render(<AlertEpisodesTagFilter {...defaultProps} />);
      await openPopover();

      act(() => {
        InlineFilterPopoverSpy.mock.calls[0][0].onSearchChange?.('prod');
      });

      await waitFor(() => expect(lastOptions()?.[0]).toEqual({ label: 'prod', value: 'prod' }));
      expect(lastOptions()).toHaveLength(TAG_FILTER_SEARCH_LIMIT);
    });

    it('keeps the matching options listed while the search is loading', async () => {
      mockUseFetchEpisodeTagOptions.mockImplementation(({ search }) =>
        search
          ? tagOptionsResult(undefined, { isLoading: true })
          : tagOptionsResult(['alpha', 'prod-alert'])
      );
      render(<AlertEpisodesTagFilter {...defaultProps} />);
      await openPopover();

      act(() => {
        InlineFilterPopoverSpy.mock.calls[0][0].onSearchChange?.('prod');
      });

      await waitFor(() =>
        expect(mockUseFetchEpisodeTagOptions).toHaveBeenCalledWith(
          expect.objectContaining({ search: 'prod' })
        )
      );
      expect(screen.getByText('prod-alert')).toBeInTheDocument();
      expect(screen.queryByText('alpha')).not.toBeInTheDocument();
    });
  });

  describe('incomplete tags', () => {
    it('warns when some default tags could not be loaded', async () => {
      mockUseFetchEpisodeTagOptions.mockReturnValue(
        tagOptionsResult(['alpha'], { isIncomplete: true })
      );
      render(<AlertEpisodesTagFilter {...defaultProps} />);
      await openPopover();

      expect(screen.getByText("Some tags couldn't be loaded.")).toBeInTheDocument();
      expect(screen.getByText('alpha')).toBeInTheDocument();
    });

    it('warns when some searched tags could not be loaded', async () => {
      mockUseFetchEpisodeTagOptions.mockImplementation(({ search }) =>
        search
          ? tagOptionsResult(['prod-alert'], { isIncomplete: true })
          : tagOptionsResult(['alpha'])
      );
      render(<AlertEpisodesTagFilter {...defaultProps} />);
      await openPopover();

      expect(screen.queryByText("Some tags couldn't be loaded.")).not.toBeInTheDocument();

      act(() => {
        InlineFilterPopoverSpy.mock.calls[0][0].onSearchChange?.('prod');
      });

      expect(await screen.findByText("Some tags couldn't be loaded.")).toBeInTheDocument();
    });
  });
});
