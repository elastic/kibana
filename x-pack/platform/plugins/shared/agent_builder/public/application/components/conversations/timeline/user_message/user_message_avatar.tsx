/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiAvatar } from '@elastic/eui';
import {
  getUserAvatarColor,
  getUserAvatarInitials,
  getUserDisplayName,
  type UserProfileWithAvatar,
} from '@kbn/user-profile-components';

interface UserMessageAvatarProps {
  profile?: UserProfileWithAvatar;
  name?: string;
}

/**
 * The avatar of a person. It has no tooltip (the name is shown next to it), so `EuiAvatar` gets an
 * empty `name` and the label goes in `aria-label`.
 */
export const UserMessageAvatar: React.FC<UserMessageAvatarProps> = ({ profile, name }) => {
  const user = profile?.user ?? (name ? { username: name } : undefined);
  if (!user) return null;

  const avatar = profile?.data?.avatar;
  const label = getUserDisplayName(user);

  if (avatar?.imageUrl) {
    return (
      <EuiAvatar name="" aria-label={label} size="s" imageUrl={avatar.imageUrl} color="plain" />
    );
  }

  return (
    <EuiAvatar
      name=""
      aria-label={label}
      size="s"
      initials={getUserAvatarInitials(user, avatar)}
      color={getUserAvatarColor(user, avatar)}
    />
  );
};
