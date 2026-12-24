/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiHorizontalRule, EuiSpacer } from '@elastic/eui';
import { isCompleteDataStreamsProfile } from '../../../../common/profiles';
import type { BoostPeriodSizes, BoostProfile, BoostRuleListItem } from '../../../../common/types';
import type { LinkProps } from '../../../types';
import { MatchesTable } from '../../matches/matches_table';
import { getUsage } from '../../usage';
import { BoostTimelineSection } from '../boost_timeline_section';
import { DetailsColumns } from '../details_columns';
import { DetailsSection } from '../details_section';
import { LoadingState } from '../../page_states';
import { DetailsNotFound } from '../details_states';
import { RuleSettings } from './rule_settings';
import { RuleUsage } from './rule_usage';
import {
  BACK_TO_RULES_LABEL,
  MATCHES_LABELS,
  RULE_NOT_FOUND_TITLE,
  RULE_PERIOD_SIZES_CAPTION,
} from '../../../translations';

export interface RuleDetailsPageProps {
  /** Left out once loaded means the rule wasn't found. */
  rule?: BoostRuleListItem;
  /** The rule's boost profile. */
  profile?: BoostProfile;
  periodSizes?: BoostPeriodSizes;
  isLoading?: boolean;
  /** Links to the "Boost rules" tab. */
  backLinkProps: LinkProps;
  getProfileLinkProps: (profileName: string) => LinkProps;
  /** Links to the higher-ranked rules that outrank this one. */
  getRuleLinkProps: (ruleName: string) => LinkProps;
  /** Left out shows index and data stream names as plain text. */
  getMatchLinkProps?: (name: string) => LinkProps | undefined;
  /** Whether the matches say which higher-ranked rule outranks this one. */
  isOutrankingComputed?: boolean;
}

export const RuleDetailsPage = ({
  rule,
  profile,
  periodSizes,
  isLoading = false,
  backLinkProps,
  getProfileLinkProps,
  getRuleLinkProps,
  getMatchLinkProps,
  isOutrankingComputed = false,
}: RuleDetailsPageProps) => {
  if (isLoading) return <LoadingState />;
  if (!rule) {
    return (
      <DetailsNotFound
        title={RULE_NOT_FOUND_TITLE}
        backLabel={BACK_TO_RULES_LABEL}
        backLinkProps={backLinkProps}
      />
    );
  }

  return (
    <>
      <DetailsColumns
        start={
          <RuleSettings rule={rule} profile={profile} getProfileLinkProps={getProfileLinkProps} />
        }
        end={<RuleUsage rule={rule} />}
      />
      <EuiHorizontalRule margin="none" />
      <EuiSpacer size="l" />
      {profile && isCompleteDataStreamsProfile(profile) && (
        <>
          <BoostTimelineSection
            profile={profile}
            hasDataStreams={getUsage(rule.matches).appliesTo > 0}
            periodSizes={periodSizes}
            noDataStreamsCaption={RULE_PERIOD_SIZES_CAPTION}
          />
          <EuiHorizontalRule margin="l" />
        </>
      )}
      <DetailsSection title={MATCHES_LABELS[rule.type].title}>
        <MatchesTable
          key={rule.name}
          type={rule.type}
          matches={rule.matches}
          queryKeyScope={`search-boost-rule-matches-${rule.name}`}
          getMatchLinkProps={getMatchLinkProps}
          getRuleLinkProps={getRuleLinkProps}
          isOutrankingComputed={isOutrankingComputed}
        />
      </DetailsSection>
    </>
  );
};
