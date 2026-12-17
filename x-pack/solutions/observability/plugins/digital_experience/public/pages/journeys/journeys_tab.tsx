/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import { omit } from 'lodash';
import {
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiLoadingChart,
  EuiPanel,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  encodeJourneyStep,
  JOURNEY_MAX_SESSION_EVENTS,
  JOURNEY_MAX_SESSIONS,
  type ApplicationJourneyResponse,
  type ApplicationJourneyStepsResponse,
} from '../../../common/journeys';
import { PAGE_FILTER_NAMES } from '../../../common/overview_filters';
import { encodeOverviewFilters } from '../../../common/overview_filters_param';
import { ApplicationTabToolbar } from '../../components/application_tab_toolbar';
import { JourneyChart } from '../../components/journey_chart/journey_chart';
import { LoadErrorPrompt } from '../../components/load_error_prompt';
import { JOURNEYS_EBT_ELEMENTS } from '../../ebt_constants';
import { useApplicationData, type ApplicationRequest } from '../../hooks/use_application_data';
import { useFormatters } from '../../hooks/use_formatters';
import { useLastEnvironments } from '../../hooks/use_last_environments';
import { useOverviewFilters } from '../../hooks/use_overview_filters';
import { useOverviewKuery } from '../../hooks/use_overview_search';
import { JourneyConfigBar } from './journey_config_bar';
import { toJourneyChart } from './to_journey_chart';
import { useJourneySettings, type JourneySettings } from './use_journey_settings';

const CHART_HEIGHT = 560;

const FETCH_ERROR_TITLE = i18n.translate('xpack.digitalExperience.journeys.fetchErrorTitle', {
  defaultMessage: 'Could not load the journeys',
});

const LOADING_LABEL = i18n.translate('xpack.digitalExperience.journeys.loading', {
  defaultMessage: 'Loading the journeys',
});

const PAGE_FILTERS_NOTE = i18n.translate('xpack.digitalExperience.journeys.pageFiltersNote', {
  defaultMessage:
    'The page filters of the Overview do not apply here: a journey follows every page of a session.',
});

const chartLabel = ({ direction, anchor }: JourneySettings): string => {
  if (!anchor) {
    return direction === 'startsWith'
      ? i18n.translate('xpack.digitalExperience.journeys.chartLabel.fromEntry', {
          defaultMessage: 'Where sessions went from their entry page',
        })
      : i18n.translate('xpack.digitalExperience.journeys.chartLabel.toExit', {
          defaultMessage: 'Where sessions came from to their exit page',
        });
  }
  return direction === 'startsWith'
    ? i18n.translate('xpack.digitalExperience.journeys.chartLabel.fromStep', {
        defaultMessage: 'Where sessions went after {step}',
        values: { step: anchor.key },
      })
    : i18n.translate('xpack.digitalExperience.journeys.chartLabel.toStep', {
        defaultMessage: 'Where sessions came from before {step}',
        values: { step: anchor.key },
      });
};

function EmptyJourney({ settings }: { settings: JourneySettings }) {
  const { anchor } = settings;
  return (
    <EuiEmptyPrompt
      data-test-subj="digitalExperienceJourneysEmpty"
      iconType="branch"
      title={
        <h2>
          {anchor
            ? i18n.translate('xpack.digitalExperience.journeys.empty.stepTitle', {
                defaultMessage: 'No sessions reached {step}',
                values: { step: anchor.key },
              })
            : i18n.translate('xpack.digitalExperience.journeys.empty.title', {
                defaultMessage: 'No page views in this time range',
              })}
        </h2>
      }
      body={
        <p>
          {anchor
            ? i18n.translate('xpack.digitalExperience.journeys.empty.stepBody', {
                defaultMessage: 'Pick another step, or widen the time range or the filters.',
              })
            : i18n.translate('xpack.digitalExperience.journeys.empty.body', {
                defaultMessage:
                  'Journeys are built from the page views that EDOT Browser records. Widen the time range or the filters.',
              })}
        </p>
      }
    />
  );
}

function JourneySummary({ journey }: { journey: ApplicationJourneyResponse }) {
  const { formatNumber } = useFormatters();
  const { sessions, matchingSessions, cappedSessions } = journey;
  const isSampled = matchingSessions > JOURNEY_MAX_SESSIONS;
  return (
    <EuiText size="xs" color="subdued" data-test-subj="digitalExperienceJourneysSummary">
      <p>
        {isSampled
          ? i18n.translate('xpack.digitalExperience.journeys.summary.sampled', {
              defaultMessage: 'Based on a sample of {sessions} of {total} sessions.',
              values: { sessions: formatNumber(sessions), total: formatNumber(matchingSessions) },
            })
          : i18n.translate('xpack.digitalExperience.journeys.summary.all', {
              defaultMessage:
                'Based on {count, plural, one {{sessions} session} other {{sessions} sessions}}.',
              values: { count: sessions, sessions: formatNumber(sessions) },
            })}
        {cappedSessions > 0 &&
          ` ${i18n.translate('xpack.digitalExperience.journeys.summary.capped', {
            defaultMessage:
              '{count, plural, one {{sessions} session has} other {{sessions} sessions have}} more than {max} page views past the step, so later steps can be missing.',
            values: {
              count: cappedSessions,
              sessions: formatNumber(cappedSessions),
              max: JOURNEY_MAX_SESSION_EVENTS,
            },
          })}`}
      </p>
    </EuiText>
  );
}

