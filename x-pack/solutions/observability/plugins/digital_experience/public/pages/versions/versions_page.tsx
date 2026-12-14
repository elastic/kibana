/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { lazy, Suspense, useMemo, useState } from 'react';
import { EuiEmptyPrompt, EuiLoadingChart, EuiPageSection, EuiSpacer } from '@elastic/eui';
import { AppHeader } from '@kbn/app-header';
import type { DashboardApi } from '@kbn/dashboard-plugin/public';
import { i18n } from '@kbn/i18n';
import { APPLICATION_SOURCE } from '../../../common/application_source';
import type { ApplicationSource } from '../../../common/types/applications';
import { useRouteBreadcrumb } from '../../breadcrumbs/use_route_breadcrumb';
import { ApplicationTabToolbar } from '../../components/application_tab_toolbar';
import { LoadErrorPrompt } from '../../components/load_error_prompt';
import { APPLICATION_OVERVIEW_EBT_ELEMENTS } from '../../ebt_constants';
import { useApplicationData } from '../../hooks/use_application_data';
import { useApplicationLinks } from '../../hooks/use_application_links';
import { useEnvironment } from '../../hooks/use_environment';
import { useFrustrationDashboardAvailable } from '../../hooks/use_frustration_dashboard_available';
import { useLastEnvironments } from '../../hooks/use_last_environments';
import { useTimeRange } from '../../hooks/use_time_range';
import { VersionComparisonFlyout } from '../application_details/otel_overview/components/version_comparison_flyout';
import { VersionsPanel } from '../application_details/otel_overview/components/versions_panel';
import { versionsRequestOf } from '../application_details/otel_overview/utils/versions_request';
import { useSaveAsDashboardMenu } from '../frustration/use_save_as_dashboard_menu';
import { VERSIONS_DESCRIPTION } from './versions_description';

// Loaded on this page only: the dashboard bundle belongs to an optional plugin.
const VersionsDashboard = lazy(async () => {
  const { VersionsDashboard: component } = await import('./components/versions_dashboard');
  return { default: component };
});

const VERSIONS_LABEL = i18n.translate('xpack.digitalExperience.versions.label', {
  defaultMessage: 'Versions',
});

const classicUnavailablePrompt = (
  <EuiPageSection paddingSize="m" restrictWidth={false}>
    <EuiEmptyPrompt
      data-test-subj="digitalExperienceVersionsClassicUnavailable"
      iconType="package"
      title={
        <h2>
          {i18n.translate('xpack.digitalExperience.versions.classicUnavailableTitle', {
            defaultMessage: 'The versions dashboard needs EDOT Browser',
          })}
        </h2>
      }
      body={
        <p>
          {i18n.translate('xpack.digitalExperience.versions.classicUnavailableDescription', {
            defaultMessage:
              'Versions are read from the service.version that EDOT Browser reports. Instrument this application with it to compare its versions.',
          })}
        </p>
      }
    />
  </EuiPageSection>
);

const FETCH_ERROR_TITLE = i18n.translate('xpack.digitalExperience.versions.fetchErrorTitle', {
  defaultMessage: 'Could not load the versions',
});

const DASHBOARD_UNAVAILABLE_BODY = i18n.translate(
  'xpack.digitalExperience.versions.dashboardUnavailable',
  { defaultMessage: 'The dashboard needs the Dashboard and Lens plugins.' }
);

const DASHBOARD_LOADING_LABEL = i18n.translate(
  'xpack.digitalExperience.versions.dashboardLoading',
  {
    defaultMessage: 'Loading the versions dashboard',
  }
);

const dashboardUnavailablePrompt = (
  <EuiEmptyPrompt
    data-test-subj="digitalExperienceVersionsDashboardUnavailable"
    iconType="dashboardApp"
    body={<p>{DASHBOARD_UNAVAILABLE_BODY}</p>}
  />
);

const dashboardLoading = <EuiLoadingChart size="l" aria-label={DASHBOARD_LOADING_LABEL} />;

