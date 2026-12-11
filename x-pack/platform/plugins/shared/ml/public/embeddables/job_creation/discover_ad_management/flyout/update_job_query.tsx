/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { FC } from 'react';
import React, { useEffect, useMemo, useState } from 'react';
import useObservable from 'react-use/lib/useObservable';
import { merge, startWith } from 'rxjs';
import { isEqual } from 'lodash';
import type { estypes } from '@elastic/elasticsearch';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import {
  EuiButton,
  EuiConfirmModal,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiLoadingSpinner,
  EuiRadioGroup,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { buildEsQuery, isOfAggregateQueryType } from '@kbn/es-query';
import { getEsQueryConfig } from '@kbn/data-plugin/public';
import { extractErrorMessage } from '@kbn/ml-error-utils';
import { KbnDangerCallout, KbnInfoCallout } from '@kbn/ui-callout';
import { useMlApi, useMlKibana } from '../../../../application/contexts/kibana';
import {
  MLJobEditor,
  ML_EDITOR_MODE,
} from '../../../../application/jobs/jobs_list/components/ml_job_editor';
import {
  clearJobRerun,
  getJobRerun$,
  isRerunInProgress,
  rerunJob,
  type RerunStep,
  type RerunTimeRange,
} from '../../../../application/components/job_suggestion/job_rerun';

// The query of a datafeed which doesn't set one
const DEFAULT_QUERY: estypes.QueryDslQueryContainer = { match_all: {} };

const formatQuery = (query: estypes.QueryDslQueryContainer) => JSON.stringify(query, null, 2);

/** The query in the editor, or undefined when it isn't a JSON object. */
const parseQuery = (text: string): estypes.QueryDslQueryContainer | undefined => {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as estypes.QueryDslQueryContainer)
      : undefined;
  } catch {
    return undefined;
  }
};

/** Whether the job analyzes the time range of the page or all of the data. */
type TimeRangeChoice = 'current' | 'all';

const stepLabels: Record<RerunStep, string> = {
  findingTimeRange: i18n.translate(
    'xpack.ml.discoverADManagementFlyout.updateJobQuery.findingTimeRangeStep',
    { defaultMessage: 'Finding the time range of the data' }
  ),
  stopping: i18n.translate('xpack.ml.discoverADManagementFlyout.updateJobQuery.stoppingStep', {
    defaultMessage: 'Stopping the job',
  }),
  updating: i18n.translate('xpack.ml.discoverADManagementFlyout.updateJobQuery.updatingStep', {
    defaultMessage: 'Updating the datafeed query',
  }),
  resetting: i18n.translate('xpack.ml.discoverADManagementFlyout.updateJobQuery.resettingStep', {
    defaultMessage: 'Resetting the job',
  }),
  starting: i18n.translate('xpack.ml.discoverADManagementFlyout.updateJobQuery.startingStep', {
    defaultMessage: 'Starting the datafeed',
  }),
  running: i18n.translate('xpack.ml.discoverADManagementFlyout.updateJobQuery.runningStep', {
    defaultMessage: 'Analyzing the data. The chart is updated as results are found.',
  }),
};

interface Props {
  jobId: string;
  /** The chart of the index pattern shows the job's results while it runs. */
  indexPattern: string;
  /** Discover's data view, which there isn't for an ES|QL query */
  dataViewId?: string;
}

