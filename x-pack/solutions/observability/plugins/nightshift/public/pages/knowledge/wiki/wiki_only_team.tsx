/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiLoadingSpinner } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useEffect, useRef, useState } from 'react';
import { ObjectFlyoutLayout } from '../../ownership/object_flyout';
import { useOwnershipApiActions } from '../../../data/ownership/use_ownership_api';
import { TeamFlyout } from '../../ownership/team_flyout';

/**
 * A team the wiki only wrote about opens in the same flyout as any other team. It has no record
 * yet, so one is made as suggested on opening (idempotent by name, as for a service seen only in
 * the data), and then the team's flyout shows it with its tick to confirm. `id` is the team's
 * slug; `name` is what the entry calls it.
 */
export const WikiOnlyTeamFlyout = ({
  id,
  name,
  onClose,
}: {
  id: string;
  name: string;
  onClose: () => void;
}) => {
  const { recordSeenTeam } = useOwnershipApiActions();
  const [ready, setReady] = useState(false);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) {
      return;
    }
    started.current = true;
    recordSeenTeam
      .mutateAsync({
        name,
        source: 'Nightshift wiki',
        evidence: i18n.translate('xpack.nightshift.knowledge.wikiOnlyTeam.evidence', {
          defaultMessage: 'The wiki has an entry about this team.',
        }),
      })
      .catch(() => undefined)
      .finally(() => setReady(true));
    // Once per opened team.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return ready ? (
    <TeamFlyout id={id} onClose={onClose} />
  ) : (
    // The flyout around it is already open: this fills it while the record is made.
    <ObjectFlyoutLayout
      onClose={onClose}
      testSubject="nightshiftTeamFlyout"
      typeLabel="Team"
      name={name}
    >
      <EuiLoadingSpinner size="l" data-test-subj="nightshiftWikiOnlyTeamLoading" />
    </ObjectFlyoutLayout>
  );
};
