/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import {
  NIGHTSHIFT_INVESTIGATION_LOCATOR_ID,
  type InvestigationLocatorParams,
} from '@kbn/nightshift-investigations-plugin/common';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import { getFormattedError } from '../../../common/errors';
import { SeverityBadge } from '../../../components/ui/severity_badge';
import { useFormatTimestamp } from '../../../hooks/use_format_timestamp';
import { useKibana } from '../../../hooks/use_kibana';
import { formatRelativeTime } from '../significant_events/significant_event_fields';
import { getInvestigationDisplayTitle } from './investigation_fields';
import { useRecentInvestigations } from './use_recent_investigations';

const TITLE = i18n.translate('xpack.nightshift.homepageV2.recentInvestigations.title', {
  defaultMessage: 'Recent investigations',
});

const DESCRIPTION = i18n.translate('xpack.nightshift.homepageV2.recentInvestigations.description', {
  defaultMessage: 'What Elastic nightshift looked into most recently.',
});

const VIEW_ALL_LABEL = i18n.translate('xpack.nightshift.homepageV2.recentInvestigations.viewAll', {
  defaultMessage: 'View all',
});

const LOAD_ERROR_TITLE = i18n.translate(
  'xpack.nightshift.homepageV2.recentInvestigations.loadError',
  { defaultMessage: 'Could not load investigations' }
);

const RETRY_LABEL = i18n.translate('xpack.nightshift.homepageV2.recentInvestigations.retry', {
  defaultMessage: 'Try again',
});

const EMPTY_TITLE = i18n.translate('xpack.nightshift.homepageV2.recentInvestigations.emptyTitle', {
  defaultMessage: 'No investigations yet',
});

const EMPTY_BODY = i18n.translate('xpack.nightshift.homepageV2.recentInvestigations.emptyBody', {
  defaultMessage: 'Investigate an alert or a significant event and it shows up here.',
});

const UNTITLED_LABEL = i18n.translate('xpack.nightshift.homepageV2.recentInvestigations.untitled', {
  defaultMessage: 'Untitled investigation',
});

const RUNNING_LABEL = i18n.translate('xpack.nightshift.homepageV2.recentInvestigations.running', {
  defaultMessage: 'In progress',
});

const OPEN_LABEL = i18n.translate('xpack.nightshift.homepageV2.recentInvestigations.open', {
  defaultMessage: 'Open',
});

const CLOSED_LABEL = i18n.translate('xpack.nightshift.homepageV2.recentInvestigations.closed', {
  defaultMessage: 'Closed',
});

const startedLabel = (relativeTime: string) =>
  i18n.translate('xpack.nightshift.homepageV2.recentInvestigations.started', {
    defaultMessage: 'Started {relativeTime}',
    values: { relativeTime },
  });

const InvestigationStatusBadge = ({ investigation }: { investigation: InvestigationSummary }) => {
  if (investigation.in_progress) {
    return (
      <EuiBadge
        color="primary"
        iconType="clock"
        data-test-subj="nightshiftHomepageV2InvestigationStatus"
      >
        {RUNNING_LABEL}
      </EuiBadge>
    );
  }
  return (
    <EuiBadge
      color={investigation.metadata.status === 'closed' ? 'default' : 'hollow'}
      data-test-subj="nightshiftHomepageV2InvestigationStatus"
    >
      {investigation.metadata.status === 'closed' ? CLOSED_LABEL : OPEN_LABEL}
    </EuiBadge>
  );
};

/** The newest investigations, each linking to its flyout on the Investigations page. */
export function RecentInvestigationsSection(): React.ReactElement {
  const { application, share } = useKibana().services;
  const formatTimestamp = useFormatTimestamp();
  const investigationLocator = share.url.locators.get<InvestigationLocatorParams>(
    NIGHTSHIFT_INVESTIGATION_LOCATOR_ID
  );
  const investigationsUrl = application.getUrlForApp(NIGHTSHIFT_APP_ID, {
    path: '/investigations',
  });
  const { data: investigations, isLoading, error, refetch } = useRecentInvestigations();

  const renderBody = () => {
    if (isLoading) {
      return (
        <EuiFlexGroup justifyContent="center">
          <EuiLoadingSpinner
            size="l"
            data-test-subj="nightshiftHomepageV2RecentInvestigationsLoading"
          />
        </EuiFlexGroup>
      );
    }
    if (error) {
      return (
        <KbnDangerCallout
          announceOnMount
          title={LOAD_ERROR_TITLE}
          text={getFormattedError(error).message}
          size="s"
          data-test-subj="nightshiftHomepageV2RecentInvestigationsError"
          actionProps={{
            primary: {
              children: RETRY_LABEL,
              iconType: 'refresh',
              onClick: () => void refetch(),
              'data-test-subj': 'nightshiftHomepageV2RecentInvestigationsRetry',
            },
          }}
        />
      );
    }
    if (!investigations?.length) {
      return (
        <EuiEmptyPrompt
          iconType="magnify"
          titleSize="xs"
          title={<h3>{EMPTY_TITLE}</h3>}
          body={<p>{EMPTY_BODY}</p>}
          data-test-subj="nightshiftHomepageV2RecentInvestigationsEmpty"
        />
      );
    }
    return (
      <EuiFlexGroup direction="column" gutterSize="s">
        {investigations.map((investigation) => {
          const title = getInvestigationDisplayTitle(investigation) ?? UNTITLED_LABEL;
          const href = investigationLocator?.getRedirectUrl({ investigationId: investigation.id });
          const { severity } = investigation.metadata;
          return (
            <EuiFlexItem key={investigation.id}>
              <EuiPanel
                hasBorder
                paddingSize="s"
                data-test-subj="nightshiftHomepageV2RecentInvestigation"
              >
                <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
                  <EuiFlexItem grow={false} css={{ minWidth: 80 }}>
                    <SeverityBadge severity={severity} textSize="s" />
                  </EuiFlexItem>
                  <EuiFlexItem css={{ minWidth: 0 }}>
                    <EuiText size="s" className="eui-textTruncate">
                      <EuiLink
                        href={href}
                        title={title}
                        data-test-subj="nightshiftHomepageV2RecentInvestigationLink"
                      >
                        <strong>{title}</strong>
                      </EuiLink>
                    </EuiText>
                    <EuiText
                      size="xs"
                      color="subdued"
                      data-test-subj="nightshiftHomepageV2InvestigationStarted"
                    >
                      <span title={formatTimestamp(investigation.created_at)}>
                        {startedLabel(formatRelativeTime(investigation.created_at))}
                      </span>
                    </EuiText>
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <InvestigationStatusBadge investigation={investigation} />
                  </EuiFlexItem>
                </EuiFlexGroup>
              </EuiPanel>
            </EuiFlexItem>
          );
        })}
      </EuiFlexGroup>
    );
  };

  return (
    <section data-test-subj="nightshiftHomepageV2RecentInvestigations">
      <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" responsive={false}>
        <EuiFlexItem>
          <EuiTitle size="s">
            <h2>{TITLE}</h2>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="s"
            href={investigationsUrl}
            data-test-subj="nightshiftHomepageV2RecentInvestigationsViewAll"
          >
            {VIEW_ALL_LABEL}
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiText size="s" color="subdued">
        <p>{DESCRIPTION}</p>
      </EuiText>
      <EuiSpacer size="m" />
      {renderBody()}
    </section>
  );
}
