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
import { basicCase, basicCommentUnified, getUserAction } from '../../../containers/mock';
import type { UserActionUI } from '../../../containers/types';
import type { InternalFindCaseUserActions } from '../../../../common/ui/types';
import { casesConfigurationsMock } from '../../../containers/configure/mock';
import { getCaseConnectorsMockResponse } from '../../../common/mock/connectors';
import { UnifiedAttachmentTypeRegistry } from '../../../client/attachment_framework/unified_attachment_registry';
import { allCasesPermissions } from '../../../common/mock';
import { UserActionTypes } from '../../../../common/types/domain';

jest.mock('../builder');

const builderMapMock = jest.mocked(builderMap);

const builderContext = {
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

const toPage = (userActions: UserActionUI[]): InternalFindCaseUserActions => ({
  userActions,
  latestAttachments: [],
  page: 1,
  perPage: 10,
  total: userActions.length,
});

describe('useBuildUserActions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns empty array when there are no pages', () => {
    const { result } = renderHook(() => useBuildUserActions({ pages: [], builderContext }));

    expect(result.current).toEqual([]);
  });

  it('skips unsupported user action types', () => {
    const unsupportedAction = getUserAction(UserActionTypes.delete_case, 'delete');

    const { result } = renderHook(() =>
      useBuildUserActions({ pages: [toPage([unsupportedAction])], builderContext })
    );

    expect(result.current).toEqual([]);
  });

  it('builds comment props from supported user actions', () => {
    const commentAction = getUserAction(UserActionTypes.comment, 'create');
    const mockBuiltComment = { username: 'elastic', children: null };
    const buildMock = jest.fn().mockReturnValue([mockBuiltComment]);

    builderMapMock.comment.mockReturnValue({ build: buildMock });

    const { result } = renderHook(() =>
      useBuildUserActions({ pages: [toPage([commentAction])], builderContext })
    );

    expect(result.current).toHaveLength(1);
    expect(result.current[0]).toEqual({
      ...mockBuiltComment,
      actionId: `${commentAction.id}-0`,
      linkId: commentAction.commentId,
    });
    expect(builderMapMock.comment).toHaveBeenCalled();
  });

  it('links a created comment by its comment id and other rows by their user action id', () => {
    const created = getUserAction(UserActionTypes.comment, 'create', {
      id: 'create-action',
      commentId: 'comment-id',
    });
    const edited = getUserAction(UserActionTypes.comment, 'update', {
      id: 'update-action',
      commentId: 'comment-id',
    });
    const title = getUserAction(UserActionTypes.title, 'update', { id: 'title-action' });

    builderMapMock.comment.mockReturnValue({ build: () => [{ username: 'elastic' }] });
    builderMapMock.title.mockReturnValue({ build: () => [{ username: 'elastic' }] });

    const { result } = renderHook(() =>
      useBuildUserActions({ pages: [toPage([created, edited, title])], builderContext })
    );

    expect(result.current.map(({ linkId }) => linkId)).toEqual([
      'comment-id',
      'update-action',
      'title-action',
    ]);
  });

  it('accumulates results from multiple user actions across pages', () => {
    const action1 = getUserAction(UserActionTypes.comment, 'create');
    const action2 = getUserAction(UserActionTypes.title, 'update');

    const buildMock1 = jest.fn().mockReturnValue([{ username: 'user1' }]);
    const buildMock2 = jest.fn().mockReturnValue([{ username: 'user2' }]);

    builderMapMock.comment.mockReturnValue({ build: buildMock1 });
    builderMapMock.title.mockReturnValue({ build: buildMock2 });

    const { result } = renderHook(() =>
      useBuildUserActions({ pages: [toPage([action1]), toPage([action2])], builderContext })
    );

    expect(result.current.map(({ username }) => username)).toEqual(['user1', 'user2']);
  });

  it('builds each page once when more pages arrive', () => {
    const firstPage = toPage([getUserAction(UserActionTypes.title, 'update', { id: 'first' })]);
    const secondPage = toPage([getUserAction(UserActionTypes.title, 'update', { id: 'second' })]);

    builderMapMock.title.mockReturnValue({ build: () => [{ username: 'elastic' }] });

    const { result, rerender } = renderHook(
      ({ pages }) => useBuildUserActions({ pages, builderContext }),
      { initialProps: { pages: [firstPage] } }
    );
    rerender({ pages: [firstPage, secondPage] });

    expect(builderMapMock.title).toHaveBeenCalledTimes(2);
    expect(result.current.map(({ linkId }) => linkId)).toEqual(['first', 'second']);
  });

  it('rebuilds every page when the builder context changes', () => {
    const page = toPage([getUserAction(UserActionTypes.title, 'update')]);

    builderMapMock.title.mockReturnValue({ build: () => [{ username: 'elastic' }] });

    const { rerender } = renderHook(
      ({ context }) => useBuildUserActions({ pages: [page], builderContext: context }),
      { initialProps: { context: builderContext } }
    );
    rerender({ context: { ...builderContext, selectedOutlineCommentId: 'comment-id' } });

    expect(builderMapMock.title).toHaveBeenCalledTimes(2);
  });

  it('passes each page its own attachments', () => {
    const page = {
      ...toPage([getUserAction(UserActionTypes.comment, 'create')]),
      latestAttachments: [basicCommentUnified],
    };

    builderMapMock.comment.mockReturnValue({ build: () => [] });

    renderHook(() => useBuildUserActions({ pages: [toPage([]), page], builderContext }));

    expect(builderMapMock.comment).toHaveBeenCalledWith(
      expect.objectContaining({ attachments: [basicCommentUnified] })
    );
  });
});
