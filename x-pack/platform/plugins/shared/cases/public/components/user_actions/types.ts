/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiCommentProps, EuiThemeComputed } from '@elastic/eui';
import type { UserProfileWithAvatar } from '@kbn/user-profile-components';
import type { CasesPermissions } from '../../../common/ui/types';
import type { UserActionTypes } from '../../../common/types/domain';
import type {
  CaseUI,
  CaseConnectors,
  UserActionUI,
  AttachmentUIV2,
  CaseUserActionsStats,
  CasesConfigurationUI,
} from '../../containers/types';
import type { UNSUPPORTED_ACTION_TYPES } from './constants';
import type { OnUpdateFields } from '../case_view/types';
import type { UnifiedAttachmentTypeRegistry } from '../../client/attachment_framework/unified_attachment_registry';
import type { RelatedRemovalOptions } from '../../client/attachment_framework/types';
import type { CurrentUserProfile } from '../types';
import type { UserActivityParams } from '../user_actions_activity_bar/types';

export interface UserActionTreeProps {
  caseConnectors: CaseConnectors;
  userProfiles: Map<string, UserProfileWithAvatar>;
  currentUserProfile: CurrentUserProfile;
  data: CaseUI;
  casesConfiguration: CasesConfigurationUI;
  onUpdateField: ({ key, value, onSuccess, onError }: OnUpdateFields) => void;
  statusActionButton: JSX.Element | null;
  attachActionButton?: JSX.Element | null;
  userActivityQueryParams: UserActivityParams;
  userActionsStats: CaseUserActionsStats;
  /** Loads every activity instead of the first and last pages. */
  showAll?: boolean;
  onShowAll?: (showAll: boolean) => void;
}

/**
 * A feed row. `activityId` is the id its copy link uses (the attachment id for the row that created
 * a comment, else the user action id), so per-row state survives pages loading in above it.
 */
export type UserActivityComment = EuiCommentProps & { activityId?: string };

type UnsupportedUserActionTypes = (typeof UNSUPPORTED_ACTION_TYPES)[number];
export type SupportedUserActionTypes = keyof Omit<
  typeof UserActionTypes,
  UnsupportedUserActionTypes
>;

export interface UserActionBuilderArgs {
  appId: string;
  caseData: CaseUI;
  casesConfiguration: CasesConfigurationUI;
  userProfiles: Map<string, UserProfileWithAvatar>;
  currentUserProfile: CurrentUserProfile;
  unifiedAttachmentTypeRegistry: UnifiedAttachmentTypeRegistry;
  permissions: CasesPermissions;
  caseConnectors: CaseConnectors;
  userAction: UserActionUI;
  attachments: AttachmentUIV2[];
  index: number;
  manageMarkdownEditIds: string[];
  selectedOutlineCommentId: string;
  loadingCommentIds: string[];
  handleOutlineComment: (id: string) => void;
  handleDeleteComment: (
    id: string,
    successToasterTitle: string,
    options?: RelatedRemovalOptions
  ) => void;
  euiTheme: EuiThemeComputed<{}>;
}

export type UserActionBuilder = (args: UserActionBuilderArgs) => {
  build: () => EuiCommentProps[];
};

export type UserActionBuilderMap = Record<SupportedUserActionTypes, UserActionBuilder>;

interface Signal {
  rule: {
    id: string;
    name: string;
    to: string;
    from: string;
  };
}

export interface Alert {
  _id: string;
  _index: string;
  '@timestamp': string;
  signal: Signal;
  [key: string]: unknown;
}
