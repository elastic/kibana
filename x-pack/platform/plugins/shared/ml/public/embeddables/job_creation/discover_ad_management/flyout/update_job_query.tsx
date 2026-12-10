/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { FC } from 'react';
import React, { useEffect, useMemo, useState } from 'react';
import useObservable from 'react-use/lib/useObservable';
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
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { buildEsQuery, isOfAggregateQueryType } from '@kbn/es-query';
import { getEsQueryConfig } from '@kbn/data-plugin/public';
import { extractErrorMessage } from '@kbn/ml-error-utils';
import { KbnDangerCallout, KbnInfoCallout, KbnSuccessCallout } from '@kbn/ui-callout';
import { useMlApi, useMlKibana } from '../../../../application/contexts/kibana';
import {
  MLJobEditor,
  ML_EDITOR_MODE,
} from '../../../../application/jobs/jobs_list/components/ml_job_editor';
import {
  getJobRerun$,
  isRerunInProgress,
  rerunJob,
  type RerunStep,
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

const stepLabels: Record<RerunStep, string> = {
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
        query: { queryString, filterManager },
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
  const confirmTitleId = useGeneratedHtmlId();

  const rerunStatus = rerun?.status;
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
  const hasChanges = saved !== undefined && text !== saved;

  // The query bar's query and the filters, without the time range, which the datafeed adds itself
  const applyDiscoverQuery = async () => {
    setDiscoverQueryError(undefined);
    const discoverQuery = queryString.getQuery();
    if (!dataViewId || isOfAggregateQueryType(discoverQuery)) return;
    try {
      const dataView = await dataViews.get(dataViewId);
      const esQuery = buildEsQuery(
        dataView,
        discoverQuery,
        filterManager.getFilters(),
        getEsQueryConfig(uiSettings)
      );
      setText(formatQuery(esQuery));
    } catch (error) {
      setDiscoverQueryError(extractErrorMessage(error));
    }
  };

  const startRerun = () => {
    setIsConfirming(false);
    if (!query) return;
    void rerunJob({ mlApi, jobId, indexPattern, query });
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
      isDisabled={!dataViewId || isRunning}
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
      {rerun ? (
        <>
          <EuiSpacer size="m" />
          {rerun.status === 'inProgress' ? (
            <KbnInfoCallout
              announceOnMount
              size="s"
              title={stepLabels[rerun.step]}
              data-test-subj="mlDiscoverADManagementUpdateQueryProgress"
            />
          ) : rerun.status === 'finished' ? (
            <KbnSuccessCallout
              announceOnMount
              size="s"
              title={i18n.translate('xpack.ml.discoverADManagementFlyout.updateJobQuery.finished', {
                defaultMessage: 'The job has analyzed the data up to when it was re-run.',
              })}
              data-test-subj="mlDiscoverADManagementUpdateQueryFinished"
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
          <FormattedMessage
            id="xpack.ml.discoverADManagementFlyout.updateJobQuery.confirmBody"
            defaultMessage="The job is stopped and all of its results are deleted. It then analyzes the data again with the new query, from the start of the data until now."
          />
        </EuiConfirmModal>
      ) : null}
    </div>
  );
};
