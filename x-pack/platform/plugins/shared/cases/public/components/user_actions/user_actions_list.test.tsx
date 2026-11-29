/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { basicCase } from '../../containers/mock';
import { UserActionsList } from './user_actions_list';
import { renderWithTestingProviders } from '../../common/mock';
import { ActivityCollapseControls, ActivityCollapseProvider } from './activity_collapse_context';

const actionsHandlerMock = {
  scrollToActivityRef: { current: undefined as ((id: string) => boolean) | undefined },
  loadingCommentIds: [],
  selectedOutlineCommentId: '',
  manageMarkdownEditIds: [],
  commentRefs: { current: {} },
  handleManageMarkdownEditId: jest.fn(),
  handleOutlineComment: jest.fn(),
  handleSaveComment: jest.fn(),
  handleDeleteComment: jest.fn(),
  handleManageQuote: jest.fn(),
  handleUpdate: jest.fn(),
};

const defaultProps = {
  comments: [] as React.ComponentProps<typeof UserActionsList>['comments'],
  commentRefs: { current: {} },
  handleManageQuote: jest.fn(),
  caseData: basicCase,
  userProfiles: new Map(),
  actionsHandler: actionsHandlerMock,
};

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useParams: () => ({ detailName: 'case-id' }),
}));

jest.mock('../../common/lib/kibana');

