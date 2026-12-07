/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiEmptyPrompt, EuiSpacer, EuiTitle } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { useTeams } from '../../../data/ownership/use_ownership';
import { TeamOwnershipPanel } from './ownership_panel';
import { WikiPageView } from './page_view';
import type { WikiPageSummary } from './types';

/**
 * A team's entry, reached from a team name anywhere in Nightshift. It shows the wiki page when
 * there is one, and the team's ownership controls either way.
 */
export const TeamView = ({
  slug,
  pages,
  canManage,
  onSelectPage,
  hideMeta = false,
}: {
  slug: string;
  pages: WikiPageSummary[];
  canManage: boolean;
  onSelectPage: (id: string) => void;
  hideMeta?: boolean;
}) => {
  const { data, isLoading } = useTeams();
  const page = pages.find(
    (candidate) =>
      candidate.entity_type === 'team' &&
      candidate.status !== 'archived' &&
      candidate.id === `wiki_team_${slug}`
  );
  const team = data?.teams.find((candidate) => candidate.slug === slug);

  if (page) {
    return (
      <WikiPageView
        pageId={page.id}
        canManage={canManage}
        hideMeta={hideMeta}
        onArchived={() => onSelectPage('')}
      />
    );
  }
  if (!team) {
    return isLoading ? null : (
      <EuiEmptyPrompt
        iconType="users"
        title={
          <h2>
            {i18n.translate('xpack.nightshift.team.notFound', { defaultMessage: 'Team not found' })}
          </h2>
        }
      />
    );
  }
  return (
    <div data-test-subj="nightshiftTeamView">
      <EuiTitle size="s">
        <h2>{team.name}</h2>
      </EuiTitle>
      <EuiSpacer size="m" />
      <TeamOwnershipPanel team={team} canManage={canManage} />
    </div>
  );
};
