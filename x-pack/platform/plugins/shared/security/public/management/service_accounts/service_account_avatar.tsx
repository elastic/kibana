/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiAvatarProps } from '@elastic/eui';
import React from 'react';

import {
  getUserAvatarInitials,
  isValidUserProfileAvatarInitials,
  UserAvatar,
} from '@kbn/user-profile-components';

import type { ServiceAccountDirectoryEntry } from '../../../common/service_accounts';

/**
 * The initials an account gets when it has none: the first character of each of the first two words
 * of its name, in capitals. A word ends at whitespace, a hyphen or an underscore, so `night-operator`
 * and `night_operator` give `NO`, as `Night Operator` does.
 *
 * `getUserAvatarInitials` only splits on spaces, so the name is normalized to spaces first. The
 * result is capitalized, unless that makes it invalid (`ß-ß` would become `SSSS`), so a default is
 * never one the form would refuse.
 */
export const getServiceAccountAvatarInitials = (displayName: string): string => {
  const initials = getUserAvatarInitials({
    username: displayName.replace(/[\s_-]+/g, ' ').trim(),
  });
  const capitalized = initials.toUpperCase();
  return isValidUserProfileAvatarInitials(capitalized) ? capitalized : initials;
};

export interface ServiceAccountAvatarProps {
  /**
   * The account to draw. Stored initials and color are drawn as stored. An account without initials
   * gets them from its name (see {@link getServiceAccountAvatarInitials}), and one without a color
   * gets the color a user with that name would.
   */
  account: Pick<ServiceAccountDirectoryEntry, 'name' | 'initials' | 'color'>;
  size?: EuiAvatarProps['size'];
}

/**
 * Draws the avatar of a service account. It is decoration: the name is always shown beside it, so
 * it is hidden from assistive technology.
 */
export const ServiceAccountAvatar = ({ account, size }: ServiceAccountAvatarProps) => (
  <UserAvatar
    user={{ username: account.name }}
    avatar={{
      initials: account.initials || getServiceAccountAvatarInitials(account.name),
      color: account.color,
    }}
    size={size}
    aria-hidden={true}
  />
);
