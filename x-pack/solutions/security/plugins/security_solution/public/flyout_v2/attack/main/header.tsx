/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React, { memo, useMemo } from 'react';
import { EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { DataTableRecord } from '@kbn/discover-utils';
import { FlyoutHeaderInfoBlocks } from '../../shared/components/flyout_header_info_blocks';
import { Notes } from '../../shared/components/notes';
import { HeaderTitle } from './components/header_title';
import { Status } from './components/status';
import { AlertsCount } from './components/alerts_count';
import { Assignees } from './components/assignees';
import { HEADER_SHARE_BUTTON_TEST_ID, HEADER_SUMMARY_PANEL_TEST_ID } from './constants/test_ids';
import { ShareUrlIconButton } from '../../shared/components/share_url_icon_button';
import { FlyoutHeaderActions } from '../../shared/components/flyout_header_actions';
import { useGetAttackFlyoutLink } from './hooks/use_get_attack_flyout_link';
import { useIsInSecurityApp } from '../../../common/hooks/is_in_security_app';

const SHARE_ATTACK_LABEL = i18n.translate(
  'xpack.securitySolution.flyoutV2.attack.header.shareAttackLabel',
  {
    defaultMessage: 'Copy link to attack',
  }
);

const STATUS_TITLE = i18n.translate(
  'xpack.securitySolution.flyoutV2.attack.header.infoBlocks.status',
  { defaultMessage: 'Status' }
);
const ALERTS_TITLE = i18n.translate(
  'xpack.securitySolution.flyoutV2.attack.header.infoBlocks.alerts',
  { defaultMessage: 'Alerts' }
);
const ASSIGNEES_TITLE = i18n.translate(
  'xpack.securitySolution.flyoutV2.attack.header.infoBlocks.assignees',
  { defaultMessage: 'Assignees' }
);
const NOTES_TITLE = i18n.translate(
  'xpack.securitySolution.flyoutV2.attack.header.infoBlocks.notes',
  { defaultMessage: 'Notes' }
);

export interface HeaderProps {
  /**
   * The attack document to display.
   */
  hit: DataTableRecord;
  /**
   * Called after attack mutations (status change, assignee update, etc.) to refresh related views.
   */
  onAttackUpdated: () => void;
  /**
   * Called when the user clicks the notes button to open the notes tool flyout.
   */
  onShowNotes: () => void;
}

/**
 * Assembled header for the attack flyout. Renders the title, status,
 * alerts count, assignees, and notes. The four summary blocks share one bordered card, like the
 * document flyout header. Padding is provided by the parent `EuiFlyoutHeader`.
 * The share button is only shown inside the Security Solution app: its link opens the attacks page,
 * which would navigate users away from where they are (e.g. Discover, that has its own share button).
 */
export const Header: FC<HeaderProps> = memo(({ hit, onAttackUpdated, onShowNotes }) => {
  const documentId = useMemo(() => hit.raw._id ?? '', [hit]);
  const isInSecurityApp = useIsInSecurityApp();

  const attackDetailsLink = useGetAttackFlyoutLink({
    attackId: hit.raw._id ?? '',
    indexName: hit.raw._index ?? '',
    timestamp: hit.flattened?.['@timestamp'] ? String(hit.flattened['@timestamp']) : undefined,
  });

  return (
    <>
      <FlyoutHeaderActions>
        <ShareUrlIconButton
          url={isInSecurityApp ? attackDetailsLink : null}
          tooltip={SHARE_ATTACK_LABEL}
          ariaLabel={SHARE_ATTACK_LABEL}
          dataTestSubj={HEADER_SHARE_BUTTON_TEST_ID}
        />
      </FlyoutHeaderActions>
      <HeaderTitle hit={hit} />
      <EuiSpacer size="m" />
      <FlyoutHeaderInfoBlocks
        maxColumns={4}
        data-test-subj={HEADER_SUMMARY_PANEL_TEST_ID}
        items={[
          {
            id: 'status',
            title: STATUS_TITLE,
            value: <Status hit={hit} onAttackUpdated={onAttackUpdated} />,
          },
          { id: 'alerts', title: ALERTS_TITLE, value: <AlertsCount hit={hit} /> },
          {
            id: 'assignees',
            title: ASSIGNEES_TITLE,
            value: <Assignees hit={hit} onAttackUpdated={onAttackUpdated} />,
          },
          {
            id: 'notes',
            title: NOTES_TITLE,
            value: <Notes documentId={documentId} onShowNotes={onShowNotes} />,
          },
        ]}
      />
    </>
  );
});

Header.displayName = 'Header';
