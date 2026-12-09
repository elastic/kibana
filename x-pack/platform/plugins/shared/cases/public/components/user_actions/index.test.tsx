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

    const mockInfinitePages = (userActions: UserActionUI[], hasNextPage = true) => {
      useInfiniteFindCaseUserActionsMock.mockReturnValue({
        data: { pages: [{ userActions, latestAttachments: [], total: TOTAL, perPage: PER_PAGE }] },
        isLoading: false,
        hasNextPage,
        fetchNextPage: jest.fn(),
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

    it('subtracts nothing when filters make the infinite query load every page', async () => {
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

    it.each(filters)('asks for every match as one list with %s', (_, filter) => {
      renderWithTestingProviders(
        <UserActions
          {...defaultProps}
          userActivityQueryParams={{ ...userActivityQueryParams, ...filter }}
        />
      );

      expect(useInfiniteFindCaseUserActionsMock).toHaveBeenLastCalledWith(
        basicCase.id,
        expect.objectContaining({ ...filter, showAll: true, perPage: 100 }),
        true
      );
    });

    it('does not fetch a separate last page with a type filter', () => {
      renderWithTestingProviders(
        <UserActions
          {...defaultProps}
          userActionsStats={{ ...userActionsStats, total: 50, totalCommentCreations: 30 }}
          userActivityQueryParams={{ ...userActivityQueryParams, type: 'user' }}
        />
      );

      expect(useFindCaseUserActionsMock).toHaveBeenLastCalledWith(
        basicCase.id,
        expect.objectContaining({ type: 'user' }),
        false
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

    it('keeps an activity collapsed when "Show more" loads activities above it', async () => {
      useFindCaseUserActionsMock.mockReturnValue({ data: buildPage([latest]), isLoading: false });
      useInfiniteFindCaseUserActionsMock.mockReturnValue({
        data: { pages: [buildPage([firstOld])] },
        isLoading: false,
        hasNextPage: true,
        fetchNextPage: jest.fn(),
        isFetchingNextPage: false,
      });

      // The default test registry is empty, and an unregistered comment type renders no row.
      const unifiedAttachmentTypeRegistry = new UnifiedAttachmentTypeRegistry();
      unifiedAttachmentTypeRegistry.register(getCommentAttachmentType());

      const { rerender } = renderWithTestingProviders(<UserActions {...defaultProps} />, {
        wrapperProps: { unifiedAttachmentTypeRegistry },
      });

      await screen.findByText('Latest comment');
      await userEvent.click(getToggle('Latest comment'));
      expect(getToggle('Latest comment')).toHaveAttribute('aria-expanded', 'false');

      // What "Show more" does: a second page arrives and is placed above the last page.
      useInfiniteFindCaseUserActionsMock.mockReturnValue({
        data: { pages: [buildPage([firstOld]), buildPage([secondOld, thirdOld])] },
        isLoading: false,
        hasNextPage: false,
        fetchNextPage: jest.fn(),
        isFetchingNextPage: false,
      });
      rerender(<UserActions {...defaultProps} userActionsStats={{ ...userActionsStats }} />);

      expect(await screen.findByText('Third old comment')).toBeInTheDocument();
      expect(getToggle('Latest comment')).toHaveAttribute('aria-expanded', 'false');
      expect(getToggle('First old comment')).toHaveAttribute('aria-expanded', 'true');
      expect(getToggle('Second old comment')).toHaveAttribute('aria-expanded', 'true');
      expect(getToggle('Third old comment')).toHaveAttribute('aria-expanded', 'true');
    });

    it('keeps the row element and keyboard focus of an activity when "Show more" loads activities above it', async () => {
      useFindCaseUserActionsMock.mockReturnValue({ data: buildPage([latest]), isLoading: false });
      useInfiniteFindCaseUserActionsMock.mockReturnValue({
        data: { pages: [buildPage([firstOld])] },
        isLoading: false,
        hasNextPage: true,
        fetchNextPage: jest.fn(),
        isFetchingNextPage: false,
      });

      const unifiedAttachmentTypeRegistry = new UnifiedAttachmentTypeRegistry();
      unifiedAttachmentTypeRegistry.register(getCommentAttachmentType());

      const { rerender } = renderWithTestingProviders(<UserActions {...defaultProps} />, {
        wrapperProps: { unifiedAttachmentTypeRegistry },
      });

      await screen.findByText('Latest comment');
      const latestRowBefore = getRow('Latest comment');
      act(() => getToggle('Latest comment').focus());
      expect(getToggle('Latest comment')).toHaveFocus();

      useInfiniteFindCaseUserActionsMock.mockReturnValue({
        data: { pages: [buildPage([firstOld]), buildPage([secondOld, thirdOld])] },
        isLoading: false,
        hasNextPage: false,
        fetchNextPage: jest.fn(),
        isFetchingNextPage: false,
      });
      rerender(<UserActions {...defaultProps} userActionsStats={{ ...userActionsStats }} />);

      expect(await screen.findByText('Third old comment')).toBeInTheDocument();
      expect(getToggle('Latest comment')).toHaveFocus();
      expect(getRow('Latest comment')).toBe(latestRowBefore);
    });
  });
});
