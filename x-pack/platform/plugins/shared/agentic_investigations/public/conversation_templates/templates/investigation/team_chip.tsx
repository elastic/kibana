/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { EuiBadge, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { InvestigationMetadata } from '../../../../common';
import { useTeamName } from '../../../investigations/team_provider';

/** The owning team on a card. A suggested team is dashed, and says where it came from on hover. */
export const TeamChip = ({
  metadata,
}: {
  metadata: Pick<InvestigationMetadata, 'team' | 'team_status' | 'team_source'>;
}) => {
  const name = useTeamName(metadata.team);
  if (!metadata.team || !name) {
    return null;
  }
  const isSuggested = metadata.team_status === 'suggested';
  const badge = (
    <EuiBadge
      color="hollow"
      iconType="users"
      data-test-subj="investigationCardTeam"
      css={
        isSuggested
          ? css`
              border-style: dashed;
            `
          : undefined
      }
    >
      {name}
    </EuiBadge>
  );
  const hint = [
    metadata.team_source,
    isSuggested
      ? i18n.translate('xpack.agenticInvestigations.team.suggested', {
          defaultMessage: 'Suggested',
        })
      : undefined,
  ]
    .filter(Boolean)
    .join('. ');
  return hint ? <EuiToolTip content={hint}>{badge}</EuiToolTip> : badge;
};
