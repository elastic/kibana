/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import { EuiBadge, EuiToolTip } from '@elastic/eui';
import type { InvestigationMetadata } from '@kbn/agentic-investigations-plugin/common';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { useTeams } from '../../data/ownership/use_ownership';
import { TeamLink } from './team_link';

interface TeamCellProps {
  metadata: Pick<InvestigationMetadata, 'team' | 'team_status' | 'team_source'>;
  /** Called when a person accepts a suggested team for this investigation. */
  onAccept?: (team: string) => void;
}

/**
 * The owning team of an investigation. A team the ownership records are sure of is plain text; a
 * suggested one is dashed, says where it came from, and a click accepts it for this investigation.
 */
export const TeamCell = ({ metadata, onAccept }: TeamCellProps) => {
  const { data } = useTeams();
  const { team } = metadata;
  if (!team) {
    return null;
  }
  const name = data?.teams.find((candidate) => candidate.slug === team)?.name ?? team;

  if (metadata.team_status !== 'suggested') {
    return (
      <EuiToolTip content={metadata.team_source}>
        <span data-test-subj="nightshiftTeamCell">
          <TeamLink slug={team} name={name} />
        </span>
      </EuiToolTip>
    );
  }
  return (
    <EuiToolTip
      content={[
        metadata.team_source,
        i18n.translate('xpack.nightshift.teamCell.suggestedHint', {
          defaultMessage: 'Suggested. Click to accept for this investigation.',
        }),
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <EuiBadge
        color="hollow"
        css={css`
          border-style: dashed;
        `}
        data-test-subj="nightshiftTeamCellSuggested"
        onClick={() => onAccept?.(team)}
        onClickAriaLabel={i18n.translate('xpack.nightshift.teamCell.acceptAria', {
          defaultMessage: 'Accept team {team}',
          values: { team: name },
        })}
      >
        {name}
      </EuiBadge>
    </EuiToolTip>
  );
};
