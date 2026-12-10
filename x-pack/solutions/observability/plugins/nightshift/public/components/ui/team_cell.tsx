/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import { EuiBadge, EuiFlexGroup, EuiFlexItem, EuiToolTip } from '@elastic/eui';
import type { InvestigationMetadata } from '@kbn/agentic-investigations-plugin/common';
import React, { useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import { useOwnershipTeams } from '../../data/ownership/use_ownership_api';
import { getInvestigationTeamBadges, type InvestigationTeamRole } from './investigation_teams';
import { TeamLink } from './team_link';

interface TeamCellProps {
  /** Only the teams with this part; every team when absent. */
  role?: InvestigationTeamRole;
  metadata: Pick<
    InvestigationMetadata,
    | 'team'
    | 'teams'
    | 'removed_teams'
    | 'routing'
    | 'suggested_owners'
    | 'affected_teams'
    | 'team_suggestions'
  >;
}

/** How many team badges to show before collapsing the rest behind +N. */
const MAX_SHOWN = 2;

const dashed = css`
  border-style: dashed;
`;

const oneLine = css`
  flex-wrap: nowrap;
  overflow: hidden;
  min-width: 0;
  max-width: 100%;
`;
const shrinkable = css`
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
`;
const truncated = css`
  display: block;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  & > a {
    display: block;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
`;

/**
 * Responsible and impacted teams on one line as badges; unconfirmed suggestions as dashed
 * "Name?". Extra teams collapse behind +N.
 */
export const TeamCell = ({ metadata, role }: TeamCellProps) => {
  const { data } = useOwnershipTeams();
  const badges = useMemo(() => {
    const records = new Map((data?.teams ?? []).map((candidate) => [candidate.slug, candidate]));
    return getInvestigationTeamBadges(metadata, role).map(({ slug, suggested }) => ({
      slug,
      suggested,
      name: records.get(slug)?.name ?? slug,
    }));
  }, [metadata, role, data?.teams]);

  if (badges.length === 0) {
    return null;
  }

  const shown = badges.slice(0, MAX_SHOWN);
  const rest = badges.slice(MAX_SHOWN);

  return (
    <EuiFlexGroup
      gutterSize="xs"
      wrap={false}
      responsive={false}
      alignItems="center"
      data-test-subj="nightshiftTeamCell"
      css={oneLine}
    >
      {shown.map(({ slug, name, suggested }, index) => (
        <EuiFlexItem key={slug} grow={false} css={shrinkable}>
          {suggested ? (
            <EuiToolTip
              content={i18n.translate('xpack.nightshift.teamCell.ownerNotConfirmed', {
                defaultMessage:
                  'Owner not confirmed: {team} is suggested as owner of the alerted service',
                values: { team: name },
              })}
            >
              <EuiBadge
                color="hollow"
                tabIndex={0}
                css={dashed}
                data-test-subj={
                  index === 0
                    ? 'nightshiftTeamCellSuggested'
                    : `nightshiftTeamCellSuggested-${slug}`
                }
              >
                {`${name}?`}
              </EuiBadge>
            </EuiToolTip>
          ) : (
            <span
              css={truncated}
              title={name}
              data-test-subj={index === 0 ? 'nightshiftTeamCellFirst' : undefined}
            >
              <EuiBadge
                color="default"
                data-test-subj={
                  index === 0 ? 'nightshiftTeamCellChip' : `nightshiftTeamCellChip-${slug}`
                }
              >
                <TeamLink slug={slug} name={name} />
              </EuiBadge>
            </span>
          )}
        </EuiFlexItem>
      ))}
      {rest.length > 0 ? (
        <EuiFlexItem grow={false} css={css({ flexShrink: 0 })}>
          <EuiToolTip
            content={
              <ul data-test-subj="nightshiftTeamCellAll">
                {badges.map(({ slug, name, suggested }) => (
                  <li key={slug}>{suggested ? `${name}?` : name}</li>
                ))}
              </ul>
            }
          >
            <EuiBadge color="hollow" tabIndex={0} data-test-subj="nightshiftTeamCellMore">
              +{rest.length}
            </EuiBadge>
          </EuiToolTip>
        </EuiFlexItem>
      ) : null}
    </EuiFlexGroup>
  );
};
