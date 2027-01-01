/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo, useRef } from 'react';

import type { InternalFindCaseUserActions } from '../../../../common/ui/types';
import type { EuiCommentPropsWithActionId, UserActionBuilderArgs } from '../types';
import { UserActionActions, UserActionTypes } from '../../../../common/types/domain';
import { isUserActionTypeSupported } from '../helpers';
import { builderMap } from '../builder';

type BuilderContext = Omit<UserActionBuilderArgs, 'userAction' | 'attachments' | 'index'>;

interface UseBuildUserActionsArgs {
  pages: InternalFindCaseUserActions[];
  builderContext: BuilderContext;
}

const buildPage = (
  { userActions, latestAttachments }: InternalFindCaseUserActions,
  builderContext: BuilderContext
): EuiCommentPropsWithActionId[] =>
  userActions.flatMap((userAction, index) => {
    if (!isUserActionTypeSupported(userAction.type)) {
      return [];
    }

    const builder = builderMap[userAction.type];

    if (builder == null) {
      return [];
    }

    // The server returns the attachments of each page's own user actions, so the page's list is enough.
    const userActionBuilder = builder({
      ...builderContext,
      userAction,
      attachments: latestAttachments,
      index,
    });
    // A created comment is linked by the comment's id, every other row by its user action's id.
    const linkId =
      userAction.type === UserActionTypes.comment && userAction.action === UserActionActions.create
        ? (userAction.commentId ?? userAction.id)
        : userAction.id;

    return userActionBuilder.build().map((row, rowIndex) => ({
      ...row,
      actionId: `${userAction.id}-${rowIndex}`,
      linkId,
    }));
  });

export const useBuildUserActions = ({
  pages,
  builderContext,
}: UseBuildUserActionsArgs): EuiCommentPropsWithActionId[] => {
  const cacheRef = useRef<{
    builderContext: BuilderContext;
    builtPages: WeakMap<InternalFindCaseUserActions, EuiCommentPropsWithActionId[]>;
  }>();

  return useMemo(() => {
    // Rows depend on the whole context, so a new context starts a new cache.
    if (cacheRef.current?.builderContext !== builderContext) {
      cacheRef.current = { builderContext, builtPages: new WeakMap() };
    }
    const { builtPages } = cacheRef.current;

    return pages.flatMap((page) => {
      const cached = builtPages.get(page);
      if (cached) {
        return cached;
      }

      const rows = buildPage(page, builderContext);
      builtPages.set(page, rows);
      return rows;
    });
  }, [pages, builderContext]);
};