/** The dashboard's queries only narrow by service and environment, so the table does too. */
const versionsRequest = versionsRequestOf({}, { includeEnvironments: true });

/**
 * The time range and environment of the page, then the table of versions, whose rows open their
 * comparison, and the dashboard of their trends below it.
 */
function VersionsBody({
  serviceName,
  onDashboardApiChange,
}: {
  serviceName: string;
  onDashboardApiChange: (api: DashboardApi | undefined) => void;
}) {
  const versions = useApplicationData(serviceName, versionsRequest);
  const { response } = versions;
  const pickerResponse = useMemo(
    () =>
      response?.environments
        ? { serviceName: response.serviceName, environments: response.environments }
        : undefined,
    [response]
  );
  const environments = useLastEnvironments(serviceName, pickerResponse);
  const { timeRange } = useTimeRange();
  const { environment } = useEnvironment();
  const isDashboardAvailable = useFrustrationDashboardAvailable();
  const [refreshCount, setRefreshCount] = useState(0);
  const [comparedVersion, setComparedVersion] = useState<string>();
  const noSearchParams = useMemo(() => ({}), []);

  const refreshAll = () => {
    versions.refresh();
    setRefreshCount((count) => count + 1);
  };

  return (
    <>
      <ApplicationTabToolbar
        environments={environments}
        isLoading={versions.isLoading}
        onRefresh={refreshAll}
      />
      <EuiSpacer size="m" />
      <div data-test-subj="digitalExperienceVersionsDashboardSlot">
        {versions.error ? (
          <LoadErrorPrompt
            data-test-subj="digitalExperienceVersionsError"
            retryDataTestSubj="digitalExperienceVersionsRetry"
            retryEbtElement={APPLICATION_OVERVIEW_EBT_ELEMENTS.VERSIONS_RETRY}
            title={FETCH_ERROR_TITLE}
            error={versions.error}
            onRetry={versions.refresh}
          />
        ) : (
          <VersionsPanel
            versions={versions.response?.versions ?? []}
            totalVersions={versions.response?.totalVersions ?? 0}
            isLoading={versions.isLoading}
            onSelectVersion={setComparedVersion}
          />
        )}
        {comparedVersion !== undefined && (
          <VersionComparisonFlyout
            serviceName={serviceName}
            version={comparedVersion}
            searchParams={noSearchParams}
            onClose={() => setComparedVersion(undefined)}
          />
        )}
        <EuiSpacer size="m" />
        {!isDashboardAvailable ? (
          dashboardUnavailablePrompt
        ) : (
          <Suspense fallback={dashboardLoading}>
            <VersionsDashboard
              serviceName={serviceName}
              environment={environment}
              timeRange={timeRange}
              refreshCount={refreshCount}
              onApiChange={onDashboardApiChange}
            />
          </Suspense>
        )}
      </div>
    </>
  );
}

/** The versions dashboard of an EDOT Browser application, opened from its Overview. */
export function VersionsPage({
  serviceName,
  source,
}: {
  serviceName: string;
  source: ApplicationSource;
}) {
  const { overviewHref } = useApplicationLinks(serviceName, source);
  const [dashboardApi, setDashboardApi] = useState<DashboardApi | undefined>();
  const menu = useSaveAsDashboardMenu(dashboardApi, 'digitalExperienceVersionsSaveAsDashboard');

  useRouteBreadcrumb([{ text: serviceName, href: overviewHref }, { text: VERSIONS_LABEL }]);

  return (
    <>
      <AppHeader
        title={VERSIONS_LABEL}
        description={VERSIONS_DESCRIPTION}
        back={{ href: overviewHref, label: serviceName }}
        menu={menu}
      />
      {source === APPLICATION_SOURCE.otel ? (
        <EuiPageSection paddingSize="m" restrictWidth={false}>
          <VersionsBody serviceName={serviceName} onDashboardApiChange={setDashboardApi} />
        </EuiPageSection>
      ) : (
        classicUnavailablePrompt
      )}
    </>
  );
}
