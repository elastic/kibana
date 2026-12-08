/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButtonEmpty, EuiFlexGroup, EuiFlexItem, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';

interface TeamCoverageBannerProps {
  noTeam: number;
  onReview: () => void;
}

/** How many investigations have no team; nothing is shown when none do. */
export const TeamCoverageBanner = ({ noTeam, onReview }: TeamCoverageBannerProps) => {
  if (noTeam === 0) {
    return null;
  }
  return (
    <EuiFlexGroup
      alignItems="center"
      gutterSize="s"
      responsive={false}
      data-test-subj="nightshiftInvestigationsTeamBanner"
    >
      <EuiFlexItem grow={false}>
        <EuiText size="s" color="subdued">
          {i18n.translate('xpack.nightshift.investigationsPage.teamBanner', {
            defaultMessage:
              '{noTeam, plural, one {# investigation has} other {# investigations have}} no team',
            values: { noTeam },
          })}
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiButtonEmpty
          size="xs"
          flush="left"
          data-test-subj="nightshiftInvestigationsTeamBannerReview"
          onClick={onReview}
        >
          {i18n.translate('xpack.nightshift.investigationsPage.teamBannerReview', {
            defaultMessage: 'Review',
          })}
        </EuiButtonEmpty>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
