/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import type { EuiThemeComputed } from '@elastic/eui';

import { useBuildUserActions } from './use_build_user_actions';
import { builderMap } from '../builder';
import { basicCase, getUserAction } from '../../../containers/mock';
import { casesConfigurationsMock } from '../../../containers/configure/mock';
import { getCaseConnectorsMockResponse } from '../../../common/mock/connectors';
import { UnifiedAttachmentTypeRegistry } from '../../../client/attachment_framework/unified_attachment_registry';
import { allCasesPermissions } from '../../../common/mock';
import { UserActionTypes } from '../../../../common/types/domain';
import type { AttachmentUIV2, UserActionUI } from '../../../containers/types';

jest.mock('../builder');

const builderMapMock = jest.mocked(builderMap);

const page = (userActions: UserActionUI[]) => ({ userActions, latestAttachments: [] });

const defaultArgs = {
  pages: [],
  caseData: basicCase,
  casesConfiguration: casesConfigurationsMock,
  caseConnectors: getCaseConnectorsMockResponse(),
  userProfiles: new Map(),
  currentUserProfile: undefined,
  appId: 'securitySolution',
  unifiedAttachmentTypeRegistry: new UnifiedAttachmentTypeRegistry(),
  permissions: allCasesPermissions(),
  manageMarkdownEditIds: [],
  selectedOutlineCommentId: '',
  loadingCommentIds: [],
  euiTheme: {} as EuiThemeComputed<{}>,
  handleOutlineComment: jest.fn(),
  handleDeleteComment: jest.fn(),
};

describe('useBuildUserActions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns empty array when there are no pages', () => {
    const { result } = renderHook(() => useBuildUserActions(defaultArgs));

    expect(result.current).toEqual([]);
  });

  it('skips unsupported user action types', () => {
    const unsupportedAction = getUserAction(UserActionTypes.delete_case, 'delete');

    const { result } = renderHook(() =>
      useBuildUserActions({ ...defaultArgs, pages: [page([unsupportedAction])] })
    );

    expect(result.current).toEqual([]);
  });

  it('builds comment props from supported user actions', () => {
    const commentAction = getUserAction(UserActionTypes.comment, 'create');
    const mockBuiltComment = { username: 'elastic', children: null };
    const buildMock = jest.fn().mockReturnValue([mockBuiltComment]);

    builderMapMock.comment.mockReturnValue({ build: buildMock });

    const { result } = renderHook(() =>
      useBuildUserActions({ ...defaultArgs, pages: [page([commentAction])] })
    );

    expect(result.current).toHaveLength(1);
    expect(result.current[0]).toEqual({ ...mockBuiltComment, activityId: commentAction.commentId });
    expect(builderMapMock.comment).toHaveBeenCalled();
  });

  it('ids a comment creation by its attachment id and other actions by their user action id', () => {
    const createComment = getUserAction(UserActionTypes.comment, 'create');
    const updateComment = getUserAction(UserActionTypes.comment, 'update');
    const updateTitle = getUserAction(UserActionTypes.title, 'update');

    builderMapMock.comment.mockReturnValue({ build: () => [{ username: 'elastic' }] });
    builderMapMock.title.mockReturnValue({ build: () => [{ username: 'elastic' }] });

    const { result } = renderHook(() =>
      useBuildUserActions({
        ...defaultArgs,
        pages: [page([createComment, updateComment, updateTitle])],
      })
    );

    expect(createComment.commentId).toBeTruthy();
    expect(result.current.map(({ activityId }) => activityId)).toEqual([
      createComment.commentId,
      updateComment.id,
      updateTitle.id,
    ]);
  });

  it('gives each extra row of one user action its own id', () => {
    const pushed = getUserAction(UserActionTypes.pushed, 'push_to_service');

    builderMapMock.pushed.mockReturnValue({
      build: () => [{ username: 'elastic' }, { username: '' }, { username: '' }],
    });

    const { result } = renderHook(() =>
      useBuildUserActions({ ...defaultArgs, pages: [page([pushed])] })
    );

    expect(result.current.map(({ activityId }) => activityId)).toEqual([
      pushed.id,
      `${pushed.id}-1`,
      `${pushed.id}-2`,
    ]);
  });

  it('accumulates results from multiple user actions', () => {
    const action1 = getUserAction(UserActionTypes.comment, 'create');
    const action2 = getUserAction(UserActionTypes.title, 'update');

    const buildMock1 = jest.fn().mockReturnValue([{ username: 'user1' }]);
    const buildMock2 = jest.fn().mockReturnValue([{ username: 'user2' }]);

    builderMapMock.comment.mockReturnValue({ build: buildMock1 });
    builderMapMock.title.mockReturnValue({ build: buildMock2 });

    const { result } = renderHook(() =>
      useBuildUserActions({ ...defaultArgs, pages: [page([action1, action2])] })
    );

    expect(result.current).toHaveLength(2);
  });

  it('builds only the newly loaded page when a page is appended', () => {
    const first = page([getUserAction(UserActionTypes.title, 'update', { id: 'first' })]);
    const second = page([getUserAction(UserActionTypes.title, 'update', { id: 'second' })]);
    builderMapMock.title.mockReturnValue({ build: () => [{ username: 'elastic' }] });

    const { result, rerender } = renderHook((props) => useBuildUserActions(props), {
      initialProps: { ...defaultArgs, pages: [first] },
    });
    builderMapMock.title.mockClear();

    rerender({ ...defaultArgs, pages: [first, second] });

    expect(builderMapMock.title).toHaveBeenCalledTimes(1);
    expect(builderMapMock.title).toHaveBeenCalledWith(
      expect.objectContaining({ userAction: expect.objectContaining({ id: 'second' }) })
    );
    expect(result.current.map(({ activityId }) => activityId)).toEqual(['first', 'second']);
  });

  it('rebuilds every page when anything else the rows depend on changes', () => {
    const first = page([getUserAction(UserActionTypes.title, 'update', { id: 'first' })]);
    const second = page([getUserAction(UserActionTypes.title, 'update', { id: 'second' })]);
    builderMapMock.title.mockReturnValue({ build: () => [{ username: 'elastic' }] });

    const { rerender } = renderHook((props) => useBuildUserActions(props), {
      initialProps: { ...defaultArgs, pages: [first, second] },
    });
    builderMapMock.title.mockClear();

    rerender({ ...defaultArgs, pages: [first, second], selectedOutlineCommentId: 'first' });

    expect(builderMapMock.title).toHaveBeenCalledTimes(2);
  });

  it('looks up attachments in the page the user action came from', () => {
    const createComment = getUserAction(UserActionTypes.comment, 'create');
    const attachment = { id: 'attachment' } as unknown as AttachmentUIV2;
    builderMapMock.comment.mockReturnValue({ build: () => [{ username: 'elastic' }] });

    renderHook(() =>
      useBuildUserActions({
        ...defaultArgs,
        pages: [{ userActions: [createComment], latestAttachments: [attachment] }],
      })
    );

    expect(builderMapMock.comment).toHaveBeenCalledWith(
      expect.objectContaining({ attachments: [attachment] })
    );
  });
});
