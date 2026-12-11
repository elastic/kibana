/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiCallOut,
  EuiEmptyPrompt,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  FUNNEL_MAX_SESSIONS,
  defaultFunnelSteps,
  type FunnelStepDef,
} from '../../../common/funnel';
import { ApplicationTabToolbar } from '../../components/application_tab_toolbar';
import { LoadErrorPrompt } from '../../components/load_error_prompt';
import { FUNNEL_EBT_ELEMENTS } from '../../ebt_constants';
import { useApplicationLinks } from '../../hooks/use_application_links';
import { useFormatters } from '../../hooks/use_formatters';
import { useLastEnvironments } from '../../hooks/use_last_environments';
import { FunnelChart } from '../../components/flow_charts';
import { DroppedSessions } from './dropped_sessions';
import { FunnelStepsEditor, emptyStep } from './funnel_steps_editor';
import { FunnelTable } from './funnel_table';
import { useFunnel } from './use_funnel';

const FETCH_ERROR_TITLE = i18n.translate('xpack.digitalExperience.funnels.fetchErrorTitle', {
  defaultMessage: 'Could not load the funnel',
});

/** The step without a label that is blank. */
const withTrimmedLabel = ({ label, ...step }: FunnelStepDef): FunnelStepDef =>
  label?.trim() ? { ...step, label: label.trim() } : step;

const sameSteps = (a: FunnelStepDef[], b: FunnelStepDef[]): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/** The conversion funnel of one EDOT Browser application: where sessions go on, and where they stop. */
export function FunnelsTab({ serviceName }: { serviceName: string }) {
  const [applied, setApplied] = useState<FunnelStepDef[]>(() => defaultFunnelSteps(serviceName));
  const [draft, setDraft] = useState<FunnelStepDef[]>(() =>
    applied.length > 0 ? applied : [emptyStep(), emptyStep()]
  );
  const { response, isLoading, error, refresh } = useFunnel(serviceName, applied);
  const environments = useLastEnvironments(serviceName, response);
  const { sessionHref } = useApplicationLinks(serviceName, 'otel');
  const { formatNumber, formatPercent } = useFormatters();
  const pages = response?.pages ?? [];
  const hasFunnel = (response?.steps.length ?? 0) > 0;

  const reset = () => {
    const defaults = defaultFunnelSteps(serviceName);
    setDraft(defaults.length > 0 ? defaults : [emptyStep(), emptyStep()]);
    setApplied(defaults);
  };

  return (
    <>
      <EuiSpacer size="m" />
      <ApplicationTabToolbar environments={environments} isLoading={isLoading} onRefresh={refresh} />
      <EuiSpacer size="m" />
      <EuiPanel hasBorder paddingSize="m">
        <EuiTitle size="xs">
          <h3>
            {i18n.translate('xpack.digitalExperience.funnels.stepsHeading', {
              defaultMessage: 'Funnel steps',
            })}
          </h3>
        </EuiTitle>
        <EuiText size="xs" color="subdued">
          {i18n.translate('xpack.digitalExperience.funnels.stepsHelp', {
            defaultMessage:
              'A session completes a step when it does it after completing the one before. Pages are routes (url.template), elements are CSS selectors, and requests are a path with an optional method.',
          })}
        </EuiText>
        <EuiSpacer size="s" />
        <FunnelStepsEditor
          steps={draft}
          pages={pages}
          onChange={setDraft}
          onApply={() => setApplied(draft.map(withTrimmedLabel))}
          onReset={reset}
          hasChanges={!sameSteps(draft, applied)}
        />
      </EuiPanel>
      <EuiSpacer size="m" />
      {error ? (
        <LoadErrorPrompt
          data-test-subj="digitalExperienceFunnelError"
          retryDataTestSubj="digitalExperienceFunnelRetry"
          retryEbtElement={FUNNEL_EBT_ELEMENTS.RETRY}
          title={FETCH_ERROR_TITLE}
          error={error}
          onRetry={refresh}
        />
      ) : !hasFunnel ? (
        <EuiEmptyPrompt
          iconType="filter"
          data-test-subj="digitalExperienceFunnelEmpty"
          title={
            <h2>
              {i18n.translate('xpack.digitalExperience.funnels.emptyTitle', {
                defaultMessage: 'Define at least two steps',
              })}
            </h2>
          }
          body={
            <p>
              {i18n.translate('xpack.digitalExperience.funnels.emptyBody', {
                defaultMessage:
                  'Add the pages, clicks or requests that make up the path you want to measure, then update the funnel.',
              })}
            </p>
          }
        />
      ) : (
        response && (
          <EuiPanel hasBorder paddingSize="m">
            <EuiTitle size="xs">
              <h3>
                {i18n.translate('xpack.digitalExperience.funnels.heading', {
                  defaultMessage: 'Conversion',
                })}
              </h3>
            </EuiTitle>
            <EuiText size="xs" color="subdued" data-test-subj="digitalExperienceFunnelSummary">
              {i18n.translate('xpack.digitalExperience.funnels.summary', {
                defaultMessage:
                  '{started} of {sessions} sessions entered the funnel, and {completed} ({share}) completed it.',
                values: {
                  started: formatNumber(response.started),
                  sessions: formatNumber(response.sessions),
                  completed: formatNumber(response.completed),
                  share: formatPercent(response.started === 0 ? 0 : response.completed / response.started),
                },
              })}
            </EuiText>
            {response.truncated && (
              <>
                <EuiSpacer size="s" />
                <EuiCallOut announceOnMount
                  size="s"
                  color="warning"
                  iconType="warning"
                  data-test-subj="digitalExperienceFunnelTruncated"
                  title={i18n.translate('xpack.digitalExperience.funnels.truncatedTitle', {
                    defaultMessage:
                      'Only {max} sessions of this time range are in the funnel. Narrow the time range or the environment.',
                    values: { max: formatNumber(FUNNEL_MAX_SESSIONS) },
                  })}
                />
              </>
            )}
            <EuiSpacer size="m" />
            <FunnelChart
              stages={response.steps.map(({ label, sessions }, index) => ({
                id: String(index),
                label,
                value: sessions,
              }))}
              formatValue={formatNumber}
              formatPercent={formatPercent}
              renderStageActions={({ index }) => {
                const step = response.steps[index];
                return step && step.droppedSessionIds.length > 0 ? (
                  <DroppedSessions
                    step={step}
                    sessionHref={(sessionId) => sessionHref(sessionId, {}, 'replay')}
                  />
                ) : null;
              }}
              data-test-subj="digitalExperienceFunnelBars"
            />
            <EuiSpacer size="m" />
            <FunnelTable steps={response.steps} isLoading={isLoading} />
          </EuiPanel>
        )
      )}
    </>
  );
}
