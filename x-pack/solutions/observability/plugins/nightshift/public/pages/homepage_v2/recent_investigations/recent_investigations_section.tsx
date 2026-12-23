/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { getNightshiftCapabilities, NIGHTSHIFT_ENABLED_FLAG } from '@kbn/nightshift-shared';
import { dynamic } from '@kbn/shared-ux-utility';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import {
  NIGHTSHIFT_INVESTIGATION_LOCATOR_ID,
  type InvestigationLocatorParams,
} from '@kbn/nightshift-investigations-plugin/common';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { getFormattedError } from '../../../common/errors';
import { INVESTIGATE_BUTTON_LABEL } from '../../../common/messages';
import { InvestigationsEmptyPrompt } from '../../../components/entities/investigation/investigations_empty_prompt';
import { SeverityBadge } from '../../../components/ui/severity_badge';
import {
  isNightshiftSetUp,
  useInvestigatorServiceAccount,
} from '../../../data/service_accounts/use_investigator_service_account';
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

// The modal loads when it first opens.
const StartInvestigationPanel = dynamic(() =>
  import('../../../components/start_investigation_panel').then(
    ({ StartInvestigationPanel: Panel }) => ({ default: Panel })
  )
);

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
  const { application, featureFlags, nightshiftInvestigations, share } = useKibana().services;
  const formatTimestamp = useFormatTimestamp();
  const investigationLocator = share.url.locators.get<InvestigationLocatorParams>(
    NIGHTSHIFT_INVESTIGATION_LOCATOR_ID
  );
  const investigationsUrl = application.getUrlForApp(NIGHTSHIFT_APP_ID, {
    path: '/investigations',
  });
  const automationsUrl = application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: '/automations' });
  const { data: investigations, isLoading, error, refetch } = useRecentInvestigations();

  // Same rule as the Investigations page: manage privilege and the investigations client. The
  // homepage also renders before the setup, when nightshift cannot investigate yet. A failed
  // status read does not hide the actions: only a space known to need the setup does.
  const { canManage } = getNightshiftCapabilities(application.capabilities.nightshift);
  const serviceAccount = useInvestigatorServiceAccount();
  const needsSetup =
    serviceAccount.isLoading ||
    (serviceAccount.isSuccess && !isNightshiftSetUp(serviceAccount.data));
  const canStartInvestigation =
    canManage && nightshiftInvestigations?.investigationsClient != null && !needsSetup;
  const nightshiftEnabled = featureFlags.useBooleanValue(NIGHTSHIFT_ENABLED_FLAG, false);
  const canCreateAutomation = canStartInvestigation && nightshiftEnabled;

  const [isStartInvestigationOpen, setIsStartInvestigationOpen] = useState(false);
  const openStartInvestigation = useCallback(() => setIsStartInvestigationOpen(true), []);
  const closeStartInvestigation = useCallback(() => setIsStartInvestigationOpen(false), []);
  const openAutomations = useCallback(
    () => application.navigateToUrl(automationsUrl),
    [application, automationsUrl]
  );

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
        <InvestigationsEmptyPrompt
          onStartInvestigation={canStartInvestigation ? openStartInvestigation : undefined}
          onCreateAutomation={canCreateAutomation ? openAutomations : undefined}
          ebtElement={NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2}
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
      <EuiFlexGroup
        alignItems="center"
        justifyContent="spaceBetween"
        gutterSize="s"
        responsive={false}
      >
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
        {/* The empty prompt has its own button, so this one shows only above a list. */}
        {canStartInvestigation && Boolean(investigations?.length) && (
          <EuiFlexItem grow={false}>
            <EuiButton
              size="s"
              iconType="inspect"
              onClick={openStartInvestigation}
              data-test-subj="nightshiftHomepageV2RecentInvestigationsInvestigate"
              {...getEbtProps({
                action: NIGHTSHIFT_EBT_ACTIONS.OPEN_START_INVESTIGATION,
                element: NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2,
              })}
            >
              {INVESTIGATE_BUTTON_LABEL}
            </EuiButton>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <EuiText size="s" color="subdued">
        <p>{DESCRIPTION}</p>
      </EuiText>
      <EuiSpacer size="m" />
      {renderBody()}
      {canStartInvestigation && isStartInvestigationOpen && (
        <StartInvestigationPanel onClose={closeStartInvestigation} />
      )}
    </section>
  );
}
