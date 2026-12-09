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
import { getInvestigationTeams } from './investigation_teams';
import { TeamLink } from './team_link';

interface TeamCellProps {
  metadata: Pick<
    InvestigationMetadata,
    'team' | 'teams' | 'removed_teams' | 'routing' | 'suggested_owners'
  >;
}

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

/** The responsible teams of an investigation, on one line: the first team as a link, and "+N" with the rest in a tooltip. */
export const TeamCell = ({ metadata }: TeamCellProps) => {
  const { data } = useOwnershipTeams();
  const names = useMemo(() => {
    const records = new Map((data?.teams ?? []).map((candidate) => [candidate.slug, candidate]));
    return getInvestigationTeams(metadata).map((slug) => ({
      slug,
      name: records.get(slug)?.name ?? slug,
    }));
  }, [metadata, data?.teams]);
  if (names.length === 0) {
    // Not routed: the owner nobody confirmed yet, dashed with a question mark.
    const [suggested] =
      metadata.routing === 'owner_not_confirmed' ? (metadata.suggested_owners ?? []) : [];
    if (!suggested) {
      return null;
    }
    const name = (data?.teams ?? []).find((team) => team.slug === suggested)?.name ?? suggested;
    return (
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
          data-test-subj="nightshiftTeamCellSuggested"
        >
          {`${name}?`}
        </EuiBadge>
      </EuiToolTip>
    );
  }

  const [first] = names;
  const extra = names.length - 1;

  return (
    <EuiFlexGroup
      gutterSize="xs"
      wrap={false}
      responsive={false}
      alignItems="center"
      data-test-subj="nightshiftTeamCell"
      css={oneLine}
    >
      <EuiFlexItem grow={false} css={shrinkable}>
        <span css={truncated} title={first.name} data-test-subj="nightshiftTeamCellFirst">
          <EuiBadge color="default" data-test-subj="nightshiftTeamCellChip">
            <TeamLink slug={first.slug} name={first.name} />
          </EuiBadge>
        </span>
      </EuiFlexItem>
      {extra > 0 ? (
        <EuiFlexItem grow={false} css={css({ flexShrink: 0 })}>
          <EuiToolTip
            content={
              <ul data-test-subj="nightshiftTeamCellAll">
                {names.map(({ slug, name }) => (
                  <li key={slug}>{name}</li>
                ))}
              </ul>
            }
          >
            <EuiBadge color="hollow" tabIndex={0} data-test-subj="nightshiftTeamCellMore">
              +{extra}
            </EuiBadge>
          </EuiToolTip>
        </EuiFlexItem>
      ) : null}
    </EuiFlexGroup>
  );
};