/**
 * Where an EDOT Browser application's sessions went after a step, or came from before it: the
 * paths of a sample of its sessions, drawn as a journey from the step.
 */
export function JourneysTab({ serviceName }: { serviceName: string }) {
  const { settings, setSettings } = useJourneySettings();
  const { filters } = useOverviewFilters();
  const { kuery } = useOverviewKuery();
  const hasPageFilters = PAGE_FILTER_NAMES.some((name) => (filters[name] ?? []).length > 0);
  // A page filter would keep the views of its page only, so the journeys leave them out.
  const filtersParam = encodeOverviewFilters(omit(filters, PAGE_FILTER_NAMES));

  const stepsRequest = useCallback<ApplicationRequest<ApplicationJourneyStepsResponse>>(
    (apiClient, { signal, params: { path, query } }) =>
      apiClient.fetch('GET /internal/digital_experience/applications/{serviceName}/journey/steps', {
        signal,
        params: {
          path,
          query: {
            ...query,
            ...(filtersParam && { filters: filtersParam }),
            ...(kuery && { kuery }),
          },
        },
      }),
    [filtersParam, kuery]
  );
  const { direction, anchor, steps, combineRepeated } = settings;
  const journeyRequest = useCallback<ApplicationRequest<ApplicationJourneyResponse>>(
    (apiClient, { signal, params: { path, query } }) =>
      apiClient.fetch('GET /internal/digital_experience/applications/{serviceName}/journey', {
        signal,
        params: {
          path,
          query: {
            ...query,
            ...(filtersParam && { filters: filtersParam }),
            ...(kuery && { kuery }),
            direction,
            ...(anchor && { anchor: encodeJourneyStep(anchor) }),
            steps: String(steps),
            combineRepeated: String(combineRepeated),
          },
        },
      }),
    [filtersParam, kuery, direction, anchor, steps, combineRepeated]
  );
  const stepOptions = useApplicationData(serviceName, stepsRequest);
  const journey = useApplicationData(serviceName, journeyRequest);
  const environments = useLastEnvironments(serviceName, stepOptions.response);
  const chart = useMemo(
    () =>
      journey.response
        ? toJourneyChart(journey.response, { direction, hasAnchor: anchor !== undefined })
        : undefined,
    [journey.response, direction, anchor]
  );

  const { refresh: refreshSteps } = stepOptions;
  const { refresh: refreshJourney } = journey;
  const onRefresh = useCallback(() => {
    refreshSteps();
    refreshJourney();
  }, [refreshSteps, refreshJourney]);

  const renderBody = () => {
    if (journey.error) {
      return (
        <LoadErrorPrompt
          data-test-subj="digitalExperienceJourneysError"
          retryDataTestSubj="digitalExperienceJourneysRetry"
          retryEbtElement={JOURNEYS_EBT_ELEMENTS.RETRY}
          title={FETCH_ERROR_TITLE}
          error={journey.error}
          onRetry={onRefresh}
        />
      );
    }
    if (!journey.response || !chart) {
      return (
        <EuiFlexGroup
          justifyContent="center"
          alignItems="center"
          css={{ blockSize: CHART_HEIGHT }}
          data-test-subj="digitalExperienceJourneysLoading"
        >
          <EuiLoadingChart size="xl" aria-label={LOADING_LABEL} />
        </EuiFlexGroup>
      );
    }
    if (journey.response.sessions === 0) {
      return <EmptyJourney settings={settings} />;
    }
    return (
      <>
        <JourneySummary journey={journey.response} />
        <EuiSpacer size="s" />
        <JourneyChart
          columns={chart.columns}
          links={chart.links}
          height={CHART_HEIGHT}
          aria-label={chartLabel(settings)}
          data-test-subj="digitalExperienceJourneysChart"
        />
      </>
    );
  };

  return (
    <>
      <EuiSpacer size="m" />
      <ApplicationTabToolbar
        environments={environments}
        isLoading={journey.isLoading}
        onRefresh={onRefresh}
      />
      <EuiSpacer size="m" />
      <EuiPanel hasBorder paddingSize="m">
        <JourneyConfigBar
          settings={settings}
          stepOptions={stepOptions.response?.steps}
          isLoadingSteps={stepOptions.isLoading}
          onChange={setSettings}
        />
        {hasPageFilters && (
          <>
            <EuiSpacer size="s" />
            <EuiText
              size="xs"
              color="subdued"
              data-test-subj="digitalExperienceJourneysPageFiltersNote"
            >
              {PAGE_FILTERS_NOTE}
            </EuiText>
          </>
        )}
        <EuiSpacer size="m" />
        {renderBody()}
      </EuiPanel>
    </>
  );
}
