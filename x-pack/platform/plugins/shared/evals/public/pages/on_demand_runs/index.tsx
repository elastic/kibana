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
  EuiButtonGroup,
  EuiComboBox,
  EuiConfirmModal,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiLink,
  EuiPageSection,
  EuiSelect,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  useGeneratedHtmlId,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { useHistory, useLocation } from 'react-router-dom';
import useLocalStorage from 'react-use/lib/useLocalStorage';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import {
  CI_PIPELINE_IDS,
  CI_RUN_STATE_FILTERS,
  EVALS_PIPELINE_HEALTH_DASHBOARD_URL,
  TERMINAL_CI_RUN_STATES,
  type CiPipelineId,
  type CiRunStateFilter,
  type CiRunSummary,
} from '../../../common/ci_runs/ci_runs';
import {
  useCancelCiRun,
  useCiSuites,
  useCiRuns,
  useCiTokenStatus,
  useResolveBuildExperiments,
  type CiRunsFilters,
} from '../../hooks/use_ci_runs_api';
import { toBuildResultsSearch, useAppLink } from '../../hooks/use_app_link';
import { useEvalsPermissions } from '../../hooks/use_evals_permissions';
import { useRunFinishedToasts } from '../../hooks/use_run_finished_toasts';
import { RunInCiFlyout } from '../../components/run_in_ci_flyout/run_in_ci_flyout';
import { BuildkiteAccountFlyout } from '../../components/run_in_ci_flyout/buildkite_account_flyout';
import {
  formStateFromRun,
  type RunInCiFormState,
} from '../../components/run_in_ci_flyout/form_state';
import { formatDuration, toStateColor, toStateLabel } from './format';
import { onDemandRunsStrings } from './translations';
import { RunCode } from './run_code';
import { ModelBadges } from './model_badges';
import { PIPELINE_LABELS, readPipeline, toPipelineSearch, toRunPath } from './pipelines';

const MAIN_REF = { type: 'branch', branch: 'main' } as const;
const NO_RUNS: CiRunSummary[] = [];

const SCOPE_STORAGE_KEY = 'xpack.evals.onDemandRuns.scope';

interface FlyoutState {
  initialForm?: RunInCiFormState;
}

