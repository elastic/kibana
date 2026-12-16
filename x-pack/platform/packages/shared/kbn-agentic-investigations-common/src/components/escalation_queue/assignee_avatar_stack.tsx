/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiToolTip,
  euiFocusRing,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { UserAvatar, UserToolTip } from '@kbn/user-profile-components';
import type { UserProfileWithAvatar } from '@kbn/user-profile-components';

const MAX_VISIBLE_ASSIGNEES = 4;

/** Makes each avatar a button, for example to filter a list by that assignee. */
export interface AssigneeClickProps {
  onAssigneeClick: (profile: UserProfileWithAvatar) => void;
  /** The button's tooltip and accessible name, given the assignee's display name and profile. */
  getAssigneeClickLabel: (name: string, profile: UserProfileWithAvatar) => string;
}

interface AssigneeAvatarStackProps {
  profiles: UserProfileWithAvatar[];
  assigneeClick?: AssigneeClickProps;
}

const getDisplayName = ({ user, uid }: UserProfileWithAvatar): string =>
  user.full_name || user.email || user.username || uid;

const AvatarButton: React.FC<{
  profile: UserProfileWithAvatar;
  assigneeClick: AssigneeClickProps;
}> = ({ profile, assigneeClick: { onAssigneeClick, getAssigneeClickLabel } }) => {
  const euiThemeContext = useEuiTheme();
  const label = getAssigneeClickLabel(getDisplayName(profile), profile);

  return (
    <EuiToolTip content={label} disableScreenReaderOutput>
      <button
        type="button"
        aria-label={label}
        onClick={() => onAssigneeClick(profile)}
        data-test-subj={`assigneeAvatarButton-${profile.uid}`}
        css={css`
          display: flex;
          border-radius: 50%;
          cursor: pointer;
          &:focus-visible {
            ${euiFocusRing(euiThemeContext)}
          }
        `}
      >
        <UserAvatar user={profile.user} avatar={profile.data?.avatar} size="s" />
      </button>
    </EuiToolTip>
  );
};

/**
 * Read-only avatar stack with a `+N` overflow badge.
 *
 * Renders up to `MAX_VISIBLE_ASSIGNEES` avatars with per-avatar tooltips.
 * When more profiles are present a `+N` hollow badge with a comma-separated
 * tooltip of the hidden names is appended. With `assigneeClick` each avatar is a button.
 */
export const AssigneeAvatarStack = ({ profiles, assigneeClick }: AssigneeAvatarStackProps) => {
  const visible = profiles.slice(0, MAX_VISIBLE_ASSIGNEES);
  const overflow = profiles.slice(MAX_VISIBLE_ASSIGNEES);

  return (
    <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
      {visible.map((profile) => (
        <EuiFlexItem key={profile.uid} grow={false}>
          {assigneeClick ? (
            <AvatarButton profile={profile} assigneeClick={assigneeClick} />
          ) : (
            <UserToolTip user={profile.user} avatar={profile.data?.avatar}>
              <UserAvatar user={profile.user} avatar={profile.data?.avatar} size="s" />
            </UserToolTip>
          )}
        </EuiFlexItem>
      ))}
      {overflow.length > 0 && (
        <EuiFlexItem grow={false}>
          <EuiToolTip content={overflow.map(getDisplayName).join(', ')}>
            <EuiBadge color="hollow" tabIndex={0}>
              +{overflow.length}
            </EuiBadge>
          </EuiToolTip>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};
