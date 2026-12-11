/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiCallOut, EuiEmptyPrompt, EuiPanel, EuiSelect, EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import {
  JOURNEY_DEFAULT_DEPTH,
  JOURNEY_MAX_DEPTH,
  JOURNEY_MAX_SESSIONS,
} from '../../../common/journey';
import { ApplicationTabToolbar } from '../../components/application_tab_toolbar';
import { LoadErrorPrompt } from '../../components/load_error_prompt';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, JOURNEY_EBT_ELEMENTS } from '../../ebt_constants';
import { useFormatters } from '../../hooks/use_formatters';
import { useLastEnvironments } from '../../hooks/use_last_environments';
import { FlowChart } from '../../components/flow_charts';
import { toFlowChart } from './journey_flow';
import { JourneyTransitionsTable } from './journey_transitions_table';
import { useJourney } from './use_journey';

const FETCH_ERROR_TITLE = i18n.translate('xpack.digitalExperience.journeys.fetchErrorTitle', {
  defaultMessage: 'Could not load the page journeys',
});

const DEPTHS = Array.from({ length: JOURNEY_MAX_DEPTH - 1 }, (_, index) => index + 2);

/** The paths the users of one EDOT Browser application take from a page: where they go next, and where they leave. */
export function JourneysTab({ serviceName }: { serviceName: string }) {
  const [startPage, setStartPage] = useState<string>();
  const [depth, setDepth] = useState(JOURNEY_DEFAULT_DEPTH);
  const { response, isLoading, error, refresh } = useJourney(serviceName, { startPage, depth });
  const environments = useLastEnvironments(serviceName, response);
  const { formatNumber, formatPercent } = useFormatters();
  const journey = response?.journey ?? null;

  return (
    <>
      <EuiSpacer size="m" />
      <ApplicationTabToolbar
        environments={environments}
        isLoading={isLoading}
        onRefresh={refresh}
        filters={
          <>
            <EuiSelect
              compressed
              prepend={i18n.translate('xpack.digitalExperience.journeys.startPagePrepend', {
                defaultMessage: 'Start page',
              })}
              aria-label={i18n.translate('xpack.digitalExperience.journeys.startPageLabel', {
                defaultMessage: 'Start page',
              })}
              data-test-subj="digitalExperienceJourneyStartPagePicker"
              value={response?.startPage ?? ''}
              options={(response?.pages ?? []).map(({ path, views }) => ({
                value: path,
                text: `${path} (${formatNumber(views)})`,
              }))}
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                element: JOURNEY_EBT_ELEMENTS.START_PAGE_PICKER,
              })}
              onChange={(event) => setStartPage(event.target.value)}
            />
            <EuiSelect
              compressed
              prepend={i18n.translate('xpack.digitalExperience.journeys.depthPrepend', {
                defaultMessage: 'Steps',
              })}
              aria-label={i18n.translate('xpack.digitalExperience.journeys.depthLabel', {
                defaultMessage: 'Steps to follow',
              })}
              data-test-subj="digitalExperienceJourneyDepthPicker"
              value={depth}
              options={DEPTHS.map((value) => ({ value, text: String(value) }))}
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                element: JOURNEY_EBT_ELEMENTS.DEPTH_PICKER,
              })}
              onChange={(event) => setDepth(Number(event.target.value))}
            />
          </>
        }
      />
      <EuiSpacer size="m" />
      {error ? (
        <LoadErrorPrompt
          data-test-subj="digitalExperienceJourneyError"
          retryDataTestSubj="digitalExperienceJourneyRetry"
          retryEbtElement={JOURNEY_EBT_ELEMENTS.RETRY}
          title={FETCH_ERROR_TITLE}
          error={error}
          onRetry={refresh}
        />
      ) : response && !journey ? (
        <EuiEmptyPrompt
          iconType="merge"
          data-test-subj="digitalExperienceJourneyEmpty"
          title={
            <h2>
              {i18n.translate('xpack.digitalExperience.journeys.emptyTitle', {
                defaultMessage: 'No page views in this time range',
              })}
            </h2>
          }
          body={
            <p>
              {i18n.translate('xpack.digitalExperience.journeys.emptyBody', {
                defaultMessage:
                  'Page views are collected by EDOT Browser. Widen the time range or pick another environment.',
              })}
            </p>
          }
        />
      ) : (
        <EuiPanel hasBorder paddingSize="m">
          <EuiTitle size="xs">
            <h3>
              {i18n.translate('xpack.digitalExperience.journeys.heading', {
                defaultMessage: 'Journeys from {page}',
                values: { page: response?.startPage ?? '…' },
              })}
            </h3>
          </EuiTitle>
          {journey && (
            <EuiText size="xs" color="subdued" data-test-subj="digitalExperienceJourneySummary">
              {i18n.translate('xpack.digitalExperience.journeys.summary', {
                defaultMessage:
                  '{sessions} of {all} sessions viewed this page ({share}). Each column is a step after it; the red ones are users leaving.',
                values: {
                  sessions: formatNumber(journey.sessions),
                  all: formatNumber(response?.sessions ?? 0),
                  share: formatPercent(
                    response && response.sessions > 0 ? journey.sessions / response.sessions : 0
                  ),
                },
              })}
            </EuiText>
          )}
          {response?.truncated && (
            <>
              <EuiSpacer size="s" />
              <EuiCallOut announceOnMount
                size="s"
                color="warning"
                iconType="warning"
                data-test-subj="digitalExperienceJourneyTruncated"
                title={i18n.translate('xpack.digitalExperience.journeys.truncatedTitle', {
                  defaultMessage:
                    'Only {max} sessions of this time range are shown. Narrow the time range or the environment.',
                  values: { max: formatNumber(JOURNEY_MAX_SESSIONS) },
                })}
              />
            </>
          )}
          <EuiSpacer size="m" />
          {journey && (
            <FlowChart
              {...toFlowChart(journey)}
              columnLabels={Array.from({ length: journey.depth + 1 }, (_, step) =>
                step === 0
                  ? i18n.translate('xpack.digitalExperience.journeys.startColumn', {
                      defaultMessage: 'Start',
                    })
                  : i18n.translate('xpack.digitalExperience.journeys.stepColumn', {
                      defaultMessage: 'Step {step}',
                      values: { step },
                    })
              )}
              formatValue={formatNumber}
              formatPercent={formatPercent}
              showMiniMap
              aria-label={i18n.translate('xpack.digitalExperience.journeys.sankeyLabel', {
                defaultMessage: 'Pages users view after {page}',
                values: { page: journey.startPage },
              })}
              data-test-subj="digitalExperienceJourneySankey"
            />
          )}
          <EuiSpacer size="m" />
          {journey && <JourneyTransitionsTable journey={journey} />}
        </EuiPanel>
      )}
    </>
  );
}
