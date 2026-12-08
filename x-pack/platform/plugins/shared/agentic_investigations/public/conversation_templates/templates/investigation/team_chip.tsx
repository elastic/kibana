/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge } from '@elastic/eui';
import type { InvestigationMetadata } from '../../../../common';
import { useTeamList } from '../../../investigations/team_provider';

/** The team on a card, as its plain name. */
export const TeamChip = ({ metadata }: { metadata: Pick<InvestigationMetadata, 'team'> }) => {
  const { teams } = useTeamList();
  if (!metadata.team) {
    return null;
  }
  const name = teams.find((team) => team.slug === metadata.team)?.name ?? metadata.team;
  return (
    <EuiBadge color="hollow" iconType="users" data-test-subj="investigationCardTeam">
      {name}
    </EuiBadge>
  );
};