describe('UserActionsList', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders list correctly', async () => {
    renderWithTestingProviders(<UserActionsList {...defaultProps} />);

    expect(await screen.findByTestId('user-actions-list')).toBeInTheDocument();
  });

  it('renders provided comments', async () => {
    const comments = [
      {
        username: 'elastic',
        children: <div data-test-subj="test-comment">{'Test comment'}</div>,
      },
    ];

    renderWithTestingProviders(<UserActionsList {...defaultProps} comments={comments} />);

    expect(await screen.findByTestId('test-comment')).toBeInTheDocument();
  });

  it('collapses an activity comment without affecting other activities or the comment editor', async () => {
    const comments = [
      {
        username: 'elastic',
        'data-test-subj': 'comment-alert-security.alert',
        children: <div data-test-subj="test-comment">{'Test comment'}</div>,
      },
      {
        username: 'elastic',
        'data-test-subj': 'comment-alert-security.alert',
        children: <div data-test-subj="second-test-comment">{'Second test comment'}</div>,
      },
      {
        username: 'elastic',
        className: 'isEdit',
        children: <div data-test-subj="comment-editor">{'Comment editor'}</div>,
      },
    ];

    renderWithTestingProviders(<UserActionsList {...defaultProps} comments={comments} />);

    await userEvent.click(await screen.findByTestId('case-user-action-collapse-0'));

    // Collapsed, the body is cropped to a preview rather than removed, so the row still says what
    // it holds — and the crop is inert, so nothing inside it is reachable.
    const preview = await screen.findByTestId('case-user-action-preview-0');
    expect(preview).toContainElement(screen.getByTestId('test-comment'));
    // The crop is the inert part; the wrapper stays reachable for the "Show more" control.
    expect(screen.getByTestId('case-user-action-preview-0-crop')).toHaveAttribute('inert');
    expect(screen.queryByTestId('case-user-action-preview-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('second-test-comment')).toBeInTheDocument();
    expect(screen.getByTestId('comment-editor')).toBeInTheDocument();
    expect(screen.queryByTestId('case-user-action-collapse-2')).not.toBeInTheDocument();

    await userEvent.click(await screen.findByTestId('case-user-action-collapse-0'));

    expect(await screen.findByTestId('test-comment')).toBeInTheDocument();
    expect(screen.queryByTestId('case-user-action-preview-0')).not.toBeInTheDocument();
  });

  it('keeps collapse state on the same activity when more activities load above it', async () => {
    const activity = (id: string) => ({
      username: 'elastic',
      activityId: id,
      children: <div data-test-subj={`body-${id}`}>{id}</div>,
    });

    const { rerender } = renderWithTestingProviders(
      <UserActionsList {...defaultProps} comments={[activity('a'), activity('b')]} />
    );

    await userEvent.click(await screen.findByTestId('case-user-action-collapse-1'));
    expect(screen.getByTestId('case-user-action-preview-1')).toContainElement(
      screen.getByTestId('body-b')
    );

    rerender(
      <UserActionsList
        {...defaultProps}
        comments={[activity('a'), activity('loaded'), activity('b')]}
      />
    );

    expect(screen.getByTestId('case-user-action-preview-2')).toContainElement(
      screen.getByTestId('body-b')
    );
    expect(screen.queryByTestId('case-user-action-preview-1')).not.toBeInTheDocument();
  });

  describe('Expand all', () => {
    const twoActivities = [
      { username: 'elastic', activityId: 'a', children: <div>{'a'}</div> },
      { username: 'elastic', activityId: 'b', children: <div>{'b'}</div> },
    ];

    const renderWithControls = (props: Partial<React.ComponentProps<typeof UserActionsList>>) =>
      renderWithTestingProviders(
        <ActivityCollapseProvider>
          <ActivityCollapseControls />
          <UserActionsList {...defaultProps} comments={twoActivities} {...props} />
        </ActivityCollapseProvider>
      );

    it('loads the whole feed when activities are hidden, even with every body expanded', async () => {
      const onShowAll = jest.fn();
      renderWithControls({ hasNextPage: true, onShowAll });

      const expandAll = await screen.findByTestId('case-user-actions-expand-all');
      expect(expandAll).toBeEnabled();

      await userEvent.click(expandAll);

      expect(onShowAll).toHaveBeenCalledWith(true);
    });

    it('collapses activities that load after Collapse all, so one click is enough', async () => {
      const loaded = { username: 'elastic', activityId: 'c', children: <div>{'c'}</div> };
      const { rerender } = renderWithControls({ hasNextPage: true, onShowAll: jest.fn() });

      await userEvent.click(await screen.findByTestId('case-user-actions-collapse-all'));
      expect(screen.getByTestId('case-user-actions-collapse-all')).toBeDisabled();

      rerender(
        <ActivityCollapseProvider>
          <ActivityCollapseControls />
          <UserActionsList
            {...defaultProps}
            comments={[...twoActivities, loaded]}
            hasNextPage={false}
            onShowAll={jest.fn()}
          />
        </ActivityCollapseProvider>
      );

      expect(screen.getByTestId('case-user-action-preview-2')).toBeInTheDocument();
      expect(screen.getByTestId('case-user-actions-collapse-all')).toBeDisabled();
    });

    it('still lets one activity be expanded by hand after Collapse all', async () => {
      renderWithControls({ hasNextPage: false, onShowAll: jest.fn() });

      await userEvent.click(await screen.findByTestId('case-user-actions-collapse-all'));
      await userEvent.click(screen.getByTestId('case-user-action-collapse-0'));

      expect(screen.queryByTestId('case-user-action-preview-0')).not.toBeInTheDocument();
      expect(screen.getByTestId('case-user-action-preview-1')).toBeInTheDocument();
      expect(screen.getByTestId('case-user-actions-collapse-all')).toBeEnabled();
    });

    it('stays disabled when nothing is hidden and every body is expanded', async () => {
      renderWithControls({ hasNextPage: false, onShowAll: jest.fn() });

      expect(await screen.findByTestId('case-user-actions-expand-all')).toBeDisabled();
    });

    it('expands collapsed bodies as well as loading the hidden activities', async () => {
      const onShowAll = jest.fn();
      renderWithControls({ hasNextPage: true, onShowAll });

      await userEvent.click(await screen.findByTestId('case-user-actions-collapse-all'));
      expect(screen.getByTestId('case-user-action-preview-0')).toBeInTheDocument();

      await userEvent.click(screen.getByTestId('case-user-actions-expand-all'));

      expect(onShowAll).toHaveBeenCalledWith(true);
      expect(screen.queryByTestId('case-user-action-preview-0')).not.toBeInTheDocument();
    });
  });

  describe('virtualization', () => {
    const activities = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        username: 'elastic',
        'data-test-subj': `activity-row-${index}`,
        activityId: `activity-id-${index}`,
        children: <div data-test-subj={`row-${index}`}>{`Activity ${index}`}</div>,
      }));
    const editor = {
      username: 'elastic',
      className: 'isEdit',
      activityId: 'newComment',
      children: <div data-test-subj="comment-editor">{'Comment editor'}</div>,
    };

    // jsdom has no layout: give the scroll viewport and each row a height so the window is real.
    const mockLayout = () => {
      jest.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(1000);
      jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(100);
    };

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('renders every row of a short feed', async () => {
      renderWithTestingProviders(<UserActionsList {...defaultProps} comments={activities(50)} />);

      expect(await screen.findByTestId('row-0')).toBeInTheDocument();
      expect(screen.getByTestId('row-49')).toBeInTheDocument();
    });

    it('mounts only the rows near the viewport in a long feed', async () => {
      mockLayout();
      renderWithTestingProviders(<UserActionsList {...defaultProps} comments={activities(500)} />);

      expect(await screen.findByTestId('row-0')).toBeInTheDocument();
      expect(screen.queryByTestId('row-499')).not.toBeInTheDocument();
      expect(screen.getAllByText(/^Activity \d+$/).length).toBeLessThan(50);
    });

    it('tells assistive tech the full size of a long feed and each row position', async () => {
      mockLayout();
      renderWithTestingProviders(<UserActionsList {...defaultProps} comments={activities(500)} />);

      const firstRow = await screen.findByTestId('activity-row-0');
      expect(firstRow).toHaveAttribute('aria-setsize', '500');
      expect(firstRow).toHaveAttribute('aria-posinset', '1');
    });

    it('leaves list semantics alone in a short feed', async () => {
      renderWithTestingProviders(<UserActionsList {...defaultProps} comments={activities(5)} />);

      expect(await screen.findByTestId('activity-row-0')).not.toHaveAttribute('aria-setsize');
    });

    it('lets the outline handler scroll to an activity that is not mounted in a long feed', async () => {
      mockLayout();
      const scrollToActivityRef = { current: undefined as ((id: string) => boolean) | undefined };
      renderWithTestingProviders(
        <UserActionsList
          {...defaultProps}
          comments={activities(500)}
          actionsHandler={{ ...actionsHandlerMock, scrollToActivityRef }}
        />
      );

      expect(await screen.findByTestId('row-0')).toBeInTheDocument();
      expect(scrollToActivityRef.current?.('activity-id-400')).toBe(true);
      expect(scrollToActivityRef.current?.('activity-id-0')).toBe(false);
      expect(scrollToActivityRef.current?.('unknown')).toBe(false);
    });

    it('does not scroll for the outline handler in a short feed, where every row is mounted', async () => {
      const scrollToActivityRef = { current: undefined as ((id: string) => boolean) | undefined };
      renderWithTestingProviders(
        <UserActionsList
          {...defaultProps}
          comments={activities(5)}
          actionsHandler={{ ...actionsHandlerMock, scrollToActivityRef }}
        />
      );

      expect(await screen.findByTestId('row-4')).toBeInTheDocument();
      expect(scrollToActivityRef.current?.('activity-id-4') ?? false).toBe(false);
    });

    it('keeps the comment editor mounted in a long feed while it is off screen', async () => {
      mockLayout();
      renderWithTestingProviders(
        <UserActionsList {...defaultProps} comments={[...activities(500), editor]} />
      );

      expect(await screen.findByTestId('row-0')).toBeInTheDocument();
      expect(screen.queryByTestId('row-499')).not.toBeInTheDocument();
      expect(screen.getByTestId('comment-editor')).toBeInTheDocument();
    });

    it('keeps a comment that is being edited mounted while it is off screen', async () => {
      mockLayout();
      renderWithTestingProviders(
        <UserActionsList
          {...defaultProps}
          comments={activities(500)}
          actionsHandler={{ ...actionsHandlerMock, manageMarkdownEditIds: ['activity-id-400'] }}
        />
      );

      expect(await screen.findByTestId('row-0')).toBeInTheDocument();
      expect(screen.queryByTestId('row-399')).not.toBeInTheDocument();
      expect(screen.getByTestId('row-400')).toBeInTheDocument();
    });
  });
});