/** Lists builds of the evals pipelines: on-demand (startable here), PR, daily and weekly. */
export const OnDemandRunsPage: React.FC = () => {
  const { services } = useKibana();
  const toasts = services.notifications?.toasts;
  const { canManage } = useEvalsPermissions();
  const history = useHistory();
  const getAppLink = useAppLink();
  const confirmTitleId = useGeneratedHtmlId({ prefix: 'evalsCancelRunTitle' });

  // Defaults to the user's own runs; a choice of "Everyone" is remembered in this browser.
  const [storedScope, setStoredScope] = useLocalStorage<CiRunsFilters['scope']>(
    SCOPE_STORAGE_KEY,
    'mine'
  );
  const pipeline = readPipeline(useLocation().search);
  const isOnDemand = pipeline === 'on_demand';
  const [pageFilters, setFilters] = useState<Omit<CiRunsFilters, 'pipeline'>>(() => ({
    scope: storedScope === 'all' ? 'all' : 'mine',
    page: 1,
  }));
  const filters: CiRunsFilters = { ...pageFilters, pipeline };
  const selectPipeline = (next: CiPipelineId) => {
    history.replace({ search: toPipelineSearch(next) });
    setFilters((current) => ({ ...current, page: 1 }));
  };
  const [flyout, setFlyout] = useState<FlyoutState | undefined>();
  const [runToCancel, setRunToCancel] = useState<CiRunSummary | undefined>();
  const [isAccountOpen, setIsAccountOpen] = useState(false);

  const { data: tokenStatus, isLoading: isLoadingToken } = useCiTokenStatus();
  const isTokenConfigured = Boolean(tokenStatus?.configured);
  const { data, isLoading, isFetching, error, refetch } = useCiRuns(filters, {
    enabled: canManage && isTokenConfigured,
  });
  const cancelRun = useCancelCiRun();
  const { data: suitesData } = useCiSuites(MAIN_REF);
  const suiteOptions = useMemo(
    () => (suitesData?.suites ?? []).map(({ id }) => ({ label: id, value: id })),
    [suitesData]
  );

  const runs = useMemo(() => data?.runs ?? [], [data]);
  // Toasts are for runs people start here, not every scheduled or PR build that finishes.
  useRunFinishedToasts(isOnDemand ? runs : NO_RUNS);

  const resolveExperiments = useResolveBuildExperiments();
  const openExperiments = async (run: CiRunSummary) => {
    try {
      const target = await resolveExperiments(run);
      if (target.kind === 'local') {
        history.push({ pathname: '/', search: toBuildResultsSearch(run.id) });
      } else if (target.kind === 'external') {
        window.open(target.url, '_blank', 'noopener,noreferrer');
      } else if (target.kind === 'multiple') {
        // One link per suite and model lives on the run page.
        history.push(toRunPath(run.number, run.pipeline));
      } else {
        toasts?.addInfo(onDemandRunsStrings.getNoExperiments(run.number));
      }
    } catch (resolveError) {
      toasts?.addError(resolveError as Error, { title: onDemandRunsStrings.experimentsError });
    }
  };

  const confirmCancel = () => {
    if (!runToCancel) {
      return;
    }
    const { number } = runToCancel;
    cancelRun.mutate(number, {
      onSuccess: () => toasts?.addSuccess(onDemandRunsStrings.getCanceled(number)),
      onError: (cancelError) =>
        toasts?.addError(cancelError as Error, { title: onDemandRunsStrings.cancelError }),
      onSettled: () => setRunToCancel(undefined),
    });
  };

  const columns: Array<EuiBasicTableColumn<CiRunSummary>> = [
    {
      field: 'number',
      name: onDemandRunsStrings.columnBuild,
      width: '80px',
      render: (buildNumber: number, run: CiRunSummary) => (
        <EuiLink
          {...getAppLink(toRunPath(buildNumber, run.pipeline))}
          data-test-subj="evalsOnDemandRunLink"
        >
          #{buildNumber}
        </EuiLink>
      ),
    },
    {
      name: onDemandRunsStrings.columnTitle,
      width: '24%',
      render: ({ message, source }: CiRunSummary) => (
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} css={{ minWidth: 0 }}>
          {source === 'evals-ui' && (
            <EuiFlexItem grow={false}>
              <EuiBadge color="primary">{onDemandRunsStrings.sourceEvalsUi}</EuiBadge>
            </EuiFlexItem>
          )}
          <EuiFlexItem css={{ minWidth: 0 }}>
            {message ? (
              <EuiToolTip
                content={message}
                anchorProps={{
                  className: 'eui-textTruncate',
                  css: { display: 'block', minWidth: 0 },
                }}
              >
                <span tabIndex={0}>{message}</span>
              </EuiToolTip>
            ) : (
              '-'
            )}
          </EuiFlexItem>
        </EuiFlexGroup>
      ),
    },
    {
      field: 'outcome_state',
      name: onDemandRunsStrings.columnState,
      width: '160px',
      render: (state: string) => (
        <EuiHealth color={toStateColor(state)} css={{ whiteSpace: 'nowrap' }}>
          {toStateLabel(state)}
        </EuiHealth>
      ),
    },
    {
      field: 'suite_ids',
      name: onDemandRunsStrings.columnSuites,
      render: (suiteIds: string[]) =>
        suiteIds.length ? (
          <EuiFlexGroup gutterSize="xs" wrap responsive={false} css={{ minWidth: 0 }}>
            {suiteIds.map((suiteId) => (
              // Long suite ids truncate inside the column; the badge's title shows the full id.
              <EuiFlexItem grow={false} key={suiteId} css={{ minWidth: 0, maxWidth: '100%' }}>
                <EuiBadge color="hollow" title={suiteId} css={{ maxWidth: '100%' }}>
                  {suiteId}
                </EuiBadge>
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
        ) : (
          '-'
        ),
    },
    {
      field: 'model_groups',
      name: onDemandRunsStrings.columnModels,
      render: (modelGroups: string[]) => <ModelBadges modelGroups={modelGroups} />,
    },
    {
      name: onDemandRunsStrings.columnCode,
      render: (run: CiRunSummary) => <RunCode run={run} />,
    },
    {
      name: onDemandRunsStrings.columnStartedBy,
      render: ({ triggered_by: triggeredBy, creator }: CiRunSummary) =>
        triggeredBy ?? creator ?? '-',
    },
    {
      field: 'created_at',
      name: onDemandRunsStrings.columnCreated,
      render: (createdAt?: string) => (createdAt ? new Date(createdAt).toLocaleString() : '-'),
    },
    {
      name: onDemandRunsStrings.columnDuration,
      width: '90px',
      render: ({ started_at: startedAt, finished_at: finishedAt }: CiRunSummary) =>
        formatDuration(startedAt, finishedAt),
    },
    {
      name: onDemandRunsStrings.columnActions,
      width: '120px',
      actions: [
        {
          name: onDemandRunsStrings.actionViewRun,
          description: onDemandRunsStrings.actionViewRunDescription,
          icon: 'inspect',
          type: 'icon',
          onClick: (run: CiRunSummary) => history.push(toRunPath(run.number, run.pipeline)),
          'data-test-subj': 'evalsOnDemandRunView',
        },
        {
          name: onDemandRunsStrings.actionExperiments,
          description: onDemandRunsStrings.actionExperimentsDescription,
          icon: 'visTable',
          type: 'icon',
          onClick: (run: CiRunSummary) => openExperiments(run),
          'data-test-subj': 'evalsOnDemandRunExperiments',
        },
        {
          name: onDemandRunsStrings.actionOpenInBuildkite,
          description: onDemandRunsStrings.actionOpenInBuildkiteDescription,
          icon: 'external',
          type: 'icon',
          href: ({ web_url: webUrl }: CiRunSummary) => webUrl,
          target: '_blank',
          'data-test-subj': 'evalsOnDemandRunBuildkite',
        },
        {
          name: isOnDemand
            ? onDemandRunsStrings.actionRunAgain
            : onDemandRunsStrings.actionRunAgainOnDemand,
          description: onDemandRunsStrings.actionRunAgainDescription,
          icon: 'refresh',
          type: 'icon',
          onClick: (run: CiRunSummary) => setFlyout({ initialForm: formStateFromRun(run) }),
          'data-test-subj': 'evalsOnDemandRunAgain',
        },
        {
          name: onDemandRunsStrings.actionCancel,
          description: onDemandRunsStrings.actionCancelDescription,
          icon: 'stop',
          type: 'icon',
          color: 'danger',
          available: ({ state, pipeline: runPipeline }: CiRunSummary) =>
            runPipeline === 'on_demand' && !TERMINAL_CI_RUN_STATES.has(state),
          onClick: (run: CiRunSummary) => setRunToCancel(run),
          'data-test-subj': 'evalsOnDemandRunCancel',
        },
      ],
    },
  ];

  const renderBody = () => {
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
        <EuiEmptyPrompt
          iconType="plugs"
          title={<h2>{onDemandRunsStrings.connectTitle}</h2>}
          body={<p>{onDemandRunsStrings.connectBody}</p>}
          actions={[
            <EuiButton
              fill
              onClick={() => setIsAccountOpen(true)}
              data-test-subj="evalsOnDemandConnect"
            >
              {onDemandRunsStrings.connectButton}
            </EuiButton>,
          ]}
          data-test-subj="evalsOnDemandConnectPrompt"
        />
      );
    }
    if (error) {
      return (
        <EuiEmptyPrompt
          color="danger"
          iconType="warning"
          title={<h2>{onDemandRunsStrings.loadErrorTitle}</h2>}
          body={<p>{(error as Error).message}</p>}
          actions={[
            <EuiButton onClick={() => refetch()} iconType="refresh">
              {onDemandRunsStrings.retryButton}
            </EuiButton>,
          ]}
        />
      );
    }
    return (
      <>
        <EuiBasicTable<CiRunSummary>
          tableCaption={onDemandRunsStrings.tableCaption}
          items={runs}
          itemId="number"
          columns={columns}
          rowProps={(run: CiRunSummary) => ({
            onClick: (event: React.MouseEvent) => {
              const target = event.target as HTMLElement;
              if (target.closest('a, button')) return;
              history.push(toRunPath(run.number, run.pipeline));
            },
            style: { cursor: 'pointer' },
          })}
          loading={isLoading || isLoadingToken}
          noItemsMessage={
            <EuiEmptyPrompt
              titleSize="xs"
              title={<h3>{onDemandRunsStrings.getEmptyTitle(PIPELINE_LABELS[pipeline])}</h3>}
              body={
                <p>
                  {isOnDemand
                    ? onDemandRunsStrings.emptyBody
                    : onDemandRunsStrings.emptyBodyReadOnly}
                </p>
              }
            />
          }
          data-test-subj="evalsOnDemandRunsTable"
        />
        <EuiSpacer size="s" />
        <EuiFlexGroup justifyContent="flexEnd" alignItems="center" gutterSize="s">
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="s"
              iconType="chevronSingleLeft"
              isDisabled={filters.page <= 1}
              onClick={() => setFilters((current) => ({ ...current, page: current.page - 1 }))}
            >
              {onDemandRunsStrings.newerPage}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiText size="s">{onDemandRunsStrings.getPage(filters.page)}</EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="s"
              iconType="chevronSingleRight"
              iconSide="right"
              isDisabled={!data?.has_more}
              onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))}
            >
              {onDemandRunsStrings.olderPage}
            </EuiButtonEmpty>
          </EuiFlexItem>
        </EuiFlexGroup>
      </>
    );
  };

  return (
    <EuiPageSection paddingSize="none" data-test-subj="evalsOnDemandRunsPage">
      {canManage && isTokenConfigured && (
        <>
          <EuiButtonGroup
            legend={onDemandRunsStrings.pipelineLegend}
            buttonSize="m"
            color="primary"
            idSelected={pipeline}
            onChange={(id) => selectPipeline(id as CiPipelineId)}
            options={CI_PIPELINE_IDS.map((id) => ({
              id,
              label: PIPELINE_LABELS[id],
              'data-test-subj': `evalsCiRunsPipeline-${id}`,
            }))}
            data-test-subj="evalsCiRunsPipelines"
          />
          <EuiSpacer size="xs" />
          <EuiText size="xs" color="subdued">
            <p>{onDemandRunsStrings.pipelineDescriptions[pipeline]}</p>
          </EuiText>
          <EuiSpacer size="m" />
          <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false} wrap>
            {isOnDemand && (
              <EuiFlexItem grow={false}>
                <EuiButtonGroup
                  legend={onDemandRunsStrings.scopeLegend}
                  idSelected={filters.scope}
                  onChange={(id) => {
                    const scope = id as CiRunsFilters['scope'];
                    setStoredScope(scope);
                    setFilters((current) => ({ ...current, scope, page: 1 }));
                  }}
                  options={[
                    { id: 'mine', label: onDemandRunsStrings.scopeMine },
                    { id: 'all', label: onDemandRunsStrings.scopeAll },
                  ]}
                  data-test-subj="evalsOnDemandScope"
                />
              </EuiFlexItem>
            )}
            <EuiFlexItem grow={false} css={{ minWidth: 180 }}>
              <EuiSelect
                aria-label={onDemandRunsStrings.stateFilterLabel}
                value={filters.state ?? ''}
                options={[
                  { value: '', text: onDemandRunsStrings.stateAny },
                  ...CI_RUN_STATE_FILTERS.map((state) => ({
                    value: state,
                    text: onDemandRunsStrings.stateLabels[state],
                  })),
                ]}
                onChange={(event) =>
                  setFilters((current) => ({
                    ...current,
                    state: (event.target.value || undefined) as CiRunStateFilter | undefined,
                    page: 1,
                  }))
                }
                data-test-subj="evalsOnDemandState"
              />
            </EuiFlexItem>
            <EuiFlexItem grow={false} css={{ minWidth: 260 }}>
              <EuiComboBox<string>
                aria-label={onDemandRunsStrings.suiteFilterLabel}
                placeholder={onDemandRunsStrings.suiteAny}
                singleSelection={{ asPlainText: true }}
                options={suiteOptions}
                selectedOptions={
                  filters.suiteId ? [{ label: filters.suiteId, value: filters.suiteId }] : []
                }
                onChange={([selected]) =>
                  setFilters((current) => ({ ...current, suiteId: selected?.value, page: 1 }))
                }
                isClearable
                data-test-subj="evalsOnDemandSuite"
              />
            </EuiFlexItem>
            <EuiFlexItem grow />
            <EuiFlexItem grow={false}>
              <EuiButton
                iconType="refresh"
                onClick={() => refetch()}
                isLoading={isFetching && !isLoading}
              >
                {onDemandRunsStrings.refreshButton}
              </EuiButton>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                href={EVALS_PIPELINE_HEALTH_DASHBOARD_URL}
                target="_blank"
                iconType="dashboardApp"
                data-test-subj="evalsOnDemandPipelineHealth"
              >
                {onDemandRunsStrings.pipelineHealthButton}
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                iconType="user"
                onClick={() => setIsAccountOpen(true)}
                data-test-subj="evalsOnDemandAccount"
              >
                {onDemandRunsStrings.accountButton}
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                fill
                iconType="play"
                onClick={() => setFlyout({})}
                data-test-subj="evalsOnDemandRunSuite"
              >
                {onDemandRunsStrings.runSuiteButton}
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiSpacer size="m" />
        </>
      )}
      {renderBody()}
      {isAccountOpen && <BuildkiteAccountFlyout onClose={() => setIsAccountOpen(false)} />}
      {flyout && (
        <RunInCiFlyout initialForm={flyout.initialForm} onClose={() => setFlyout(undefined)} />
      )}
      {runToCancel && (
        <EuiConfirmModal
          aria-labelledby={confirmTitleId}
          titleProps={{ id: confirmTitleId }}
          title={onDemandRunsStrings.getCancelConfirmTitle(runToCancel.number)}
          onCancel={() => setRunToCancel(undefined)}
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
  );
};
