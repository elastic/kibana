/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import { EuiBadge, EuiFlexGroup, EuiFlexItem, EuiToolTip } from '@elastic/eui';
import type { InvestigationMetadata } from '@kbn/agentic-investigations-plugin/common';
import { i18n } from '@kbn/i18n';
import React, { useMemo } from 'react';
import { useTeams } from '../../data/ownership/use_ownership';
import { getInvestigationTeams } from './investigation_teams';
import { TeamLink } from './team_link';
import { OwnershipEvidencePopover } from './ownership_evidence';

interface TeamCellProps {
  metadata: Pick<
    InvestigationMetadata,
    | 'team'
    | 'teams'
    | 'team_status'
    | 'team_source'
    | 'team_suggestions'
    | 'removed_teams'
    | 'services'
  >;
  /** Called when a person accepts a suggested team for this investigation. */
  onAccept?: (team: string) => void;
}

/**
 * The teams of an investigation. An accepted team is a link; a suggested one is dashed, says where
 * it came from, and a click accepts it for this investigation.
 */
export const TeamCell = ({ metadata, onAccept }: TeamCellProps) => {
  const { data } = useTeams();
  const records = useMemo(
    () => new Map((data?.teams ?? []).map((candidate) => [candidate.slug, candidate])),
    [data?.teams]
  );
  const teams = useMemo(
    () =>
      getInvestigationTeams(
        metadata,
        new Map([...records].map(([slug, record]) => [slug, record.status]))
      ),
    [metadata, records]
  );
  if (teams.length === 0) {
    return null;
  }

  return (
    <EuiFlexGroup gutterSize="xs" wrap responsive={false} data-test-subj="nightshiftTeamCell">
      {teams.map(({ slug, isSuggested }) => {
        const name = records.get(slug)?.name ?? slug;
        return (
          <EuiFlexItem grow={false} key={slug}>
            {isSuggested ? (
              <OwnershipEvidencePopover
                team={slug}
                service={metadata.services?.[0]}
                investigationSource={slug === metadata.team ? metadata.team_source : undefined}
              >
                <EuiBadge
                  color="hollow"
                  css={css`
                    border-style: dashed;
                  `}
                  data-test-subj="nightshiftTeamCellSuggested"
                  onClick={() => onAccept?.(slug)}
                  onClickAriaLabel={i18n.translate('xpack.nightshift.teamCell.acceptAria', {
                    defaultMessage: 'Accept team {team}',
                    values: { team: name },
                  })}
                >
                  {name}
                </EuiBadge>
              </OwnershipEvidencePopover>
            ) : (
              <EuiToolTip content={slug === metadata.team ? metadata.team_source : undefined}>
                <span>
                  <TeamLink slug={slug} name={name} />
                </span>
              </EuiToolTip>
            )}
          </EuiFlexItem>
        );
      })}
    </EuiFlexGroup>
  );
};
