/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { UserActions } from '.';
import { ActivityCollapseControls, ActivityCollapseProvider } from './activity_collapse_context';
import { basicCase, basicCommentUnified, getUserAction } from '../../containers/mock';
import { UserActionActions } from '../../../common/types/domain';
import { getCaseConnectorsMockResponse } from '../../common/mock/connectors';
import { casesConfigurationsMock } from '../../containers/configure/mock';
import { useInfiniteFindCaseUserActions } from '../../containers/use_infinite_find_case_user_actions';
import { useFindCaseUserActions } from '../../containers/use_find_case_user_actions';
import { useGetCaseConnectors } from '../../containers/use_get_case_connectors';
import { useGetCaseUsers } from '../../containers/use_get_case_users';
import { useGetCaseConfiguration } from '../../containers/configure/use_get_case_configuration';
import { useGetCurrentUserProfile } from '../../containers/user_profiles/use_get_current_user_profile';
import { mockVirtualizedListLayout, renderWithTestingProviders } from '../../common/mock';
import { UnifiedAttachmentTypeRegistry } from '../../client/attachment_framework/unified_attachment_registry';
import { getCommentAttachmentType } from '../attachments/comment';
import type { CaseUserActionsStats, UserActionUI } from '../../containers/types';
import type { UserActivityParams } from '../user_actions_activity_bar/types';

jest.mock('../../containers/use_infinite_find_case_user_actions');
jest.mock('../../containers/use_find_case_user_actions');
jest.mock('../../containers/use_get_case_connectors');
jest.mock('../../containers/use_get_case_users');
jest.mock('../../containers/configure/use_get_case_configuration');
jest.mock('../../containers/user_profiles/use_get_current_user_profile');
jest.mock('../../common/lib/kibana');
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useParams: () => ({ detailName: 'case-id' }),
}));

const useInfiniteFindCaseUserActionsMock = useInfiniteFindCaseUserActions as jest.Mock;
const useFindCaseUserActionsMock = useFindCaseUserActions as jest.Mock;
const useGetCaseConnectorsMock = useGetCaseConnectors as jest.Mock;
const useGetCaseUsersMock = useGetCaseUsers as jest.Mock;
const useGetCaseConfigurationMock = useGetCaseConfiguration as jest.Mock;
const useGetCurrentUserProfileMock = useGetCurrentUserProfile as jest.Mock;

const userActionsStats: CaseUserActionsStats = {
  total: 5,
  totalDeletions: 0,
  totalComments: 2,
  totalCommentDeletions: 0,
  totalCommentCreations: 2,
  totalHiddenCommentUpdates: 0,
  totalOtherActions: 3,
  totalOtherActionDeletions: 0,
};

const userActivityQueryParams: UserActivityParams = {
  type: 'all',
  sortOrder: 'asc',
  page: 1,
  perPage: 10,
};

const defaultProps = {
  data: basicCase,
  userActivityQueryParams,
  userActionsStats,
  statusActionButton: null,
  attachActionButton: null,
  onUpdateField: jest.fn(),
  onShowAllActivities: jest.fn(),
};

