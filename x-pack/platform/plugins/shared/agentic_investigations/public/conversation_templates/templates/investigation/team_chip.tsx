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
import { useTeamList } from '../../../investigations/team_provider';

/**
 * The team on a card. A team that is only suggested, whether the investigation says so or the
 * team's own record is not accepted yet, is dashed and says where it came from on hover. With no
 * team yet, the first suggested one stands in, dashed.
 */
export const TeamChip = ({
  metadata,
}: {
  metadata: Pick<
    InvestigationMetadata,
    'team' | 'team_status' | 'team_source' | 'team_suggestions'
  >;
}) => {
  const { teams } = useTeamList();
  const slug = metadata.team ?? metadata.team_suggestions?.[0];
  if (!slug) {
    return null;
  }
  const record = teams.find((team) => team.slug === slug);
  const name = record?.name ?? slug;
  const isSuggested =
    !metadata.team || metadata.team_status === 'suggested' || record?.status === 'suggested';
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
