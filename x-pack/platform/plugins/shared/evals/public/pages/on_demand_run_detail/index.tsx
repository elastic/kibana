/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiBasicTable,
  EuiButton,
  EuiButtonEmpty,
  EuiConfirmModal,
  EuiDescriptionList,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiStat,
  EuiLink,
  EuiLoadingSpinner,
  EuiPageSection,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { useLocation, useParams } from 'react-router-dom';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { ChromeAppHeaderRegistration } from '@kbn/app-header';
import {
  TERMINAL_CI_RUN_STATES,
  type CiRunDetail,
  type CiRunJob,
} from '../../../common/ci_runs/ci_runs';
import { useCancelCiRun, useCiRun, useCiTokenStatus } from '../../hooks/use_ci_runs_api';
import { useEvaluationExperiments } from '../../hooks/use_evals_api';
import { ON_DEMAND_RUNS_PATH, useAppLink } from '../../hooks/use_app_link';
import { useEvalsPermissions } from '../../hooks/use_evals_permissions';
import { useRunFinishedToasts } from '../../hooks/use_run_finished_toasts';
import { RunInCiFlyout } from '../../components/run_in_ci_flyout/run_in_ci_flyout';
import { BuildkiteAccountFlyout } from '../../components/run_in_ci_flyout/buildkite_account_flyout';
import { formStateFromRun } from '../../components/run_in_ci_flyout/form_state';
import {
  formatDuration,
  hasFailures,
  toStateBadgeColor,
  toStateColor,
  toStateLabel,
} from '../on_demand_runs/format';
import { onDemandRunsStrings } from '../on_demand_runs/translations';
import { SuiteSection } from './suite_section';
import { ViewExperimentsButton } from './view_experiments_button';
import {
  AiExplainButton,
  AiExplanationOutput,
  useCiRunExplanation,
} from './ai_explanation/ai_explanation';
import { runDetailStrings } from './translations';
import { RunCode } from '../on_demand_runs/run_code';
import {
  PIPELINE_LABELS,
  RunPipelineContext,
  readPipeline,
  toPipelineSearch,
} from '../on_demand_runs/pipelines';

const OTHER_STEPS_MAX_HEIGHT = 360;

const MAX_EXPERIMENTS = 100;

const toSettingsList = ({ settings }: CiRunDetail) =>
  [
    { title: 'EVAL_SUITE_ID', description: settings.suite_ids.join(', ') },
    { title: 'EVAL_MODEL_GROUPS', description: settings.model_groups.join(', ') },
    { title: 'EVAL_CONNECTOR_ID', description: settings.judge_connector_id },
    { title: 'EVAL_GREP', description: settings.grep },
    { title: 'EVAL_REPETITIONS', description: settings.repetitions?.toString() },
    { title: 'EVAL_CONCURRENCY', description: settings.concurrency?.toString() },
    { title: 'EVAL_SPACE_IDS', description: settings.space_ids?.join(', ') },
    { title: 'KIBANA_BUILD_ID', description: settings.kibana_build_id },
    { title: 'EVAL_SLACK_NOTIFICATION_CHANNEL', description: settings.slack_channel },
  ].filter((item): item is { title: string; description: string } => Boolean(item.description));

const otherJobColumns: Array<EuiBasicTableColumn<CiRunJob>> = [
  {
    field: 'label',
    name: onDemandRunsStrings.stepsTitle,
    render: (label: string, job: CiRunJob) =>
      job.web_url ? (
        <EuiLink href={job.web_url} target="_blank" external>
          {label}
        </EuiLink>
      ) : (
        label
      ),
  },
  {
    field: 'state',
    name: onDemandRunsStrings.columnState,
    width: '130px',
    render: (state: string) => (
      <EuiHealth color={toStateColor(state)}>{toStateLabel(state)}</EuiHealth>
    ),
  },
  {
    name: onDemandRunsStrings.columnDuration,
    width: '110px',
    render: ({ started_at: startedAt, finished_at: finishedAt }: CiRunJob) =>
      formatDuration(startedAt, finishedAt),
  },
];

/** One on-demand run: overall state, a section per suite with per-model results, and its steps. */
export const OnDemandRunDetailPage: React.FC = () => {
  const getAppLink = useAppLink();
  const backPath = `${ON_DEMAND_RUNS_PATH}${toPipelineSearch(readPipeline(useLocation().search))}`;
  return (
    <>
      <ChromeAppHeaderRegistration
        back={{ href: getAppLink(backPath).href, label: runDetailStrings.backToRuns }}
      />
      <OnDemandRunDetail />
    </>
  );
};