/** Changes the query of the job's datafeed, such as to Discover's query and filters, and runs the job again. */
export const UpdateJobQuery: FC<Props> = ({ jobId, indexPattern, dataViewId }) => {
  const mlApi = useMlApi();
  const {
    services: {
      uiSettings,
      data: {
        dataViews,
        query: {
          queryString,
          filterManager,
          timefilter: { timefilter },
        },
      },
    },
  } = useMlKibana();
  const rerun$ = useMemo(() => getJobRerun$(jobId), [jobId]);
  const rerun = useObservable(rerun$, rerun$.getValue());
  const isRunning = isRerunInProgress(rerun);

  // The datafeed's query, which is loaded again when a re-run ends, as it may have been updated
  const [savedQuery, setSavedQuery] = useState<{ jobId: string; text: string }>();
  const [loadError, setLoadError] = useState<string>();
  const [text, setText] = useState('');
  const [discoverQueryError, setDiscoverQueryError] = useState<string>();
  const [isConfirming, setIsConfirming] = useState(false);
  const [timeRangeChoice, setTimeRangeChoice] = useState<TimeRangeChoice>('current');
  // The choice the job was last re-run with here, or the default, which choosing another is a change from
  const [rerunTimeRangeChoice, setRerunTimeRangeChoice] = useState<TimeRangeChoice>('current');
  const confirmTitleId = useGeneratedHtmlId();
  const timeRangeRadioName = useGeneratedHtmlId({ prefix: 'mlUpdateJobQueryTimeRange' });

  const rerunStatus = rerun?.status;
  // How the re-run ended is shown until the panel is closed, such as with the flyout
  useEffect(() => () => clearJobRerun(jobId), [jobId]);
  useEffect(() => {
    if (rerunStatus === 'inProgress') {
      return;
    }
    let isCurrent = true;
    mlApi.jobs
      .jobs([jobId])
      .then((jobs) => {
        if (!isCurrent) return;
        const job = jobs.find(({ job_id: id }) => id === jobId);
        const loaded = formatQuery(job?.datafeed_config?.query ?? DEFAULT_QUERY);
        setLoadError(undefined);
        setSavedQuery({ jobId, text: loaded });
        // The query which failed to be applied stays in the editor, to be corrected
        setText((current) => (rerunStatus === 'failed' && current !== '' ? current : loaded));
      })
      .catch((error) => {
        if (isCurrent) setLoadError(extractErrorMessage(error));
      });
    return () => {
      isCurrent = false;
    };
  }, [mlApi, jobId, rerunStatus]);

  const saved = savedQuery?.jobId === jobId ? savedQuery.text : undefined;
  const query = parseQuery(text);
  const hasChanges =
    saved !== undefined && (text !== saved || timeRangeChoice !== rerunTimeRangeChoice);

  // The query bar's query and the filters, without the time range, which the datafeed adds itself
  // Discover's query, built again each time its query bar or filters change. The latest one to be
  // built is kept, with the error when it can't be converted, which is shown when it is applied.
  const [discoverQuery, setDiscoverQuery] = useState<
    { query: estypes.QueryDslQueryContainer } | { error: string }
  >();
  useEffect(() => {
    setDiscoverQuery(undefined);
    if (!dataViewId) return;
    let latestBuild = 0;
    const build = async () => {
      const current = ++latestBuild;
      const barQuery = queryString.getQuery();
      if (isOfAggregateQueryType(barQuery)) {
        setDiscoverQuery(undefined);
        return;
      }
      try {
        const dataView = await dataViews.get(dataViewId);
        const esQuery = buildEsQuery(
          dataView,
          barQuery,
          filterManager.getFilters(),
          getEsQueryConfig(uiSettings)
        );
        if (current === latestBuild) setDiscoverQuery({ query: esQuery });
      } catch (error) {
        if (current === latestBuild) setDiscoverQuery({ error: extractErrorMessage(error) });
      }
    };
    const subscription = merge(queryString.getUpdates$(), filterManager.getUpdates$())
      .pipe(startWith(undefined))
      .subscribe(() => {
        void build();
      });
    return () => {
      // A build which is still running is no longer the latest
      latestBuild++;
      subscription.unsubscribe();
    };
  }, [dataViewId, dataViews, queryString, filterManager, uiSettings]);

  // The query is the same as Discover's when they match, however they are formatted
  const isDiscoverQueryApplied =
    discoverQuery !== undefined && 'query' in discoverQuery && isEqual(query, discoverQuery.query);

  const applyDiscoverQuery = () => {
    if (discoverQuery === undefined) return;
    if ('error' in discoverQuery) {
      setDiscoverQueryError(discoverQuery.error);
      return;
    }
    setDiscoverQueryError(undefined);
    setText(formatQuery(discoverQuery.query));
  };

  // The page's time range when the re-run starts, up to now, as the datafeed can't analyze the future
  const getCurrentTimeRange = (): RerunTimeRange | undefined => {
    const { min, max } = timefilter.getBounds();
    if (!min || !max) return undefined;
    return { start: min.valueOf(), end: Math.min(max.valueOf(), Date.now()) };
  };

  const startRerun = () => {
    setIsConfirming(false);
    if (!query) return;
    // Without a time range, all of the data is analyzed
    const timeRange = timeRangeChoice === 'current' ? getCurrentTimeRange() : undefined;
    const choice = timeRangeChoice;
    void rerunJob({ mlApi, jobId, indexPattern, query, timeRange }).then(() => {
      if (getJobRerun$(jobId).getValue()?.status === 'finished') {
        setRerunTimeRangeChoice(choice);
      }
    });
  };

  if (loadError) {
    return (
      <KbnDangerCallout
        announceOnMount
        size="s"
        title={i18n.translate('xpack.ml.discoverADManagementFlyout.updateJobQuery.loadError', {
          defaultMessage: 'The query of the job could not be loaded',
        })}
        data-test-subj="mlDiscoverADManagementUpdateQueryLoadError"
        text={loadError}
      />
    );
  }

  if (saved === undefined) {
    return <EuiLoadingSpinner size="l" />;
  }

  const discoverButton = (
    <EuiButton
      size="s"
      iconType="discoverApp"
      onClick={applyDiscoverQuery}
      isDisabled={!dataViewId || discoverQuery === undefined || isDiscoverQueryApplied || isRunning}
      data-test-subj="mlDiscoverADManagementUpdateQueryApplyDiscover"
    >
      <FormattedMessage
        id="xpack.ml.discoverADManagementFlyout.updateJobQuery.applyDiscoverQueryButton"
        defaultMessage="Apply current discover query"
      />
    </EuiButton>
  );

  return (
    <div data-test-subj="mlDiscoverADManagementUpdateQuery">
      <EuiTitle size="xs">
        <h3>
          <FormattedMessage
            id="xpack.ml.discoverADManagementFlyout.updateJobQuery.title"
            defaultMessage="Update job query"
          />
        </h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      <EuiText size="s" color="subdued">
        <FormattedMessage
          id="xpack.ml.discoverADManagementFlyout.updateJobQuery.description"
          defaultMessage="The query of the datafeed of {jobId}, which selects the documents the job analyzes."
          values={{ jobId: <strong>{jobId}</strong> }}
        />
      </EuiText>
      <EuiSpacer size="m" />
      <EuiFormRow
        fullWidth
        label={i18n.translate('xpack.ml.discoverADManagementFlyout.updateJobQuery.editorLabel', {
          defaultMessage: 'Datafeed query',
        })}
        isInvalid={query === undefined}
        error={i18n.translate('xpack.ml.discoverADManagementFlyout.updateJobQuery.invalidQuery', {
          defaultMessage: 'The query must be a JSON object.',
        })}
      >
        <MLJobEditor
          value={text}
          height="300px"
          mode={ML_EDITOR_MODE.JSON}
          readOnly={isRunning}
          onChange={setText}
          data-test-subj="mlDiscoverADManagementUpdateQueryEditor"
        />
      </EuiFormRow>
      <EuiSpacer size="m" />
      <EuiFormRow
        fullWidth
        label={i18n.translate('xpack.ml.discoverADManagementFlyout.updateJobQuery.timeRangeLabel', {
          defaultMessage: 'Data to analyze',
        })}
      >
        <EuiRadioGroup
          name={timeRangeRadioName}
          idSelected={`${timeRangeRadioName}_${timeRangeChoice}`}
          onChange={(id) =>
            setTimeRangeChoice(id === `${timeRangeRadioName}_all` ? 'all' : 'current')
          }
          disabled={isRunning}
          options={[
            {
              id: `${timeRangeRadioName}_current`,
              label: i18n.translate(
                'xpack.ml.discoverADManagementFlyout.updateJobQuery.currentTimeRangeOption',
                { defaultMessage: 'Current time range' }
              ),
              'data-test-subj': 'mlDiscoverADManagementUpdateQueryCurrentTimeRange',
            },
            {
              id: `${timeRangeRadioName}_all`,
              label: i18n.translate(
                'xpack.ml.discoverADManagementFlyout.updateJobQuery.allDataOption',
                { defaultMessage: 'All data' }
              ),
              'data-test-subj': 'mlDiscoverADManagementUpdateQueryAllData',
            },
          ]}
        />
      </EuiFormRow>
      <EuiSpacer size="m" />
      <EuiFlexGroup gutterSize="s" wrap responsive={false}>
        <EuiFlexItem grow={false}>
          {dataViewId ? (
            discoverButton
          ) : (
            <EuiToolTip
              content={i18n.translate(
                'xpack.ml.discoverADManagementFlyout.updateJobQuery.esqlTooltip',
                { defaultMessage: 'An ES|QL query cannot be used as the query of a datafeed.' }
              )}
            >
              {discoverButton}
            </EuiToolTip>
          )}
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButton
            size="s"
            fill
            iconType="refresh"
            onClick={() => setIsConfirming(true)}
            isDisabled={!hasChanges || query === undefined || isRunning}
            isLoading={isRunning}
            data-test-subj="mlDiscoverADManagementUpdateQueryRerun"
          >
            <FormattedMessage
              id="xpack.ml.discoverADManagementFlyout.updateJobQuery.applyAndRerunButton"
              defaultMessage="Apply and re-run job"
            />
          </EuiButton>
        </EuiFlexItem>
      </EuiFlexGroup>
      {discoverQueryError ? (
        <>
          <EuiSpacer size="m" />
          <KbnDangerCallout
            announceOnMount
            size="s"
            title={i18n.translate(
              'xpack.ml.discoverADManagementFlyout.updateJobQuery.discoverQueryError',
              { defaultMessage: "Discover's query could not be converted" }
            )}
            data-test-subj="mlDiscoverADManagementUpdateQueryDiscoverError"
            text={discoverQueryError}
          />
        </>
      ) : null}
      {/* A re-run which has finished shows nothing, as the chart shows its results */}
      {rerun && rerun.status !== 'finished' ? (
        <>
          <EuiSpacer size="m" />
          {rerun.status === 'inProgress' ? (
            <KbnInfoCallout
              announceOnMount
              size="s"
              title={stepLabels[rerun.step]}
              text={
                rerun.progress !== undefined
                  ? i18n.translate('xpack.ml.discoverADManagementFlyout.updateJobQuery.progress', {
                      defaultMessage: '{progress}% of the data analyzed',
                      values: { progress: rerun.progress },
                    })
                  : undefined
              }
              data-test-subj="mlDiscoverADManagementUpdateQueryProgress"
            />
          ) : (
            <KbnDangerCallout
              announceOnMount
              size="s"
              title={i18n.translate('xpack.ml.discoverADManagementFlyout.updateJobQuery.failed', {
                defaultMessage: 'Re-running the job failed at: {step}',
                values: { step: stepLabels[rerun.step] },
              })}
              data-test-subj="mlDiscoverADManagementUpdateQueryFailed"
              text={rerun.error}
            />
          )}
        </>
      ) : null}
      {isConfirming ? (
        <EuiConfirmModal
          aria-labelledby={confirmTitleId}
          titleProps={{ id: confirmTitleId }}
          title={i18n.translate('xpack.ml.discoverADManagementFlyout.updateJobQuery.confirmTitle', {
            defaultMessage: 'Re-run {jobId}?',
            values: { jobId },
          })}
          onCancel={() => setIsConfirming(false)}
          onConfirm={startRerun}
          cancelButtonText={i18n.translate(
            'xpack.ml.discoverADManagementFlyout.updateJobQuery.confirmCancel',
            { defaultMessage: 'Cancel' }
          )}
          confirmButtonText={i18n.translate(
            'xpack.ml.discoverADManagementFlyout.updateJobQuery.confirmButton',
            { defaultMessage: 'Re-run job' }
          )}
          buttonColor="danger"
          data-test-subj="mlDiscoverADManagementUpdateQueryConfirm"
        >
          {timeRangeChoice === 'current' ? (
            <FormattedMessage
              id="xpack.ml.discoverADManagementFlyout.updateJobQuery.confirmBodyCurrentTimeRange"
              defaultMessage="The job is stopped and all of its results are deleted. It then analyzes the data in the current time range with the new query."
            />
          ) : (
            <FormattedMessage
              id="xpack.ml.discoverADManagementFlyout.updateJobQuery.confirmBodyAllData"
              defaultMessage="The job is stopped and all of its results are deleted. It then analyzes all of the data the new query finds."
            />
          )}
        </EuiConfirmModal>
      ) : null}
    </div>
  );
};
