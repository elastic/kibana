/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiHorizontalRule, EuiSpacer } from '@elastic/eui';
import { isCompleteDataStreamsProfile } from '../../../../common/profiles';
import type {
  IndicesFieldDefaults,
  ProfileFieldAccess,
} from '../../../../common/profile_restrictions';
import type { BoostPeriodSizes, BoostProfile, BoostRuleListItem } from '../../../../common/types';
import type { LinkProps } from '../../../types';
import { getUsage } from '../../usage';
import { BoostTimelineSection } from '../boost_timeline_section';
import { DetailsColumns } from '../details_columns';
import { DetailsSection } from '../details_section';
import { LoadingState } from '../../page_states';
import { DetailsNotFound } from '../details_states';
import { ProfileRules } from './profile_rules';
import { ProfileSettings } from './profile_settings';
import { ProfileUsage } from './profile_usage';
import {
  BACK_TO_PROFILES_LABEL,
  PROFILE_NOT_FOUND_TITLE,
  PROFILE_PERIOD_SIZES_CAPTION,
  PROFILE_RULES_TITLE,
} from '../../../translations';

export interface ProfileDetailsPageProps {
  /** Left out once loaded means the profile wasn't found. */
  profile?: BoostProfile;
  /** Which settings the project shows. Left out while loading. */
  fieldAccess?: ProfileFieldAccess;
  indicesDefaults: IndicesFieldDefaults;
  /** The boost rules that use the profile. Must keep its identity between renders. */
  rules: BoostRuleListItem[];
  periodSizes?: BoostPeriodSizes;
  isLoading?: boolean;
  /** Links to the "Boost profiles" tab. */
  backLinkProps: LinkProps;
  getRuleLinkProps: (ruleName: string) => LinkProps;
  /** Links to the "Boost rules" tab filtered by the profile. */
  getRulesListLinkProps: (profileName: string) => LinkProps;
  /** Shows the create button and the row actions that have a callback. */
  canEdit?: boolean;
  onCreateRule?: () => void;
  onEditRule?: (rule: BoostRuleListItem) => void;
  /** Custom rules only. */
  onDuplicateRule?: (rule: BoostRuleListItem) => void;
  /** Custom rules only. */
  onDeleteRule?: (rule: BoostRuleListItem) => void;
}

export const ProfileDetailsPage = ({
  profile,
  fieldAccess,
  indicesDefaults,
  rules,
  periodSizes,
  isLoading = false,
  backLinkProps,
  getRuleLinkProps,
  getRulesListLinkProps,
  canEdit = false,
  onCreateRule,
  onEditRule,
  onDuplicateRule,
  onDeleteRule,
}: ProfileDetailsPageProps) => {
  if (isLoading || !fieldAccess) return <LoadingState />;
  if (!profile) {
    return (
      <DetailsNotFound
        title={PROFILE_NOT_FOUND_TITLE}
        backLabel={BACK_TO_PROFILES_LABEL}
        backLinkProps={backLinkProps}
      />
    );
  }

  return (
    <>
      <DetailsColumns
        start={
          <ProfileSettings
            profile={profile}
            fieldAccess={fieldAccess}
            indicesDefaults={indicesDefaults}
          />
        }
        end={
          <ProfileUsage
            profile={profile}
            rules={rules}
            getRulesListLinkProps={getRulesListLinkProps}
          />
        }
      />
      <EuiHorizontalRule margin="none" />
      <EuiSpacer size="l" />
      {isCompleteDataStreamsProfile(profile) && (
        <>
          <BoostTimelineSection
            profile={profile}
            hasDataStreams={getUsage(rules.flatMap(({ matches }) => matches)).appliesTo > 0}
            periodSizes={periodSizes}
            noDataStreamsCaption={PROFILE_PERIOD_SIZES_CAPTION}
          />
          <EuiHorizontalRule margin="l" />
        </>
      )}
      <DetailsSection title={PROFILE_RULES_TITLE}>
        <ProfileRules
          profileName={profile.name}
          type={profile.type}
          rules={rules}
          getRuleLinkProps={getRuleLinkProps}
          canEdit={canEdit}
          onCreateRule={onCreateRule}
          onEditRule={onEditRule}
          onDuplicateRule={onDuplicateRule}
          onDeleteRule={onDeleteRule}
        />
      </DetailsSection>
    </>
  );
};
