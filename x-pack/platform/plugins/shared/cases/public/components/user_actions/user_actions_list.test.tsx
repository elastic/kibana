/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { APP_MAIN_SCROLL_CONTAINER_ID } from '@kbn/core-chrome-layout';

import { basicCase } from '../../containers/mock';
import { ADD_COMMENT_ACTION_ID, MAX_FULLY_RENDERED_ACTIVITIES } from './constants';
import { UserActionsList } from './user_actions_list';
import { mockVirtualizedListLayout, renderWithTestingProviders } from '../../common/mock';

const actionsHandlerMock = {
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
  hasHiddenActivities: false,
  onShowAllActivities: jest.fn(),
};

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useParams: () => ({ detailName: 'case-id' }),
}));

jest.mock('../../common/lib/kibana');

describe('UserActionsList', () => {
  let restoreLayout: () => void;

  beforeEach(() => {
    jest.clearAllMocks();
    restoreLayout = mockVirtualizedListLayout();
  });

  afterEach(() => {
    restoreLayout();
  });

  it('renders list correctly', async () => {
    renderWithTestingProviders(<UserActionsList {...defaultProps} />);

    expect(await screen.findByTestId('user-actions-list')).toBeInTheDocument();
  });

  it('renders provided comments', async () => {
    const comments = [
      {
        actionId: 'first-0',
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
        actionId: 'first-0',
        username: 'elastic',
        'data-test-subj': 'comment-alert-security.alert',
        children: <div data-test-subj="test-comment">{'Test comment'}</div>,
      },
      {
        actionId: 'second-0',
        username: 'elastic',
        'data-test-subj': 'comment-alert-security.alert',
        children: <div data-test-subj="second-test-comment">{'Second test comment'}</div>,
      },
      {
        actionId: 'add-comment',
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

  describe('virtualization', () => {
    const longFeedLength = MAX_FULLY_RENDERED_ACTIVITIES + 1;
    let removePageScroller: (() => void) | undefined;

    afterEach(() => {
      removePageScroller?.();
      removePageScroller = undefined;
    });

    const addPageScroller = (): HTMLElement => {
      const pageScroller = document.createElement('div');
      pageScroller.id = APP_MAIN_SCROLL_CONTAINER_ID;
      // jsdom has no layout. In a browser, content moves up by the distance the page is scrolled.
      const rectSpy = jest
        .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
        .mockImplementation(function (this: HTMLElement) {
          const top = this === pageScroller ? 0 : -pageScroller.scrollTop;
          return {
            x: 0,
            y: top,
            top,
            bottom: top,
            left: 0,
            right: 0,
            width: 0,
            height: 0,
            toJSON: () => ({}),
          };
        });
      document.body.appendChild(pageScroller);
      removePageScroller = () => {
        rectSpy.mockRestore();
        pageScroller.remove();
      };
      return pageScroller;
    };

    it('mounts only the activities near the viewport', async () => {
      const comments = Array.from({ length: longFeedLength }, (_, i) => ({
        actionId: `action-${i}-0`,
        username: 'elastic',
        children: <div>{`Comment number ${i}`}</div>,
      }));

      renderWithTestingProviders(<UserActionsList {...defaultProps} comments={comments} />);

      const list = await screen.findByTestId('user-actions-list');
      const rows = within(list).getAllByRole('listitem');

      expect(rows.length).toBeLessThan(20);
      expect(screen.getByText('Comment number 0')).toBeInTheDocument();
      expect(screen.queryByText('Comment number 199')).not.toBeInTheDocument();
    });

    it('mounts every activity of a short feed', async () => {
      const comments = Array.from({ length: MAX_FULLY_RENDERED_ACTIVITIES }, (_, i) => ({
        actionId: `action-${i}-0`,
        username: 'elastic',
        children: <div>{`Comment number ${i}`}</div>,
      }));

      renderWithTestingProviders(<UserActionsList {...defaultProps} comments={comments} />);

      const list = await screen.findByTestId('user-actions-list');

      expect(within(list).getAllByRole('listitem')).toHaveLength(MAX_FULLY_RENDERED_ACTIVITIES);
      expect(
        screen.getByText(`Comment number ${MAX_FULLY_RENDERED_ACTIVITIES - 1}`)
      ).toBeInTheDocument();
    });

    it('uses the measured row height, not the estimate, to decide which activities to mount', async () => {
      // Rows are 50 px tall here (see mockVirtualizedListLayout), far below the estimate.
      const comments = Array.from({ length: longFeedLength }, (_, i) => ({
        actionId: `action-${i}-0`,
        username: 'elastic',
        children: <div>{`Comment number ${i}`}</div>,
      }));

      renderWithTestingProviders(<UserActionsList {...defaultProps} comments={comments} />);

      // 400 px of viewport holds 6 rows of 50 px + 24 px gap, but only 2 rows of the estimated size.
      expect(await screen.findByText('Comment number 8')).toBeInTheDocument();
      expect(screen.queryByText('Comment number 199')).not.toBeInTheDocument();
    });

    it('keeps the comment editor mounted when it is far outside the viewport', async () => {
      const comments = [
        ...Array.from({ length: longFeedLength }, (_, i) => ({
          actionId: `action-${i}-0`,
          username: 'elastic',
          children: <div>{`Comment number ${i}`}</div>,
        })),
        {
          actionId: ADD_COMMENT_ACTION_ID,
          username: 'elastic',
          className: 'isEdit',
          children: <textarea data-test-subj="comment-editor" />,
        },
      ];

      renderWithTestingProviders(<UserActionsList {...defaultProps} comments={comments} />);

      expect(await screen.findByText('Comment number 0')).toBeInTheDocument();
      expect(screen.queryByText('Comment number 199')).not.toBeInTheDocument();
      expect(screen.getByTestId('comment-editor')).toBeInTheDocument();

      const list = screen.getByTestId('user-actions-list');
      expect(within(list).getAllByRole('listitem').length).toBeLessThan(20);
    });

    it('keeps comments in edit mode mounted when they are far outside the viewport', async () => {
      const comments = Array.from({ length: longFeedLength }, (_, i) => ({
        actionId: `action-${i}-0`,
        linkId: `comment-${i}`,
        username: 'elastic',
        children: <div>{`Comment number ${i}`}</div>,
      }));

      renderWithTestingProviders(
        <UserActionsList
          {...defaultProps}
          comments={comments}
          actionsHandler={{
            ...actionsHandlerMock,
            manageMarkdownEditIds: ['comment-180', 'comment-150'],
          }}
        />
      );

      expect(await screen.findByText('Comment number 0')).toBeInTheDocument();
      expect(screen.getByText('Comment number 150')).toBeInTheDocument();
      expect(screen.getByText('Comment number 180')).toBeInTheDocument();
      expect(screen.queryByText('Comment number 151')).not.toBeInTheDocument();
      expect(screen.queryByText('Comment number 199')).not.toBeInTheDocument();

      const rows = within(screen.getByTestId('user-actions-list')).getAllByRole('listitem');
      const rowIndexes = rows.map((row) => Number(row.getAttribute('data-index')));
      expect(rows.length).toBeLessThan(20);
      expect(rowIndexes.slice(-2)).toEqual([150, 180]);
      expect(rowIndexes).toEqual([...new Set(rowIndexes)].sort((a, b) => a - b));
    });

    it('scrolls to the outlined activity when it is not mounted', async () => {
      const pageScroller = addPageScroller();
      // jsdom does not implement scrollTo and has no scroll height. A browser reports the scroll later.
      Object.defineProperty(pageScroller, 'scrollHeight', { value: 100000 });
      pageScroller.scrollTo = (options?: ScrollToOptions | number) => {
        const top = typeof options === 'object' ? (options.top ?? 0) : 0;
        window.setTimeout(() => fireEvent.scroll(pageScroller, { target: { scrollTop: top } }));
      };

      const comments = Array.from({ length: longFeedLength }, (_, i) => ({
        actionId: `action-${i}-0`,
        linkId: `comment-${i}`,
        username: 'elastic',
        children: <div>{`Comment number ${i}`}</div>,
      }));

      const { rerender } = renderWithTestingProviders(
        <UserActionsList {...defaultProps} comments={comments} />
      );

      expect(await screen.findByText('Comment number 0')).toBeInTheDocument();
      expect(screen.queryByText('Comment number 150')).not.toBeInTheDocument();

      rerender(
        <UserActionsList
          {...defaultProps}
          comments={comments}
          actionsHandler={{ ...actionsHandlerMock, selectedOutlineCommentId: 'comment-150' }}
        />
      );

      // The first jump uses estimated heights; the virtualizer corrects it as rows get measured.
      await waitFor(() => {
        expect(screen.getByText('Comment number 150')).toBeInTheDocument();
      });
      expect(screen.queryByText('Comment number 0')).not.toBeInTheDocument();
    });

    it('mounts other activities when the page scroll container is scrolled', async () => {
      const pageScroller = addPageScroller();

      const comments = Array.from({ length: longFeedLength }, (_, i) => ({
        actionId: `action-${i}-0`,
        username: 'elastic',
        children: <div>{`Comment number ${i}`}</div>,
      }));

      renderWithTestingProviders(<UserActionsList {...defaultProps} comments={comments} />);

      expect(await screen.findByText('Comment number 0')).toBeInTheDocument();

      fireEvent.scroll(pageScroller, { target: { scrollTop: 20000 } });

      await waitFor(() => {
        expect(screen.queryByText('Comment number 0')).not.toBeInTheDocument();
      });
      const list = screen.getByTestId('user-actions-list');
      const rows = within(list).getAllByRole('listitem');
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.length).toBeLessThan(20);
    });
  });
});