describe('UserActions (redesign)', () => {
  let restoreLayout: () => void;

  afterEach(() => {
    restoreLayout();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    restoreLayout = mockVirtualizedListLayout();
    useGetCaseConnectorsMock.mockReturnValue({ data: getCaseConnectorsMockResponse() });
    useGetCaseUsersMock.mockReturnValue({ data: undefined });
    useGetCaseConfigurationMock.mockReturnValue({ data: casesConfigurationsMock });
    useGetCurrentUserProfileMock.mockReturnValue({ data: undefined });
    useInfiniteFindCaseUserActionsMock.mockReturnValue({
      data: { pages: [] },
      isLoading: false,
      hasNextPage: false,
      fetchNextPage: jest.fn(),
      isFetchingNextPage: false,
    });
    useFindCaseUserActionsMock.mockReturnValue({
      data: { userActions: [], latestAttachments: [] },
      isLoading: false,
    });
  });

  it('renders the user actions list when loaded', async () => {
    renderWithTestingProviders(<UserActions {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByTestId('user-actions-list')).toBeInTheDocument();
    });
  });

  it('shows loading skeleton while data is loading', () => {
    useInfiniteFindCaseUserActionsMock.mockReturnValue({
      data: undefined,
      isLoading: true,
      hasNextPage: false,
      fetchNextPage: jest.fn(),
      isFetchingNextPage: false,
    });
    useFindCaseUserActionsMock.mockReturnValue({
      data: undefined,
      isLoading: true,
    });

    renderWithTestingProviders(<UserActions {...defaultProps} />);

    expect(screen.getByTestId('user-actions-loading')).toBeInTheDocument();
  });

  it('renders the comment list container', async () => {
    renderWithTestingProviders(<UserActions {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByTestId('user-actions-list')).toBeInTheDocument();
    });
  });

  describe('no search results', () => {
    it('shows the empty prompt when a search filter has no matches', async () => {
      useInfiniteFindCaseUserActionsMock.mockReturnValue({
        data: { pages: [{ userActions: [], latestAttachments: [], total: 0 }] },
        isLoading: false,
        hasNextPage: false,
        fetchNextPage: jest.fn(),
        isFetchingNextPage: false,
      });

      renderWithTestingProviders(
        <UserActions
          {...defaultProps}
          userActivityQueryParams={{ ...userActivityQueryParams, search: 'no matches' }}
        />
      );

      await waitFor(() => {
        expect(screen.getByTestId('user-actions-no-search-results')).toBeInTheDocument();
      });
      // The "add comment" UI (rendered via UserActionsList) must remain
      // usable even when the current filters match nothing.
      expect(screen.getByTestId('user-actions-list')).toBeInTheDocument();
    });

    it('shows the empty prompt when an author filter has no matches', async () => {
      useInfiniteFindCaseUserActionsMock.mockReturnValue({
        data: { pages: [{ userActions: [], latestAttachments: [], total: 0 }] },
        isLoading: false,
        hasNextPage: false,
        fetchNextPage: jest.fn(),
        isFetchingNextPage: false,
      });

      renderWithTestingProviders(
        <UserActions
          {...defaultProps}
          userActivityQueryParams={{ ...userActivityQueryParams, authors: ['elastic'] }}
        />
      );

      await waitFor(() => {
        expect(screen.getByTestId('user-actions-no-search-results')).toBeInTheDocument();
      });
    });

    it('shows the empty prompt when filtering by type only has no matches', async () => {
      useInfiniteFindCaseUserActionsMock.mockReturnValue({
        data: { pages: [{ userActions: [], latestAttachments: [], total: 0 }] },
        isLoading: false,
        hasNextPage: false,
        fetchNextPage: jest.fn(),
        isFetchingNextPage: false,
      });

      renderWithTestingProviders(
        <UserActions
          {...defaultProps}
          userActivityQueryParams={{ ...userActivityQueryParams, type: 'action' }}
        />
      );

      await waitFor(() => {
        expect(screen.getByTestId('user-actions-no-search-results')).toBeInTheDocument();
      });
    });

    it('does not show the empty prompt when there are matches', async () => {
      useInfiniteFindCaseUserActionsMock.mockReturnValue({
        data: { pages: [{ userActions: [{ id: '1' }], latestAttachments: [], total: 1 }] },
        isLoading: false,
        hasNextPage: false,
        fetchNextPage: jest.fn(),
        isFetchingNextPage: false,
      });

      renderWithTestingProviders(
        <UserActions
          {...defaultProps}
          userActivityQueryParams={{ ...userActivityQueryParams, search: 'matches' }}
        />
      );

      await waitFor(() => {
        expect(screen.getByTestId('user-actions-list')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('user-actions-no-search-results')).not.toBeInTheDocument();
    });

    it('does not show the empty prompt when no filter is active, even with zero user actions', async () => {
      useInfiniteFindCaseUserActionsMock.mockReturnValue({
        data: { pages: [{ userActions: [], latestAttachments: [], total: 0 }] },
        isLoading: false,
        hasNextPage: false,
        fetchNextPage: jest.fn(),
        isFetchingNextPage: false,
      });

      renderWithTestingProviders(<UserActions {...defaultProps} />);

      await waitFor(() => {
        expect(screen.getByTestId('user-actions-list')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('user-actions-no-search-results')).not.toBeInTheDocument();
    });

    it('does not show the empty prompt while results are still loading', () => {
      useInfiniteFindCaseUserActionsMock.mockReturnValue({
        data: undefined,
        isLoading: true,
        hasNextPage: false,
        fetchNextPage: jest.fn(),
        isFetchingNextPage: false,
      });

      renderWithTestingProviders(
        <UserActions
          {...defaultProps}
          userActivityQueryParams={{ ...userActivityQueryParams, search: 'no matches yet' }}
        />
      );

      expect(screen.queryByTestId('user-actions-no-search-results')).not.toBeInTheDocument();
    });
  });

  describe('"more activities" counter', () => {
    const PER_PAGE = 10;
    const TOTAL = 45;

    const buildTitleActions = (prefix: string, count: number): UserActionUI[] =>
      Array.from({ length: count }, (_, index) =>
        getUserAction('title', UserActionActions.update, { id: `${prefix}-${index}` })
      );

    const mockInfinitePages = (
      userActions: UserActionUI[],
      hasNextPage = true,
      fetchNextPage = jest.fn()
    ) => {
      useInfiniteFindCaseUserActionsMock.mockReturnValue({
        data: { pages: [{ userActions, latestAttachments: [], total: TOTAL, perPage: PER_PAGE }] },
        isLoading: false,
        hasNextPage,
        fetchNextPage,
        isFetchingNextPage: false,
      });
    };

    const mockLastPage = (userActions: UserActionUI[]) => {
      useFindCaseUserActionsMock.mockReturnValue({
        data: { userActions, latestAttachments: [] },
        isLoading: false,
      });
    };

    const bigCaseStats: CaseUserActionsStats = { ...userActionsStats, total: TOTAL };

    it('does not count the separately fetched last page as hidden', async () => {
      mockInfinitePages(buildTitleActions('infinite', PER_PAGE));
      mockLastPage(buildTitleActions('last', 5));

      renderWithTestingProviders(<UserActions {...defaultProps} userActionsStats={bigCaseStats} />);

      expect(await screen.findByText('Show 30 more activities')).toBeInTheDocument();
    });

    it('still excludes the last page when one of its actions renders no row', async () => {
      const settingsWithoutKnownFields = getUserAction('settings', UserActionActions.update, {
        id: 'unrenderable-settings',
        payload: { settings: {} },
      });
      mockInfinitePages(buildTitleActions('infinite', PER_PAGE));
      mockLastPage([...buildTitleActions('last', 4), settingsWithoutKnownFields]);

      renderWithTestingProviders(<UserActions {...defaultProps} userActionsStats={bigCaseStats} />);

      expect(await screen.findByText('Show 30 more activities')).toBeInTheDocument();
    });

    it('subtracts nothing when a filter makes the infinite query load the last page too', async () => {
      mockInfinitePages(buildTitleActions('infinite', PER_PAGE));

      renderWithTestingProviders(
        <UserActions
          {...defaultProps}
          userActionsStats={bigCaseStats}
          userActivityQueryParams={{ ...userActivityQueryParams, authors: ['elastic'] }}
        />
      );

      expect(await screen.findByText('Show 35 more activities')).toBeInTheDocument();
    });

    it('loads every hidden activity instead of the next page when clicked', async () => {
      const fetchNextPage = jest.fn();
      const onShowAllActivities = jest.fn();
      mockInfinitePages(buildTitleActions('infinite', PER_PAGE), true, fetchNextPage);
      mockLastPage(buildTitleActions('last', 5));

      renderWithTestingProviders(
        <UserActions
          {...defaultProps}
          userActionsStats={bigCaseStats}
          onShowAllActivities={onShowAllActivities}
        />
      );

      await userEvent.click(await screen.findByTestId('cases-show-more-user-actions'));

      expect(onShowAllActivities).toHaveBeenCalledTimes(1);
      expect(fetchNextPage).not.toHaveBeenCalled();
    });

    it.each([
      ['"Show N more"', 'cases-show-more-user-actions'],
      ['"Expand all"', 'case-user-actions-expand-all'],
    ])('retries the failed page when %s is clicked while show all is on', async (_, control) => {
      const fetchNextPage = jest.fn();
      const onShowAllActivities = jest.fn();
      useInfiniteFindCaseUserActionsMock.mockReturnValue({
        data: {
          pages: [{ userActions: buildTitleActions('infinite', PER_PAGE), total: TOTAL }],
        },
        isLoading: false,
        isError: true,
        hasNextPage: true,
        fetchNextPage,
        isFetchingNextPage: false,
      });

      renderWithTestingProviders(
        <ActivityCollapseProvider>
          <ActivityCollapseControls />
          <UserActions
            {...defaultProps}
            userActionsStats={bigCaseStats}
            userActivityQueryParams={{ ...userActivityQueryParams, perPage: 100, showAll: true }}
            onShowAllActivities={onShowAllActivities}
          />
        </ActivityCollapseProvider>
      );

      await userEvent.click(await screen.findByTestId(control));

      expect(fetchNextPage).toHaveBeenCalledTimes(1);
      expect(fetchNextPage).toHaveBeenCalledWith({ cancelRefetch: false });
      expect(onShowAllActivities).not.toHaveBeenCalled();
    });

    it('does not retry from "Show N more" while show all is on and no page has failed', async () => {
      const fetchNextPage = jest.fn();
      const onShowAllActivities = jest.fn();
      mockInfinitePages(buildTitleActions('infinite', PER_PAGE), true, fetchNextPage);

      renderWithTestingProviders(
        <UserActions
          {...defaultProps}
          userActionsStats={bigCaseStats}
          userActivityQueryParams={{ ...userActivityQueryParams, perPage: 100, showAll: true }}
          onShowAllActivities={onShowAllActivities}
        />
      );

      await userEvent.click(await screen.findByTestId('cases-show-more-user-actions'));

      expect(fetchNextPage).not.toHaveBeenCalledWith({ cancelRefetch: false });
      expect(onShowAllActivities).toHaveBeenCalledTimes(1);
    });

    describe('"Showing X of Y" count', () => {
      const renderWithControls = () =>
        renderWithTestingProviders(
          <ActivityCollapseProvider>
            <ActivityCollapseControls />
            <UserActions {...defaultProps} userActionsStats={bigCaseStats} />
          </ActivityCollapseProvider>
        );

      it('counts the last page as shown once it has loaded', async () => {
        mockInfinitePages(buildTitleActions('infinite', PER_PAGE));
        mockLastPage(buildTitleActions('last', 5));

        renderWithControls();

        expect(await screen.findByTestId('case-user-actions-showing-count')).toHaveTextContent(
          'Showing 15 of 45 activities'
        );
      });

      it('shows no count while the last page is still loading', async () => {
        mockInfinitePages(buildTitleActions('infinite', PER_PAGE));
        useFindCaseUserActionsMock.mockReturnValue({ data: undefined, isLoading: true });

        renderWithControls();

        await waitFor(() => {
          expect(screen.getByTestId('user-actions-loading')).toBeInTheDocument();
        });
        expect(screen.queryByTestId('case-user-actions-showing-count')).not.toBeInTheDocument();
      });
    });
  });

  describe('filters', () => {
    const filters: Array<[string, Partial<UserActivityParams>]> = [
      ['a search', { search: 'foo' }],
      ['an author filter', { authors: ['elastic'] }],
      ['a source filter', { sources: ['none'] }],
      ['a type filter', { type: 'user' }],
    ];

    it.each(filters)('does not load every match by itself with %s', (_, filter) => {
      renderWithTestingProviders(
        <UserActions
          {...defaultProps}
          userActivityQueryParams={{ ...userActivityQueryParams, ...filter }}
        />
      );

      expect(useInfiniteFindCaseUserActionsMock).toHaveBeenLastCalledWith(
        basicCase.id,
        { ...userActivityQueryParams, ...filter },
        true
      );
    });

    it('keeps the default pages without a filter', () => {
      renderWithTestingProviders(<UserActions {...defaultProps} />);

      expect(useInfiniteFindCaseUserActionsMock).toHaveBeenLastCalledWith(
        basicCase.id,
        userActivityQueryParams,
        true
      );
    });
  });

  describe('collapse state', () => {
    const buildComment = (id: string, content: string) => ({
      userAction: getUserAction('comment', 'create', { id: `action-${id}`, commentId: id }),
      attachment: { ...basicCommentUnified, id, data: { content } },
    });

    const firstOld = buildComment('old-1', 'First old comment');
    const secondOld = buildComment('old-2', 'Second old comment');
    const thirdOld = buildComment('old-3', 'Third old comment');
    const latest = buildComment('latest', 'Latest comment');

    const buildPage = (comments: Array<ReturnType<typeof buildComment>>) => ({
      userActions: comments.map(({ userAction }) => userAction),
      latestAttachments: comments.map(({ attachment }) => attachment),
      total: 4,
    });

    const getRow = (text: string): HTMLElement => {
      const row = screen
        .getAllByRole('listitem')
        .find((item) => within(item).queryByText(text) != null);
      if (row == null) {
        throw new Error(`No feed row contains "${text}"`);
      }
      return row;
    };

    const getToggle = (text: string) =>
      within(getRow(text)).getByTestId(/^case-user-action-collapse-/);

    const showAllParams: UserActivityParams = {
      ...userActivityQueryParams,
      perPage: 100,
      showAll: true,
    };

    // The feed before the click: page 1 above the "Show N more" row, the last page below it.
    const mockPagedFeed = () => {
      useFindCaseUserActionsMock.mockReturnValue({ data: buildPage([latest]), isLoading: false });
      useInfiniteFindCaseUserActionsMock.mockReturnValue({
        data: { pages: [buildPage([firstOld])] },
        isLoading: false,
        hasNextPage: true,
        fetchNextPage: jest.fn(),
        isFetchingNextPage: false,
      });
    };

    // Show all is on and its first page is loading: the query still returns the old rows, but
    // reports no next page, because react-query reads it from the new query's empty data.
    // The last-page query is off and has no data for its new key.
    const mockShowAllLoading = () => {
      useFindCaseUserActionsMock.mockReturnValue({ data: undefined, isLoading: true });
      useInfiniteFindCaseUserActionsMock.mockReturnValue({
        data: { pages: [buildPage([firstOld])] },
        isLoading: false,
        isPreviousData: true,
        hasNextPage: undefined,
        fetchNextPage: jest.fn(),
        isFetchingNextPage: false,
      });
    };

    const mockShowAllLoaded = () => {
      useInfiniteFindCaseUserActionsMock.mockReturnValue({
        data: { pages: [buildPage([firstOld, secondOld, thirdOld, latest])] },
        isLoading: false,
        hasNextPage: false,
        fetchNextPage: jest.fn(),
        isFetchingNextPage: false,
      });
    };

    const renderFeed = () => {
      // The default test registry is empty, and an unregistered comment type renders no row.
      const unifiedAttachmentTypeRegistry = new UnifiedAttachmentTypeRegistry();
      unifiedAttachmentTypeRegistry.register(getCommentAttachmentType());
      const onShowAllActivities = jest.fn();

      const { rerender } = renderWithTestingProviders(
        <UserActions {...defaultProps} onShowAllActivities={onShowAllActivities} />,
        { wrapperProps: { unifiedAttachmentTypeRegistry } }
      );

      const showAll = async () => {
        await userEvent.click(screen.getByTestId('cases-show-more-user-actions'));
        expect(onShowAllActivities).toHaveBeenCalledTimes(1);
        mockShowAllLoading();
        rerender(
          <UserActions
            {...defaultProps}
            onShowAllActivities={onShowAllActivities}
            userActivityQueryParams={showAllParams}
          />
        );
      };

      // Show all has its first page and is fetching the next one; the last-page query is off.
      const loadFirstShowAllPage = () => {
        useInfiniteFindCaseUserActionsMock.mockReturnValue({
          data: { pages: [buildPage([firstOld, secondOld])] },
          isLoading: false,
          hasNextPage: true,
          fetchNextPage: jest.fn(),
          isFetchingNextPage: true,
        });
        rerender(
          <UserActions
            {...defaultProps}
            onShowAllActivities={onShowAllActivities}
            userActivityQueryParams={showAllParams}
            userActionsStats={{ ...userActionsStats }}
          />
        );
      };

      // A new stats object stands in for the query update that re-renders the memoized feed.
      const finishLoading = () => {
        mockShowAllLoaded();
        rerender(
          <UserActions
            {...defaultProps}
            onShowAllActivities={onShowAllActivities}
            userActivityQueryParams={showAllParams}
            userActionsStats={{ ...userActionsStats }}
          />
        );
      };

      // Show all from elsewhere, such as Expand all or a deep link, without clicking "Show N more".
      const showAllWithoutClick = () => {
        mockShowAllLoading();
        rerender(
          <UserActions
            {...defaultProps}
            onShowAllActivities={onShowAllActivities}
            userActivityQueryParams={showAllParams}
          />
        );
      };

      return { showAll, showAllWithoutClick, loadFirstShowAllPage, finishLoading };
    };

    it('keeps the newest activities on screen until show all has every page', async () => {
      mockPagedFeed();
      const { showAll, loadFirstShowAllPage, finishLoading } = renderFeed();
      await screen.findByText('Latest comment');

      await showAll();
      loadFirstShowAllPage();
      expect(await screen.findByText('Second old comment')).toBeInTheDocument();
      expect(screen.getByText('Latest comment')).toBeInTheDocument();
      expect(screen.getByTestId('cases-show-more-user-actions')).toBeDisabled();

      finishLoading();
      expect(await screen.findByText('Third old comment')).toBeInTheDocument();
      expect(screen.getAllByText('Latest comment')).toHaveLength(1);
      expect(screen.queryByTestId('cases-show-more-user-actions')).not.toBeInTheDocument();
    });

    it('keeps activities collapsed, their row elements and focus when "Show N more" shows all', async () => {
      mockPagedFeed();
      const { showAll, finishLoading } = renderFeed();

      await screen.findByText('Latest comment');
      const firstRowBefore = getRow('First old comment');
      await userEvent.click(getToggle('First old comment'));
      await userEvent.click(getToggle('Latest comment'));

      await showAll();
      expect(screen.queryByTestId('user-actions-loading')).not.toBeInTheDocument();
      expect(getToggle('First old comment')).toHaveAttribute('aria-expanded', 'false');
      expect(getToggle('Latest comment')).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByTestId('cases-show-more-user-actions')).toBeDisabled();
      act(() => getToggle('First old comment').focus());
      expect(getRow('First old comment')).toBe(firstRowBefore);

      finishLoading();
      expect(await screen.findByText('Third old comment')).toBeInTheDocument();
      expect(getToggle('First old comment')).toHaveFocus();
      expect(getRow('First old comment')).toBe(firstRowBefore);
      expect(getToggle('First old comment')).toHaveAttribute('aria-expanded', 'false');
      expect(getToggle('Latest comment')).toHaveAttribute('aria-expanded', 'false');
      expect(getToggle('Second old comment')).toHaveAttribute('aria-expanded', 'true');
      expect(getToggle('Third old comment')).toHaveAttribute('aria-expanded', 'true');
    });

    it('moves focus to the first activity that "Show N more" revealed', async () => {
      mockPagedFeed();
      const { showAll, finishLoading } = renderFeed();
      await screen.findByText('First old comment');

      await showAll();
      finishLoading();

      expect(await screen.findByText('Second old comment')).toBeInTheDocument();
      await waitFor(() => expect(getRow('Second old comment')).toHaveFocus());
    });

    it('leaves focus alone when show all starts without "Show N more"', async () => {
      mockPagedFeed();
      const { showAllWithoutClick, finishLoading } = renderFeed();
      await screen.findByText('First old comment');

      showAllWithoutClick();
      finishLoading();

      expect(await screen.findByText('Second old comment')).toBeInTheDocument();
      expect(document.body).toHaveFocus();
    });
  });
});
