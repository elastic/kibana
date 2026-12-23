/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiAvatar } from '@elastic/eui';
import type { CoreStart } from '@kbn/core/public';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { useQuery } from '@kbn/react-query';
import {
  UserAvatar,
  type UserProfileAvatarData,
  type UserProfileWithAvatar,
} from '@kbn/user-profile-components';
import { queryKeys } from '../query_keys';

export interface ProposalDecidedEventAvatarProps {
  /** The user's profile uid, when the event's author has one. */
  uid?: string;
  /** Shown as initials until, or instead of, the profile's avatar. */
  name: string;
}

/** The avatar of the person a decision entry names, as on their chat messages. */
export const ProposalDecidedEventAvatar = ({ uid, name }: ProposalDecidedEventAvatarProps) => {
  const {
    services: { userProfile },
  } = useKibana<CoreStart>();

  const { data: profile } = useQuery({
    queryKey: queryKeys.userProfiles.byUid(uid ?? ''),
    enabled: Boolean(uid) && Boolean(userProfile),
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<UserProfileWithAvatar | null> => {
      const [found] = await userProfile.bulkGet<{ avatar?: UserProfileAvatarData }>({
        uids: new Set([uid ?? '']),
        dataPath: 'avatar',
      });
      return found ?? null;
    },
  });

  if (profile) {
    return <UserAvatar user={profile.user} avatar={profile.data?.avatar} size="s" />;
  }
  return <EuiAvatar size="s" name={name} data-test-subj="proposalDecidedEventInitials" />;
};
