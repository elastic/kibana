/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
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
import type { EuiCommentPropsWithActionId } from '../types';
import { UserActionActions, UserActionTypes } from '../../../../common/types/domain';
import { isUserActionTypeSupported } from '../helpers';
import { builderMap } from '../builder';

interface UseBuildUserActionsArgs {
  caseUserActions: UserActionUI[];
  attachments: AttachmentUIV2[];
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

export const useBuildUserActions = ({
  caseUserActions,
  attachments,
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
}: UseBuildUserActionsArgs): EuiCommentPropsWithActionId[] => {
  return useMemo(() => {
    if (!caseUserActions) {
      return [];
    }

    return caseUserActions.reduce<EuiCommentPropsWithActionId[]>(
      (userActions, userAction, index) => {
        if (!isUserActionTypeSupported(userAction.type)) {
          return userActions;
        }

        const builder = builderMap[userAction.type];

        if (builder == null) {
          return userActions;
        }

        const userActionBuilder = builder({
          appId,
          caseData,
          casesConfiguration,
          caseConnectors,
          unifiedAttachmentTypeRegistry,
          permissions,
          userAction,
          userProfiles,
          currentUserProfile,
          attachments,
          index,
          manageMarkdownEditIds,
          selectedOutlineCommentId,
          loadingCommentIds,
          euiTheme,
          handleOutlineComment,
          handleDeleteComment,
        });
        // A created comment is linked by the comment's id, every other row by its user action's id.
        const linkId =
          userAction.type === UserActionTypes.comment &&
          userAction.action === UserActionActions.create
            ? (userAction.commentId ?? userAction.id)
            : userAction.id;
        const rows = userActionBuilder.build().map((row, rowIndex) => ({
          ...row,
          actionId: `${userAction.id}-${rowIndex}`,
          linkId,
        }));
        return [...userActions, ...rows];
      },
      []
    );
  }, [
    caseUserActions,
    appId,
    caseData,
    casesConfiguration,
    caseConnectors,
    unifiedAttachmentTypeRegistry,
    permissions,
    userProfiles,
    currentUserProfile,
    attachments,
    manageMarkdownEditIds,
    selectedOutlineCommentId,
    loadingCommentIds,
    euiTheme,
    handleOutlineComment,
    handleDeleteComment,
  ]);
};
