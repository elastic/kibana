/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FC } from 'react';
import React, { memo, useMemo } from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { DataTableRecord } from '@kbn/discover-utils';
import { getFieldValue } from '@kbn/discover-utils';
import { ALERT_SEVERITY, EVENT_KIND } from '@kbn/rule-data-utils';
import { flyoutHeaderBlockStyles } from '../../shared/components/flyout_header_block';
import { EventKind } from './constants/event_kinds';
import { Assignees } from './components/assignees';
import { Title } from './components/title';
import { DocumentEntityBadge } from './components/document_entity_badge';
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
import { DocumentPagination, useShowDocumentPagination } from './components/document_pagination';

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
 * Renders severity, title, timestamp, an entity badge, and alert-only summary
 * blocks (status, risk score, assignees, and notes).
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

    const showPagination = useShowDocumentPagination();
    const hasSeverity = useMemo(() => {
      const alertSeverity = getFieldValue(hit, ALERT_SEVERITY);
      const eventSeverity = getFieldValue(hit, 'event.severity');
      return alertSeverity != null || eventSeverity != null;
    }, [hit]);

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
        {(hasSeverity || showPagination) && (
          <>
            <EuiFlexGroup
              gutterSize="s"
              justifyContent="spaceBetween"
              alignItems="center"
              responsive={false}
            >
              <EuiFlexItem grow={false}>
                <DocumentSeverity hit={hit} />
              </EuiFlexItem>
              {showPagination && (
                <EuiFlexItem grow={false}>
                  <DocumentPagination />
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
            <EuiSpacer size="s" />
          </>
        )}
        <Title hit={hit} hideLink={!canReadRules || isRulePreview} />
        <EuiSpacer size="xs" />
        <Timestamp hit={hit} />
        <DocumentEntityBadge hit={hit} />
        {isAlert && (
          <>
            <EuiSpacer size="m" />
            <EuiFlexGroup
              direction="row"
              gutterSize="s"
              responsive={false}
              wrap
              data-test-subj={ALERT_SUMMARY_PANEL_TEST_ID}
            >
              <EuiFlexItem css={flyoutHeaderBlockStyles}>
                <EuiFlexGroup direction="row" gutterSize="s" responsive={false}>
                  <EuiFlexItem>
                    <Status
                      hit={hit}
                      renderCellActions={renderCellActions}
                      onAlertUpdated={onAlertUpdated}
                    />
                  </EuiFlexItem>
                  <EuiFlexItem>
                    <RiskScore hit={hit} />
                  </EuiFlexItem>
                </EuiFlexGroup>
              </EuiFlexItem>
              <EuiFlexItem css={flyoutHeaderBlockStyles}>
                <EuiFlexGroup direction="row" gutterSize="s" responsive={false} alignItems="center">
                  <EuiFlexItem>
                    <Assignees
                      hit={hit}
                      onAlertUpdated={onAlertUpdated}
                      showAssignees={!isRulePreview}
                    />
                  </EuiFlexItem>
                  <EuiFlexItem>
                    <Notes
                      documentId={hit.raw._id ?? ''}
                      onShowNotes={onShowNotes}
                      disabled={isRulePreview}
                    />
                  </EuiFlexItem>
                </EuiFlexGroup>
              </EuiFlexItem>
            </EuiFlexGroup>
          </>
        )}
      </>
    );
  }
);

Header.displayName = 'Header';
