/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { FC } from 'react';
import React, { useEffect, useRef, useState } from 'react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import {
  EuiCheckableCard,
  EuiCheckbox,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiText,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { extractErrorMessage } from '@kbn/ml-error-utils';
import { KbnDangerCallout } from '@kbn/ui-callout';
import type { JobForIndices } from '../../../../../common/types/jobs_for_indices';
import { useMlApi, useMlKibana } from '../../../../application/contexts/kibana';
import {
  useAutoApplyJobQuery,
  useSelectedJobId,
  useShowAnomalies,
} from '../../../../application/components/job_suggestion/use_selected_job_id';
import { getFiltersForDSLQuery } from '../../../../../common/util/job_utils';
import { applyJobQuery, removeJobQueries } from './apply_job_query';

interface Props {
  indexPattern: string;
  /** Discover's data view, which there isn't for an ES|QL query */
  dataViewId?: string;
}

type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'loaded'; jobs: JobForIndices[] };

export const CurrentJobs: FC<Props> = ({ indexPattern, dataViewId }) => {
  const mlApi = useMlApi();
  const {
    services: {
      data: {
        query: { queryString, filterManager },
      },
    },
  } = useMlKibana();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [selectedJobId, selectJob] = useSelectedJobId(indexPattern);
  const [, setShowAnomalies] = useShowAnomalies(indexPattern);
  const [autoApplyJobQuery, setAutoApplyJobQuery] = useAutoApplyJobQuery();
  const [applyError, setApplyError] = useState<string>();
  const autoApplyCheckboxId = useGeneratedHtmlId({ prefix: 'mlAutoApplyJobQuery' });
  // Only the query of the job which was selected last is applied, when selections are made quickly
  const latestApply = useRef(0);

  // The filters of the jobs in the list, which are replaced when a job's query is applied
  const listedJobIds = state.status === 'loaded' ? state.jobs.map(({ jobId }) => jobId) : [];

  // Replaces the filters of the jobs in the list with the job's query
  const applyQueryOf = async (jobId: string) => {
    const apply = ++latestApply.current;
    setApplyError(undefined);
    try {
      const jobs = await mlApi.jobs.jobs([jobId]);
      if (apply !== latestApply.current) return;
      const query = jobs.find(({ job_id: id }) => id === jobId)?.datafeed_config?.query;
      const filters = query ? getFiltersForDSLQuery(query, dataViewId, jobId) : [];
      applyJobQuery({
        queryString,
        filterManager,
        filters,
        dataViewId,
        replacedJobIds: [...listedJobIds, jobId],
      });
    } catch (error) {
      if (apply === latestApply.current) setApplyError(extractErrorMessage(error));
    }
  };

  // The anomalies of a job which is selected are shown, even when they were hidden for the previous one
  const selectAndShowJob = (jobId: string) => {
    selectJob(jobId);
    setShowAnomalies(true);
    if (autoApplyJobQuery) {
      void applyQueryOf(jobId);
    }
  };

  const deselectJob = () => {
    selectJob(undefined);
    if (autoApplyJobQuery) {
      latestApply.current++;
      removeJobQueries(filterManager, listedJobIds);
    }
  };

  // Turning it on applies the query of the job which is already selected
  const changeAutoApply = (autoApply: boolean) => {
    setAutoApplyJobQuery(autoApply);
    if (autoApply && selectedJobId !== undefined) {
      void applyQueryOf(selectedJobId);
    }
  };

  useEffect(() => {
    let isCurrent = true;
    setState({ status: 'loading' });
    mlApi.jobs
      .jobsForIndices(indexPattern.split(','))
      .then(({ jobs }) => {
        if (isCurrent) setState({ status: 'loaded', jobs });
      })
      .catch((error) => {
        if (isCurrent) setState({ status: 'error', message: extractErrorMessage(error) });
      });
    return () => {
      isCurrent = false;
    };
  }, [mlApi, indexPattern]);

  return (
    <div data-test-subj="mlDiscoverADManagementCurrentJobs">
      <EuiText size="s" color="subdued">
        <FormattedMessage
          id="xpack.ml.discoverADManagementFlyout.currentJobsDescription"
          defaultMessage="Jobs which match {indexPattern}"
          values={{ indexPattern: <strong>{indexPattern}</strong> }}
        />
      </EuiText>
      <EuiSpacer size="m" />
      {state.status === 'loading' && <EuiLoadingSpinner size="l" />}
      {state.status === 'error' && (
        <KbnDangerCallout
          title={i18n.translate('xpack.ml.discoverADManagementFlyout.currentJobsError', {
            defaultMessage: 'The jobs could not be loaded',
          })}
          text={state.message}
        />
      )}
      {state.status === 'loaded' && state.jobs.length === 0 && (
        <EuiText size="s" data-test-subj="mlDiscoverADManagementCurrentJobsEmpty">
          <FormattedMessage
            id="xpack.ml.discoverADManagementFlyout.currentJobsEmpty"
            defaultMessage="There are no jobs for this data yet."
          />
        </EuiText>
      )}
      {state.status === 'loaded' && state.jobs.length > 0 && (
        <>
          <EuiText size="s" color="subdued">
            <FormattedMessage
              id="xpack.ml.discoverADManagementFlyout.currentJobsSelectionDescription"
              defaultMessage="The results of the selected job are shown on the chart."
            />
          </EuiText>
          <EuiSpacer size="m" />
          <EuiCheckbox
            id={autoApplyCheckboxId}
            label={i18n.translate('xpack.ml.discoverADManagementFlyout.autoApplyJobQueryLabel', {
              defaultMessage: "Apply the job's datafeed query to Discover when it is selected",
            })}
            checked={autoApplyJobQuery}
            onChange={(e) => changeAutoApply(e.target.checked)}
            data-test-subj="mlDiscoverADManagementCurrentJobsAutoApplyQuery"
          />
          {applyError ? (
            <>
              <EuiSpacer size="s" />
              <KbnDangerCallout
                announceOnMount
                size="s"
                title={i18n.translate(
                  'xpack.ml.discoverADManagementFlyout.autoApplyJobQueryError',
                  { defaultMessage: 'The query of the job could not be applied' }
                )}
                text={applyError}
                data-test-subj="mlDiscoverADManagementCurrentJobsApplyError"
              />
            </>
          ) : null}
          <EuiSpacer size="m" />
          <EuiCheckableCard
            id="mlDiscoverADManagementCurrentJobNone"
            name="mlDiscoverADManagementCurrentJob"
            label={i18n.translate('xpack.ml.discoverADManagementFlyout.noJobSelected', {
              defaultMessage: 'No job selected',
            })}
            checked={selectedJobId === undefined}
            onChange={deselectJob}
            data-test-subj="mlDiscoverADManagementCurrentJobRadioNone"
          />
          <EuiSpacer size="s" />
        </>
      )}
      {state.status === 'loaded' &&
        state.jobs.map(({ jobId: id, description }) => (
          <React.Fragment key={id}>
            <EuiCheckableCard
              id={`mlDiscoverADManagementCurrentJob-${id}`}
              name="mlDiscoverADManagementCurrentJob"
              label={
                <>
                  <EuiText size="s">
                    <strong>{id}</strong>
                  </EuiText>
                  {description ? (
                    <EuiText size="s" color="subdued">
                      {description}
                    </EuiText>
                  ) : null}
                </>
              }
              checked={selectedJobId === id}
              onChange={() => selectAndShowJob(id)}
              data-test-subj={`mlDiscoverADManagementCurrentJobRadio-${id}`}
            />
            <EuiSpacer size="s" />
          </React.Fragment>
        ))}
    </div>
  );
};
