/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC, ReactNode } from 'react';
import React, { memo, useMemo } from 'react';
import { EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { DataTableRecord } from '@kbn/discover-utils';
import { getFieldValue } from '@kbn/discover-utils';
import { EVENT_KIND } from '@kbn/rule-data-utils';
import { InfoBlocks } from '@kbn/flyout-info-blocks';
import { FlyoutHeaderBlockValueOnlyContext } from '../../shared/components/flyout_header_block';
import { EventKind } from './constants/event_kinds';
import { Assignees } from './components/assignees';
import { Title } from './components/title';
import { Status } from './components/status';
import { Notes } from '../../shared/components/notes';
import { DocumentSeverity } from './components/severity';
import { Timestamp } from '../../shared/components/timestamp';
import { RiskScore } from './components/risk_score';
import {
  ALERT_SUMMARY_PANEL_TEST_ID,
  DOCUMENT_FLYOUT_HEADER_SHARE_BUTTON_TEST_ID,
} from '../../shared/components/test_ids';
import type { CellActionRenderer } from '../../shared/components/cell_actions';
import { noopCellActionRenderer } from '../../shared/components/cell_actions';
import { useUserPrivileges } from '../../../common/components/user_privileges';
import { useIsInSecurityApp } from '../../../common/hooks/is_in_security_app';
import { ShareUrlIconButton } from '../../shared/components/share_url_icon_button';
import { FlyoutHeaderActions } from '../../shared/components/flyout_header_actions';
import { useGetFlyoutLink } from './hooks/use_get_flyout_link';
import { isRulePreviewDocument } from '../../shared/utils/is_rule_preview_document';
import { DocumentPagination } from './components/document_pagination';

const SHARE_ALERT_LABEL = i18n.translate(
  'xpack.securitySolution.flyoutV2.document.header.shareAlertLabel',
  {
    defaultMessage: 'Copy link to alert',
  }
);

export interface HeaderProps {
  /**
   * The document to display
   */
  hit: DataTableRecord;
  /**
   * Optional cell action renderer for status interactions.
   */
  renderCellActions?: CellActionRenderer;
  /**
   * Optional callback invoked after alert mutations to refresh flyout data.
   */
  onAlertUpdated: () => void;
  /**
   * Callback that opens the notes details view.
   */
  onShowNotes: () => void;
}

/**
 * Document header for the flyout_v2 document flyout.
 * Renders severity, timestamp, title (as a rule-details link for alerts),
 * and alert-only summary blocks (status, risk score assignees, and notes).
 * The share button is only shown inside the Security Solution app: its link opens the alerts page,
 * which would navigate users away from where they are (e.g. Discover, that has its own share button).
 */
export const Header: FC<HeaderProps> = memo(
  ({ hit, renderCellActions = noopCellActionRenderer, onAlertUpdated, onShowNotes }) => {
    const canReadRules = useUserPrivileges().rulesPrivileges.rules.read;
    const isAlert = useMemo(
      () => (getFieldValue(hit, EVENT_KIND) as string) === EventKind.signal,
      [hit]
    );
    const isRulePreview = useMemo(() => isRulePreviewDocument(hit), [hit]);
    const isInSecurityApp = useIsInSecurityApp();

    const alertDetailsLink = useGetFlyoutLink({
      eventId: hit.raw._id ?? '',
      indexName: hit.raw._index ?? '',
      timestamp: String(hit.flattened?.['@timestamp'] ?? ''),
    });

    return (
      <>
        <FlyoutHeaderActions>
          <ShareUrlIconButton
            url={isAlert && isInSecurityApp ? alertDetailsLink : null}
            tooltip={SHARE_ALERT_LABEL}
            ariaLabel={SHARE_ALERT_LABEL}
            dataTestSubj={DOCUMENT_FLYOUT_HEADER_SHARE_BUTTON_TEST_ID}
          />
        </FlyoutHeaderActions>
        <Title hit={hit} hideLink={!canReadRules || isRulePreview} />
        <EuiSpacer size="xs" />
        <Timestamp hit={hit} />
        <EuiSpacer size="s" />
        <DocumentSeverity hit={hit} />
        <DocumentPagination />
        {isAlert && (
          <>
            <EuiSpacer size="m" />
            <FlyoutHeaderBlockValueOnlyContext.Provider value>
              <div
                // The column dividers start 16px from the top by default, below the 12px padding where
                // the titles start. Start them at the titles instead, so no text sits above a line.
                css={({ euiTheme }) => ({
                  'dl > *::before': { insetBlock: euiTheme.size.m },
                })}
              >
              <InfoBlocks
                maxColumns={4}
                data-test-subj={ALERT_SUMMARY_PANEL_TEST_ID}
                items={[
                  {
                    id: 'status',
                    title: STATUS_TITLE,
                    value: (
                      <InfoValue>
                        <Status
                          hit={hit}
                          renderCellActions={renderCellActions}
                          onAlertUpdated={onAlertUpdated}
                        />
                      </InfoValue>
                    ),
                  },
                  {
                    id: 'riskScore',
                    title: RISK_SCORE_TITLE,
                    value: (
                      <InfoValue>
                        <RiskScore hit={hit} />
                      </InfoValue>
                    ),
                  },
                  {
                    id: 'assignees',
                    title: ASSIGNEES_TITLE,
                    value: (
                      <InfoValue>
                        <Assignees
                          hit={hit}
                          onAlertUpdated={onAlertUpdated}
                          showAssignees={!isRulePreview}
                        />
                      </InfoValue>
                    ),
                  },
                  {
                    id: 'notes',
                    title: NOTES_TITLE,
                    value: (
                      <InfoValue>
                        <Notes
                          documentId={hit.raw._id ?? ''}
                          onShowNotes={onShowNotes}
                          disabled={isRulePreview}
                        />
                      </InfoValue>
                    ),
                  },
                ]}
              />
              </div>
            </FlyoutHeaderBlockValueOnlyContext.Provider>
          </>
        )}
      </>
    );
  }
);

Header.displayName = 'Header';/**
 * Gives every value of the info blocks the same height and centers it, so the card has the same
 * padding above the titles and below the values whichever control a value holds.
 */
const InfoValue: FC<{ children: ReactNode }> = ({ children }) => (
  <div css={{ minHeight: 32, display: 'flex', alignItems: 'center' }}>{children}</div>
);

const STATUS_TITLE = i18n.translate('xpack.securitySolution.flyout.document.header.infoBlocks.status', {
  defaultMessage: 'Status',
});
const RISK_SCORE_TITLE = i18n.translate(
  'xpack.securitySolution.flyout.document.header.infoBlocks.riskScore',
  { defaultMessage: 'Risk score' }
);
const ASSIGNEES_TITLE = i18n.translate(
  'xpack.securitySolution.flyout.document.header.infoBlocks.assignees',
  { defaultMessage: 'Assignees' }
);
const NOTES_TITLE = i18n.translate('xpack.securitySolution.flyout.document.header.infoBlocks.notes', {
  defaultMessage: 'Notes',
});


