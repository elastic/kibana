/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiSpacer, EuiText } from '@elastic/eui';
import type { BoostPeriodSizes, CompleteDataStreamsBoostProfile } from '../../../common/types';
import { BoostTimeline } from '../boost_timeline';
import { DetailsSection } from './details_section';
import { BOOST_TIMELINE_TITLE } from '../../translations';

export interface BoostTimelineSectionProps {
  profile: CompleteDataStreamsBoostProfile;
  hasDataStreams: boolean;
  periodSizes?: BoostPeriodSizes;
  noDataStreamsCaption: string;
}

export const BoostTimelineSection = ({
  profile,
  hasDataStreams,
  periodSizes,
  noDataStreamsCaption,
}: BoostTimelineSectionProps) => (
  <DetailsSection title={BOOST_TIMELINE_TITLE}>
    <BoostTimeline profile={profile} sizes={(hasDataStreams && periodSizes) || {}} />
    {!hasDataStreams && (
      <>
        <EuiSpacer size="s" />
        <EuiText size="xs" color="subdued" data-test-subj="searchBoostPeriodSizesCaption">
          {noDataStreamsCaption}
        </EuiText>
      </>
    )}
  </DetailsSection>
);