const OnDemandRunDetail: React.FC = () => {
  const { buildNumber: buildNumberParam } = useParams<{ buildNumber: string }>();
  const pipeline = readPipeline(useLocation().search);
  const isOnDemand = pipeline === 'on_demand';
  const buildNumber = Number(buildNumberParam);
  const isValidNumber = Number.isInteger(buildNumber) && buildNumber > 0;

  const { services } = useKibana();
  const toasts = services.notifications?.toasts;
  const { canManage } = useEvalsPermissions();
  const getAppLink = useAppLink();
  const confirmTitleId = useGeneratedHtmlId({ prefix: 'evalsCancelRunDetailTitle' });

  const [isAccountOpen, setIsAccountOpen] = useState(false);
  const [isRunAgainOpen, setIsRunAgainOpen] = useState(false);
  const [isCancelOpen, setIsCancelOpen] = useState(false);

  const { data: tokenStatus, isLoading: isLoadingToken } = useCiTokenStatus();
  const isTokenConfigured = Boolean(tokenStatus?.configured);
  const {
    data: run,
    isLoading,
    error,
    refetch,
  } = useCiRun(buildNumber, pipeline, {
    enabled: canManage && isTokenConfigured && isValidNumber,
  });
  const { data: experimentsData } = useEvaluationExperiments(
    { buildId: run?.id, perPage: MAX_EXPERIMENTS },
    { enabled: Boolean(run?.id) }
  );
  const cancelRun = useCancelCiRun();
  const runExplanation = useCiRunExplanation(buildNumber, { scope: 'run' });
  const hasRunExplanationOutput = Boolean(
    runExplanation.explain.data || runExplanation.explain.error
  );

  const watchedRuns = useMemo(() => (run ? [run] : []), [run]);
  useRunFinishedToasts(watchedRuns);

  const experiments = experimentsData?.experiments ?? [];
  const isFinished = run ? TERMINAL_CI_RUN_STATES.has(run.state) : false;
  const firstResultLink = run?.suites
    .flatMap(({ cells }) => cells.flatMap(({ result_links: links }) => links))
    .at(0);
  const resultsHost = firstResultLink ? new URL(firstResultLink.url).host : undefined;

  if (!canManage) {
    return (
      <EuiEmptyPrompt
        iconType="lock"
        title={<h2>{onDemandRunsStrings.noPermissionTitle}</h2>}
        body={<p>{onDemandRunsStrings.noPermissionBody}</p>}
      />
    );
  }

  if (!isLoadingToken && !isTokenConfigured) {
    return (
      <>
        <EuiEmptyPrompt
          iconType="plugs"
          title={<h2>{onDemandRunsStrings.connectTitle}</h2>}
          body={<p>{onDemandRunsStrings.connectBody}</p>}
          actions={[
            <EuiButton fill onClick={() => setIsAccountOpen(true)}>
              {onDemandRunsStrings.connectButton}
            </EuiButton>,
          ]}
        />
        {isAccountOpen && <BuildkiteAccountFlyout onClose={() => setIsAccountOpen(false)} />}
      </>
    );
  }

  if (!isValidNumber || error) {
    return (
      <EuiEmptyPrompt
        color="danger"
        iconType="warning"
        title={<h2>{runDetailStrings.loadErrorTitle}</h2>}
        body={
          <p>{isValidNumber ? (error as Error).message : runDetailStrings.invalidBuildNumber}</p>
        }
        actions={[
          <EuiButtonEmpty {...getAppLink(ON_DEMAND_RUNS_PATH)} iconType="chevronSingleLeft">
            {runDetailStrings.backToRuns}
          </EuiButtonEmpty>,
          ...(isValidNumber
            ? [
                <EuiButton onClick={() => refetch()} iconType="refresh">
                  {onDemandRunsStrings.retryButton}
                </EuiButton>,
              ]
            : []),
        ]}
      />
    );
  }

  if (isLoading || isLoadingToken || !run) {
    return <EuiLoadingSpinner size="xl" />;
  }

  const confirmCancel = () =>
    cancelRun.mutate(run.number, {
      onSuccess: () => toasts?.addSuccess(onDemandRunsStrings.getCanceled(run.number)),
      onError: (cancelError) =>
        toasts?.addError(cancelError as Error, { title: onDemandRunsStrings.cancelError }),
      onSettled: () => setIsCancelOpen(false),
    });

  const { outcome_state: outcomeState } = run;
  const cells = run.suites.flatMap((suite) => suite.cells);
  const countCells = (states: string[]) =>
    cells.filter(({ state }) => states.includes(state)).length;
  const modelCounts = {
    passed: countCells(['passed']),
    partiallyFailed: countCells(['partially_failed']),
    failed: countCells(['failed']),
  };
  const activeStep = run.other_jobs.find(({ state }) => state === 'running');
  // Failed, then running steps first, so they aren't buried among a scheduled run's many steps.
  const stepRank = ({ state }: CiRunJob) => (hasFailures(state) ? 0 : state === 'running' ? 1 : 2);
  const otherJobs = [...run.other_jobs].sort((a, b) => stepRank(a) - stepRank(b));

  const headerFields = [
    {
      title: runDetailStrings.fieldCode,
      description: <RunCode run={run} />,
    },
    {
      title: runDetailStrings.fieldPipeline,
      description: (
        <EuiFlexGroup gutterSize="xs" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            <EuiBadge color="default">{PIPELINE_LABELS[pipeline]}</EuiBadge>
          </EuiFlexItem>
          {run.source === 'evals-ui' && (
            <EuiFlexItem grow={false}>
              <EuiBadge color="primary">{onDemandRunsStrings.sourceEvalsUi}</EuiBadge>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      ),
    },
    { title: runDetailStrings.fieldStartedBy, description: run.triggered_by ?? run.creator ?? '-' },
    {
      title: runDetailStrings.fieldCreated,
      description: run.created_at ? new Date(run.created_at).toLocaleString() : '-',
    },
    {
      title: runDetailStrings.fieldDuration,
      description: formatDuration(run.started_at, run.finished_at),
    },
  ];

  return (
    <RunPipelineContext.Provider value={pipeline}>
      <EuiPageSection paddingSize="none" data-test-subj="evalsOnDemandRunDetailPage">
        <EuiFlexGroup alignItems="flexStart" gutterSize="m" responsive={false} wrap>
          <EuiFlexItem css={{ minWidth: 0 }}>
            <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiText size="s">
                  <EuiLink
                    href={run.web_url}
                    target="_blank"
                    external
                    data-test-subj="evalsOnDemandRunBuildLink"
                  >
                    {runDetailStrings.getTitle(run.number)}
                  </EuiLink>
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiBadge
                  color={toStateBadgeColor(outcomeState)}
                  data-test-subj="evalsOnDemandRunState"
                >
                  {toStateLabel(outcomeState)}
                </EuiBadge>
              </EuiFlexItem>
              {isFinished && cells.length > 0 && (
                <EuiFlexItem grow={false}>
                  <EuiText size="s" color="subdued" data-test-subj="evalsOnDemandRunModelsPassed">
                    {runDetailStrings.getModelsSummary(modelCounts)}
                  </EuiText>
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
            <EuiSpacer size="xs" />
            <EuiTitle size="s">
              <h2 css={{ wordBreak: 'break-word' }}>
                {run.message || runDetailStrings.getTitle(run.number)}
              </h2>
            </EuiTitle>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <AiExplainButton
              state={runExplanation}
              label={runDetailStrings.summarizeRunButton}
              tooltip={runDetailStrings.explainRunDescription}
              size="m"
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFlexGroup gutterSize="none" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <ViewExperimentsButton run={run} localExperimentCount={experiments.length} />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  href={run.web_url}
                  target="_blank"
                  iconType="external"
                  iconSide="right"
                >
                  {runDetailStrings.openInBuildkite}
                </EuiButtonEmpty>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
          {isOnDemand && !isFinished && (
            <EuiFlexItem grow={false}>
              <EuiButton
                color="danger"
                iconType="stop"
                onClick={() => setIsCancelOpen(true)}
                data-test-subj="evalsOnDemandRunDetailCancel"
              >
                {runDetailStrings.cancel}
              </EuiButton>
            </EuiFlexItem>
          )}
          <EuiFlexItem grow={false}>
            <EuiButton
              fill
              iconType="refresh"
              onClick={() => setIsRunAgainOpen(true)}
              data-test-subj="evalsOnDemandRunDetailRunAgain"
            >
              {isOnDemand ? runDetailStrings.runAgain : runDetailStrings.runAgainOnDemand}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
        {hasRunExplanationOutput && (
          <>
            <EuiSpacer size="m" />
            <AiExplanationOutput state={runExplanation} />
          </>
        )}
        <EuiSpacer size="l" />
        <EuiFlexGroup wrap gutterSize="m" data-test-subj="evalsOnDemandRunFacts">
          {headerFields.map(({ title, description }) => (
            <EuiFlexItem key={title} css={{ minWidth: 160 }}>
              <EuiPanel hasShadow={false} hasBorder paddingSize="m">
                <EuiStat title={description} description={title} titleSize="xxs" />
              </EuiPanel>
            </EuiFlexItem>
          ))}
        </EuiFlexGroup>

        <EuiSpacer size="l" />
        <EuiTitle size="s">
          <h3>{runDetailStrings.suitesTitle}</h3>
        </EuiTitle>
        {experiments.length === 0 && (
          <>
            <EuiSpacer size="xs" />
            <EuiText size="xs" color="subdued">
              <p title={resultsHost}>
                {resultsHost
                  ? runDetailStrings.resultsOnGoldenCluster
                  : runDetailStrings.resultsElsewhere}
              </p>
            </EuiText>
          </>
        )}
        <EuiSpacer size="m" />
        <EuiFlexGroup direction="column" gutterSize="m">
          {run.suites.map((suite) => (
            <EuiFlexItem key={suite.suite_id}>
              <SuiteSection
                buildNumber={run.number}
                suite={suite}
                experiments={experiments}
                isRunFinished={isFinished}
                activeStep={activeStep}
              />
            </EuiFlexItem>
          ))}
        </EuiFlexGroup>

        <EuiSpacer size="l" />
        <EuiFlexGroup gutterSize="l" alignItems="flexStart">
          <EuiFlexItem grow={3}>
            <EuiPanel hasBorder paddingSize="m">
              <EuiFlexGroup gutterSize="s" alignItems="baseline" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiTitle size="xs">
                    <h3>{runDetailStrings.otherStepsTitle}</h3>
                  </EuiTitle>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiText size="xs" color="subdued">
                    {runDetailStrings.getOtherStepsSummary(
                      otherJobs.length,
                      otherJobs.filter(({ state }) => hasFailures(state)).length
                    )}
                  </EuiText>
                </EuiFlexItem>
              </EuiFlexGroup>
              <EuiSpacer size="s" />
              <div
                css={{ maxHeight: OTHER_STEPS_MAX_HEIGHT, overflowY: 'auto' }}
                tabIndex={0}
                data-test-subj="evalsOnDemandRunOtherSteps"
              >
                <EuiBasicTable<CiRunJob>
                  tableCaption={runDetailStrings.otherStepsTitle}
                  items={otherJobs}
                  columns={otherJobColumns}
                  compressed
                />
              </div>
            </EuiPanel>
          </EuiFlexItem>
          <EuiFlexItem grow={2}>
            <EuiPanel hasBorder paddingSize="m">
              <EuiTitle size="xs">
                <h3>{runDetailStrings.settingsTitle}</h3>
              </EuiTitle>
              <EuiSpacer size="s" />
              <EuiDescriptionList
                compressed
                type="column"
                listItems={toSettingsList(run)}
                columnWidths={[2, 3]}
                css={{ wordBreak: 'break-word' }}
              />
            </EuiPanel>
          </EuiFlexItem>
        </EuiFlexGroup>

        {isRunAgainOpen && (
          <RunInCiFlyout
            initialForm={formStateFromRun(run)}
            onClose={() => setIsRunAgainOpen(false)}
          />
        )}
        {isCancelOpen && (
          <EuiConfirmModal
            aria-labelledby={confirmTitleId}
            titleProps={{ id: confirmTitleId }}
            title={onDemandRunsStrings.getCancelConfirmTitle(run.number)}
            onCancel={() => setIsCancelOpen(false)}
            onConfirm={confirmCancel}
            cancelButtonText={onDemandRunsStrings.cancelKeepButton}
            confirmButtonText={onDemandRunsStrings.cancelConfirmButton}
            buttonColor="danger"
            isLoading={cancelRun.isLoading}
          >
            <p>{onDemandRunsStrings.cancelConfirmBody}</p>
          </EuiConfirmModal>
        )}
      </EuiPageSection>
    </RunPipelineContext.Provider>
  );
};
