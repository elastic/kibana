/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { FC } from 'react';
import React, { useEffect, useMemo, useState } from 'react';
import { of } from 'rxjs';
import useObservable from 'react-use/lib/useObservable';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import {
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import type { Filter } from '@kbn/es-query';
import { ML_APP_LOCATOR } from '@kbn/ml-common-types/locator_app_locator';
import { ML_PAGES } from '@kbn/ml-common-types/locator_ml_pages';
import { extractErrorProperties } from '@kbn/ml-error-utils';
import { useMlApi, useMlKibana } from '../../../../application/contexts/kibana';
import { MlManagementLocatorInternal } from '../../../../locator/ml_management_locator';
import { getFiltersForDSLQuery } from '../../../../../common/util/job_utils';
import { applyJobQuery, canApplyJobQuery } from './apply_job_query';
import { getJobRerun$ } from '../../../../application/components/job_suggestion/job_rerun';
import {
  useSelectedJobId,
  useShowAnomalies,
} from '../../../../application/components/job_suggestion/use_selected_job_id';

const deselectLabel = i18n.translate('xpack.ml.discoverADManagementFlyout.deselectJobAriaLabel', {
  defaultMessage: 'Deselect job',
});

const showAnomaliesLabel = i18n.translate(
  'xpack.ml.discoverADManagementFlyout.showAnomaliesLabel',
  {
    defaultMessage: 'Show anomalies',
  }
);

interface Props {
  indexPattern: string;
  /** Discover's data view, which the filter of the job's query is for */
  dataViewId?: string;
  /** Opens the panel which changes the job's query, which isn't offered without it. */
  onUpdateQuery?: () => void;
}

/** The job whose results are shown on the chart, which is nothing when there is no job selected. */
export const SelectedJob: FC<Props> = ({ indexPattern, dataViewId, onUpdateQuery }) => {
  const mlApi = useMlApi();
  const {
    services: {
      share,
      data: {
        query: {
          filterManager,
          queryString,
          timefilter: { timefilter },
        },
      },
    },
  } = useMlKibana();
  const [selectedJobId, selectJob] = useSelectedJobId(indexPattern);
  const [showAnomalies, setShowAnomalies] = useShowAnomalies(indexPattern);
  const [description, setDescription] = useState<{ jobId: string; text: string }>();
  // The query of the job's datafeed, as filters for Discover, which are none when it does not filter the data
  const [queryFilters, setQueryFilters] = useState<{ jobId: string; filters: Filter[] }>();
  const [explorerUrl, setExplorerUrl] = useState<{ jobId: string; url: string }>();
  const [manageUrl, setManageUrl] = useState<{ jobId: string; url: string }>();
  // The job is loaded again when its re-run starts or ends, as the query of its datafeed may have changed
  const rerun$ = useMemo(
    () => (selectedJobId ? getJobRerun$(selectedJobId) : of(undefined)),
    [selectedJobId]
  );
  const rerunStatus = useObservable(rerun$)?.status;

  useEffect(() => {
    if (!selectedJobId) {
      return;
    }
    let isCurrent = true;
    mlApi.jobs
      .jobs([selectedJobId])
      .then((jobs) => {
        if (!isCurrent) return;
        const job = jobs.find(({ job_id: id }) => id === selectedJobId);
        if (!job) {
          // The job has been deleted since it was selected
          selectJob(undefined);
          return;
        }
        setDescription({ jobId: job.job_id, text: job.description ?? '' });
        const query = job.datafeed_config?.query;
        setQueryFilters({
          jobId: job.job_id,
          filters: query ? getFiltersForDSLQuery(query, dataViewId, job.job_id) : [],
        });
      })
      .catch((error) => {
        // A job which has been deleted is not found. Otherwise the id is shown without
        // a description, and stays selected.
        if (isCurrent && extractErrorProperties(error).statusCode === 404) {
          selectJob(undefined);
        }
      });
    return () => {
      isCurrent = false;
    };
  }, [mlApi, selectedJobId, selectJob, dataViewId, rerunStatus]);

  // The page is for the time range of the chart, which is not known to the page which is opened in another tab
  useEffect(() => {
    if (!selectedJobId) {
      return;
    }
    let isCurrent = true;
    share.url.locators
      .get(ML_APP_LOCATOR)
      ?.getUrl({
        page: ML_PAGES.ANOMALY_EXPLORER,
        pageState: { jobIds: [selectedJobId], timeRange: timefilter.getTime() },
      })
      .then((url) => {
        if (isCurrent) setExplorerUrl({ jobId: selectedJobId, url });
      })
      // The button is not shown without the url
      .catch(() => {});
    return () => {
      isCurrent = false;
    };
  }, [share, timefilter, selectedJobId]);

  // The jobs list, filtered to the selected job
  useEffect(() => {
    if (!selectedJobId) {
      return;
    }
    let isCurrent = true;
    new MlManagementLocatorInternal(share)
      .getUrl(
        { page: ML_PAGES.ANOMALY_DETECTION_JOBS_MANAGE, pageState: { jobId: selectedJobId } },
        'anomaly_detection'
      )
      .then(({ url }) => {
        if (isCurrent && url) setManageUrl({ jobId: selectedJobId, url });
      })
      // The button is not shown without the url
      .catch(() => {});
    return () => {
      isCurrent = false;
    };
  }, [share, selectedJobId]);

  if (!selectedJobId) {
    return null;
  }

  const text = description?.jobId === selectedJobId ? description.text : undefined;
  const url = explorerUrl?.jobId === selectedJobId ? explorerUrl.url : undefined;
  const jobsListUrl = manageUrl?.jobId === selectedJobId ? manageUrl.url : undefined;
  const jobQueryFilters = queryFilters?.jobId === selectedJobId ? queryFilters.filters : undefined;
  const filters = jobQueryFilters ?? [];
  const showApplyJobQuery = jobQueryFilters !== undefined && canApplyJobQuery(filters, dataViewId);

  return (
    <>
      <EuiSwitch
        label={showAnomaliesLabel}
        checked={showAnomalies}
        onChange={(e) => setShowAnomalies(e.target.checked)}
        data-test-subj="mlDiscoverADManagementShowAnomalies"
      />
      <EuiSpacer size="m" />
      <EuiPanel
        hasShadow={false}
        hasBorder
        paddingSize="m"
        color="primary"
        data-test-subj="mlDiscoverADManagementSelectedJob"
      >
        <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
          <EuiFlexItem>
            <EuiText size="xs" color="subdued">
              <FormattedMessage
                id="xpack.ml.discoverADManagementFlyout.selectedJobTitle"
                defaultMessage="Job shown on the chart"
              />
            </EuiText>
            <EuiText size="s">
              <strong>{selectedJobId}</strong>
            </EuiText>
            {text ? (
              <EuiText size="s" color="subdued">
                {text}
              </EuiText>
            ) : null}
            {url || jobsListUrl || showApplyJobQuery || onUpdateQuery ? (
              <>
                <EuiSpacer size="s" />
                <EuiFlexGroup gutterSize="s" wrap responsive={false}>
                  {jobsListUrl ? (
                    <EuiFlexItem grow={false}>
                      <EuiButtonEmpty
                        size="xs"
                        iconType="external"
                        iconSide="right"
                        href={jobsListUrl}
                        target="_blank"
                        data-test-subj="mlDiscoverADManagementSelectedJobManage"
                      >
                        <FormattedMessage
                          id="xpack.ml.discoverADManagementFlyout.manageJobButton"
                          defaultMessage="Manage job"
                        />
                      </EuiButtonEmpty>
                    </EuiFlexItem>
                  ) : null}
                  {url ? (
                    <EuiFlexItem grow={false}>
                      <EuiButtonEmpty
                        size="xs"
                        iconType="external"
                        iconSide="right"
                        href={url}
                        target="_blank"
                        data-test-subj="mlDiscoverADManagementSelectedJobExplorer"
                      >
                        <FormattedMessage
                          id="xpack.ml.discoverADManagementFlyout.viewInAnomalyExplorerButton"
                          defaultMessage="View in Anomaly Explorer"
                        />
                      </EuiButtonEmpty>
                    </EuiFlexItem>
                  ) : null}
                  {showApplyJobQuery ? (
                    <EuiFlexItem grow={false}>
                      <EuiButtonEmpty
                        size="xs"
                        iconType="filter"
                        onClick={() =>
                          applyJobQuery({ queryString, filterManager, filters, dataViewId })
                        }
                        data-test-subj="mlDiscoverADManagementSelectedJobApplyQuery"
                      >
                        <FormattedMessage
                          id="xpack.ml.discoverADManagementFlyout.applyJobQueryButton"
                          defaultMessage="Apply job query"
                        />
                      </EuiButtonEmpty>
                    </EuiFlexItem>
                  ) : null}
                  {onUpdateQuery ? (
                    <EuiFlexItem grow={false}>
                      <EuiButtonEmpty
                        size="xs"
                        iconType="pencil"
                        onClick={onUpdateQuery}
                        data-test-subj="mlDiscoverADManagementSelectedJobUpdateQuery"
                      >
                        <FormattedMessage
                          id="xpack.ml.discoverADManagementFlyout.updateJobQueryButton"
                          defaultMessage="Update job query"
                        />
                      </EuiButtonEmpty>
                    </EuiFlexItem>
                  ) : null}
                </EuiFlexGroup>
              </>
            ) : null}
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiToolTip content={deselectLabel} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="cross"
                color="text"
                aria-label={deselectLabel}
                onClick={() => selectJob(undefined)}
                data-test-subj="mlDiscoverADManagementSelectedJobDeselect"
              />
            </EuiToolTip>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiPanel>
      <EuiSpacer size="m" />
    </>
  );
};
