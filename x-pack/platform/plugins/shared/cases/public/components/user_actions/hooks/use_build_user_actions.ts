/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo, useRef } from 'react';
import type { EuiThemeComputed } from '@elastic/eui';
import type { UserProfileWithAvatar } from '@kbn/user-profile-components';

import type {
  AttachmentUIV2,
  UserActionUI,
  CasesConfigurationUI,
  CaseUI,
  CaseConnectors,
} from '../../../containers/types';
import type { CurrentUserProfile } from '../../types';
import type { UnifiedAttachmentTypeRegistry } from '../../../client/attachment_framework/unified_attachment_registry';
import type { RelatedRemovalOptions } from '../../../client/attachment_framework/types';
import type { CasesPermissions } from '../../../../common/ui/types';
import { UserActionActions } from '../../../../common/types/domain';
import type { UserActivityComment } from '../types';
import { isUserActionTypeSupported } from '../helpers';
import { builderMap } from '../builder';

/** One page of the user actions find response; its attachments are the ones its rows reference. */
export interface UserActionsPage {
  userActions: UserActionUI[];
  latestAttachments: AttachmentUIV2[];
}

interface BuilderContext {
  caseData: CaseUI;
  casesConfiguration: CasesConfigurationUI;
  caseConnectors: CaseConnectors;
  userProfiles: Map<string, UserProfileWithAvatar>;
  currentUserProfile: CurrentUserProfile;
  appId: string;
  unifiedAttachmentTypeRegistry: UnifiedAttachmentTypeRegistry;
  permissions: CasesPermissions;
  manageMarkdownEditIds: string[];
  selectedOutlineCommentId: string;
  loadingCommentIds: string[];
  euiTheme: EuiThemeComputed<{}>;
  handleOutlineComment: (id: string) => void;
  handleDeleteComment: (
    id: string,
    successToasterTitle: string,
    options?: RelatedRemovalOptions
  ) => void;
}

type UseBuildUserActionsArgs = BuilderContext & { pages: UserActionsPage[] };

const buildPage = (
  { userActions: caseUserActions, latestAttachments: attachments }: UserActionsPage,
  context: BuilderContext
): UserActivityComment[] =>
  caseUserActions.reduce<UserActivityComment[]>((userActions, userAction, index) => {
    if (!isUserActionTypeSupported(userAction.type)) {
      return userActions;
    }

    const builder = builderMap[userAction.type];

    if (builder == null) {
      return userActions;
    }

    const userActionBuilder = builder({ ...context, userAction, attachments, index });
    const activityId =
      userAction.action === UserActionActions.create && userAction.commentId != null
        ? userAction.commentId
        : userAction.id;

    userActionBuilder.build().forEach((row, rowIndex) => {
      userActions.push({
        ...row,
        activityId: rowIndex === 0 ? activityId : `${activityId}-${rowIndex}`,
      });
    });
    return userActions;
  }, []);

/**
 * Builds the feed rows page by page. A page that was already built is reused until something other
 * than the pages changes, so loading page N builds only page N instead of every row again.
 */
export const useBuildUserActions = ({
  pages,
  caseData,
  casesConfiguration,
  caseConnectors,
  userProfiles,
  currentUserProfile,
  appId,
  unifiedAttachmentTypeRegistry,
  permissions,
  manageMarkdownEditIds,
  selectedOutlineCommentId,
  loadingCommentIds,
  euiTheme,
  handleOutlineComment,
  handleDeleteComment,
}: UseBuildUserActionsArgs): UserActivityComment[] => {
  const context = useMemo<BuilderContext>(
    () => ({
      caseData,
      casesConfiguration,
      caseConnectors,
      userProfiles,
      currentUserProfile,
      appId,
      unifiedAttachmentTypeRegistry,
      permissions,
      manageMarkdownEditIds,
      selectedOutlineCommentId,
      loadingCommentIds,
      euiTheme,
      handleOutlineComment,
      handleDeleteComment,
    }),
    [
      caseData,
      casesConfiguration,
      caseConnectors,
      userProfiles,
      currentUserProfile,
      appId,
      unifiedAttachmentTypeRegistry,
      permissions,
      manageMarkdownEditIds,
      selectedOutlineCommentId,
      loadingCommentIds,
      euiTheme,
      handleOutlineComment,
      handleDeleteComment,
    ]
  );

  // Rows depend on all of the context, so a new context starts a new cache.
  const cacheRef = useRef<{
    context: BuilderContext;
    builtPages: WeakMap<UserActionsPage, UserActivityComment[]>;
  }>();

  return useMemo(() => {
    if (cacheRef.current?.context !== context) {
      cacheRef.current = { context, builtPages: new WeakMap() };
    }
    const { builtPages } = cacheRef.current;

    return pages.flatMap((page) => {
      const cached = builtPages.get(page);
      if (cached) {
        return cached;
      }
      const rows = buildPage(page, context);
      builtPages.set(page, rows);
      return rows;
    });
  }, [pages, context]);
};
