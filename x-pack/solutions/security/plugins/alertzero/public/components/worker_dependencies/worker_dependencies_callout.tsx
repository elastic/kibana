/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import {
  EuiButtonEmpty,
  EuiCallOut,
  EuiFlexGroup,
  EuiFlexItem,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import {
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
  SYSTEM_SECURITY_WORKER_FLOOR_ATTACK_DISCOVERY_ID,
  SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID,
  SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID,
  type Worker,
  type WorkerBlockingReason,
} from '@kbn/alertzero-common';
import type { CoreStart } from '@kbn/core/public';
import { buildPath } from '@kbn/core-http-browser';
import { WORKFLOWS_APP_ID } from '@kbn/deeplinks-workflows';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { CONTEXT_ENGINE_ENABLED_SETTING_ID } from '@kbn/management-settings-ids';
import { useMutation, useQueryClient } from '@kbn/react-query';
import { invalidateWorkerList } from '../../hooks/use_workers_api';
import { queryKeys } from '../../query_keys';
import {
  ATTACK_DISCOVERY_WORKFLOWS_SETTING,
  THREAT_REPORT_WORKFLOWS,
  useWorkerDependencyChecks,
  type DependencyStatus,
} from './use_worker_dependency_checks';
import { DependencySentence, type DependencySentenceId } from './dependency_sentence';
import * as i18n from './translations';

type DependencyId =
  | 'contextEngine'
  | 'attackDiscoveryWorkflows'
  | 'defend'
  | 'threatIngest'
  | 'threatEnrich';

type EnableableDependencyId =
  | 'contextEngine'
  | 'attackDiscoveryWorkflows'
  | 'threatIngest'
  | 'threatEnrich';

/** `blocked` stops the Worker from doing its job; `limited` only degrades a hand-off. */
type DependencySeverity = 'blocked' | 'limited';

/** `server` rows come from the Worker's `blockingReasons`; `client` rows are checked in the browser. */
type DependencySource = 'server' | 'client';

/**
 * The row each server blocking reason shows, one line per reason so that adding a reason without
 * its row fails the build. `no_model` has no row: the no-model callout covers it.
 */
const DEPENDENCY_BY_BLOCKING_REASON = {
  no_model: null,
  context_engine_disabled: 'contextEngine',
  elastic_defend_missing: 'defend',
} as const satisfies Record<WorkerBlockingReason, DependencyId | null>;

interface WorkerDependency {
  id: DependencyId;
  severity: DependencySeverity;
  source: DependencySource;
  /** Sentence shown while the dependency is missing. */
  sentence: DependencySentenceId;
}

const DEPENDENCIES_BY_WORKER: Readonly<Record<string, readonly WorkerDependency[]>> = {
  [SYSTEM_SECURITY_WORKER_FLOOR_ATTACK_DISCOVERY_ID]: [
    {
      id: 'contextEngine',
      severity: 'limited',
      source: 'client',
      sentence: 'contextEngineAttack',
    },
    {
      id: 'attackDiscoveryWorkflows',
      severity: 'blocked',
      source: 'client',
      sentence: 'attackDiscoveryOff',
    },
  ],
  [SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID]: [
    { id: 'contextEngine', severity: 'limited', source: 'client', sentence: 'contextEngineHunt' },
    { id: 'threatIngest', severity: 'limited', source: 'client', sentence: 'threatWorkflowOff' },
    { id: 'threatEnrich', severity: 'limited', source: 'client', sentence: 'threatEnrichOff' },
  ],
  [SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID]: [
    {
      id: 'contextEngine',
      severity: 'blocked',
      source: 'server',
      sentence: 'contextEngineCoverage',
    },
  ],
  [SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID]: [
    {
      id: 'contextEngine',
      severity: 'blocked',
      source: 'server',
      sentence: 'contextEngineEndpoint',
    },
    { id: 'defend', severity: 'blocked', source: 'server', sentence: 'defendMissing' },
  ],
};

const SEVERITY_ORDER: Readonly<Record<DependencyStatus, number>> = {
  missing: 0,
  unknown: 1,
  loading: 2,
  satisfied: 3,
};

type Destination = { appId: string; path?: string } | { href: string };

interface DependencyMessage {
  id: DependencyId;
  status: DependencyStatus;
  severity: DependencySeverity;
  label: string;
  sentence: DependencySentenceId;
  destination?: Destination;
  linkText?: string;
  /** Accessible name for the link when its visible text doesn't name the dependency. */
  linkAriaLabel?: string;
}

const advancedSettingsDestination = (query: string): Destination => ({
  appId: 'management',
  path: `/kibana/settings?query=${encodeURIComponent(query)}`,
});

const enableableDependencyLabel = (id: EnableableDependencyId): string => {
  switch (id) {
    case 'contextEngine':
      return i18n.CONTEXT_ENGINE_LABEL;
    case 'attackDiscoveryWorkflows':
      return i18n.ATTACK_DISCOVERY_LABEL;
    case 'threatIngest':
      return i18n.INGEST_WORKFLOW_LABEL;
    case 'threatEnrich':
      return i18n.ENRICH_WORKFLOW_LABEL;
  }
};

interface Props {
  worker: Pick<Worker, 'id' | 'blockingReasons'>;
  surface: 'onboarding' | 'settings';
}

interface DestinationButtonProps {
  destination: Destination;
  linkText: string;
  ariaLabel?: string;
}

/** A plain href; Kibana's global link redirect turns plain left clicks into in-app navigation. */
const DestinationButton: React.FC<DestinationButtonProps> = ({
  destination,
  linkText,
  ariaLabel,
}) => {
  const {
    services: { application },
  } = useKibana<CoreStart>();
  const href =
    'href' in destination
      ? destination.href
      : application.getUrlForApp(destination.appId, { path: destination.path });

  return (
    <EuiButtonEmpty size="s" flush="right" href={href} aria-label={ariaLabel}>
      {linkText}
    </EuiButtonEmpty>
  );
};

const unverifiedSentence = (id: DependencyId): DependencySentenceId =>
  id === 'threatIngest' || id === 'threatEnrich' ? 'unverifiedThreatWorkflow' : 'unverified';

interface DependencyRowProps {
  message: DependencyMessage;
  onEnable?: () => void;
  isEnabling: boolean;
  enableDisabled: boolean;
  enableFailed: boolean;
}

const DependencyRow: React.FC<DependencyRowProps> = ({
  message: { id, status, label, sentence, destination, linkText, linkAriaLabel },
  onEnable,
  isEnabling,
  enableDisabled,
  enableFailed,
}) => {
  const { euiTheme } = useEuiTheme();

  return (
    <li data-test-subj={`alertZeroWorkerDependency-${id}`}>
      <EuiFlexGroup
        alignItems="center"
        gutterSize="m"
        responsive={false}
        css={css`
          /* Match the action button height so rows without an action align with those that have one. */
          min-height: ${euiTheme.size.xl};
        `}
      >
        <EuiFlexItem>
          <EuiText size="s" color="subdued" data-test-subj={`alertZeroDependencyDescription-${id}`}>
            <DependencySentence
              sentence={status === 'unknown' ? unverifiedSentence(id) : sentence}
              label={
                <strong
                  css={css`
                    color: ${euiTheme.colors.textParagraph};
                  `}
                >
                  {label}
                </strong>
              }
            />
          </EuiText>
          {enableFailed ? (
            <EuiText size="xs" color="danger">
              <p role="alert">{i18n.enableDependencyFailedDescription(label)}</p>
            </EuiText>
          ) : null}
        </EuiFlexItem>
        {onEnable || (destination && linkText) ? (
          <EuiFlexItem grow={false}>
            <EuiFlexGroup
              alignItems="center"
              gutterSize="s"
              responsive={false}
              data-test-subj={`alertZeroDependencyActions-${id}`}
            >
              {destination && linkText && (!onEnable || enableFailed) ? (
                <EuiFlexItem grow={false}>
                  <DestinationButton
                    destination={destination}
                    linkText={linkText}
                    ariaLabel={linkAriaLabel}
                  />
                </EuiFlexItem>
              ) : null}
              {onEnable ? (
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty
                    size="s"
                    flush="right"
                    isLoading={isEnabling}
                    isDisabled={enableDisabled}
                    onClick={onEnable}
                    aria-label={i18n.enableDependencyButtonLabel(label)}
                  >
                    {i18n.ENABLE_BUTTON_LABEL}
                  </EuiButtonEmpty>
                </EuiFlexItem>
              ) : null}
            </EuiFlexGroup>
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>
    </li>
  );
};

const ConfiguredWorkerDependenciesCallout: React.FC<Props> = ({ worker, surface }) => {
  const { euiTheme } = useEuiTheme();
  const {
    services: { application, http, notifications, uiSettings },
  } = useKibana<CoreStart>();
  const queryClient = useQueryClient();
  const checks = useWorkerDependencyChecks(worker.id);
  const { blockingReasons } = worker;

  const enableDependency = useMutation<void, Error, EnableableDependencyId>({
    mutationFn: async (id) => {
      if (id === 'contextEngine' || id === 'attackDiscoveryWorkflows') {
        const settingId =
          id === 'contextEngine'
            ? CONTEXT_ENGINE_ENABLED_SETTING_ID
            : ATTACK_DISCOVERY_WORKFLOWS_SETTING;
        const saved = await uiSettings.set(settingId, true);
        if (!saved) {
          throw new Error(i18n.enableDependencyFailedDescription(enableableDependencyLabel(id)));
        }
        return;
      }
      const workflowId = THREAT_REPORT_WORKFLOWS[id === 'threatIngest' ? 0 : 1].id;
      // Ingest and enrich are installed once in the default space, so they are addressed there
      // from every space: the server base path has no `/s/{id}` prefix.
      await http.put(
        buildPath('{serverBasePath*}/api/workflows/workflow/{workflowId}', {
          serverBasePath: http.basePath.serverBasePath,
          workflowId,
        }),
        {
          prependBasePath: false,
          version: '2023-10-31',
          body: JSON.stringify({ enabled: true }),
        }
      );
    },
    onSuccess: async (_, id) => {
      notifications.toasts.addSuccess(i18n.dependencyEnabledTitle(enableableDependencyLabel(id)));
      // The server decides which Workers are blocked, so every dependency change reloads the list.
      await invalidateWorkerList(queryClient);
      if (id === 'threatIngest' || id === 'threatEnrich') {
        await queryClient.invalidateQueries({
          queryKey: queryKeys.workerDependencies.threatReportWorkflows(http.basePath.get()),
        });
      }
    },
    onError: (error, id) => {
      notifications.toasts.addError(error, {
        title: i18n.enableDependencyFailedTitle(enableableDependencyLabel(id)),
      });
    },
  });

  const canEnableDependency = (
    id: DependencyId,
    status: DependencyStatus
  ): id is EnableableDependencyId => {
    if (status !== 'missing') return false;
    if (id === 'contextEngine' || id === 'attackDiscoveryWorkflows') {
      const settingId =
        id === 'contextEngine'
          ? CONTEXT_ENGINE_ENABLED_SETTING_ID
          : ATTACK_DISCOVERY_WORKFLOWS_SETTING;
      return (
        application.capabilities.advancedSettings?.save === true &&
        !uiSettings.isOverridden(settingId) &&
        uiSettings.getAll()[settingId]?.readonly !== true &&
        (id !== 'attackDiscoveryWorkflows' || checks.attackDiscoveryFeatureAvailable)
      );
    }
    return (
      (id === 'threatIngest' || id === 'threatEnrich') &&
      application.capabilities.workflowsManagement?.updateWorkflow === true
    );
  };

  const visible = React.useMemo(() => {
    const dependencies = DEPENDENCIES_BY_WORKER[worker.id] ?? [];
    const serverMissing = new Set<DependencyId | null>(
      blockingReasons.map((reason) => DEPENDENCY_BY_BLOCKING_REASON[reason])
    );
    const messages = dependencies.map(({ id, severity, source, sentence }): DependencyMessage => {
      const serverStatus: DependencyStatus = serverMissing.has(id) ? 'missing' : 'satisfied';
      switch (id) {
        case 'contextEngine':
          return {
            id,
            severity,
            sentence,
            status: source === 'server' ? serverStatus : checks.contextEngine,
            label: i18n.CONTEXT_ENGINE_LABEL,
            destination: advancedSettingsDestination('Context Engine'),
            linkText: i18n.ADVANCED_SETTINGS_LINK_TEXT,
          };
        case 'attackDiscoveryWorkflows': {
          const available = checks.attackDiscoveryFeatureAvailable;
          return {
            id,
            severity,
            sentence: available ? sentence : 'attackDiscoveryUnavailable',
            status: available ? checks.attackDiscoveryWorkflows : 'missing',
            label: i18n.ATTACK_DISCOVERY_LABEL,
            destination: available
              ? advancedSettingsDestination('Attack Discovery Workflows')
              : undefined,
            linkText: i18n.ADVANCED_SETTINGS_LINK_TEXT,
          };
        }
        case 'defend':
          return {
            id,
            severity,
            sentence,
            status: serverStatus,
            label: i18n.DEFEND_LABEL,
            destination: { appId: 'integrations', path: '/detail/endpoint/overview' },
            linkText: i18n.SET_UP_LINK_TEXT,
            linkAriaLabel: i18n.setUpDependencyLinkLabel(i18n.DEFEND_LABEL),
          };
        case 'threatIngest':
        case 'threatEnrich': {
          const workflow = THREAT_REPORT_WORKFLOWS[id === 'threatIngest' ? 0 : 1];
          const label =
            id === 'threatIngest' ? i18n.INGEST_WORKFLOW_LABEL : i18n.ENRICH_WORKFLOW_LABEL;
          const status = id === 'threatIngest' ? checks.threatIngest : checks.threatEnrich;
          return {
            id,
            severity,
            sentence,
            status,
            label,
            // A missing row in the Workflows bulk response may also be unreadable. In that
            // case take the user to the list rather than linking to a possibly inaccessible ID.
            // Ingest and enrich are installed once in the default space, so link there from
            // every space: the server base path has no `/s/{id}` prefix.
            destination: {
              href:
                status === 'unknown'
                  ? `${http.basePath.serverBasePath}/app/${WORKFLOWS_APP_ID}`
                  : `${http.basePath.serverBasePath}/app/${WORKFLOWS_APP_ID}/${encodeURIComponent(
                      workflow.id
                    )}`,
            },
            linkText:
              status === 'unknown' ? i18n.WORKFLOWS_LIST_LINK_TEXT : i18n.THREAT_WORKFLOW_LINK_TEXT,
          };
        }
      }
    });
    // Blocking problems first, then degraded hand-offs, then checks that could not be verified.
    return messages
      .filter(({ status }) => status === 'missing' || status === 'unknown')
      .sort(
        (a, b) =>
          SEVERITY_ORDER[a.status] - SEVERITY_ORDER[b.status] ||
          Number(a.severity === 'limited') - Number(b.severity === 'limited')
      );
  }, [
    worker.id,
    blockingReasons,
    http.basePath.serverBasePath,
    checks.contextEngine,
    checks.attackDiscoveryFeatureAvailable,
    checks.attackDiscoveryWorkflows,
    checks.threatIngest,
    checks.threatEnrich,
  ]);
  if (visible.length === 0) return null;

  const hasMissing = visible.some(({ status }) => status === 'missing');
  // A server-reported dependency is showing: the Worker can't be turned on (or stay on) until set up.
  const isBlocked = blockingReasons.some((reason) =>
    visible.some(({ id }) => id === DEPENDENCY_BY_BLOCKING_REASON[reason])
  );
  const showWarning = surface === 'settings' && hasMissing;
  const hasUnknown = visible.some(({ status }) => status === 'unknown');

  const rows = (
    <>
      <ul
        css={css`
          list-style: none;
          margin: 0;
          padding: 0;

          li + li {
            margin-top: ${euiTheme.size.xs};
          }
        `}
      >
        {visible.map((message) => {
          const { id, status } = message;
          const onEnable = canEnableDependency(id, status)
            ? () => enableDependency.mutate(id)
            : undefined;
          return (
            <DependencyRow
              key={id}
              message={message}
              onEnable={onEnable}
              isEnabling={enableDependency.isLoading && enableDependency.variables === id}
              enableDisabled={enableDependency.isLoading}
              enableFailed={enableDependency.isError && enableDependency.variables === id}
            />
          );
        })}
      </ul>
      {hasUnknown ? (
        <EuiFlexGroup
          justifyContent="flexEnd"
          responsive={false}
          css={css`
            margin-top: ${euiTheme.size.xs};
          `}
        >
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty size="s" flush="right" onClick={checks.retry}>
              {i18n.RETRY_BUTTON_LABEL}
            </EuiButtonEmpty>
          </EuiFlexItem>
        </EuiFlexGroup>
      ) : null}
    </>
  );

  if (surface === 'onboarding') {
    // A short label stands in for the settings callout title, so the terse rows read as settings.
    // It only shows when something needs enabling, not for checks that could not be verified.
    const settingsTitleId = `alertZeroWorkerDependenciesTitle-${worker.id}`;
    return (
      <div
        css={css`
          margin-top: ${euiTheme.size.m};
          padding-top: ${euiTheme.size.s};
          border-top: ${euiTheme.border.thin};
        `}
        role={hasMissing ? 'group' : undefined}
        aria-labelledby={hasMissing ? settingsTitleId : undefined}
        data-test-subj={`alertZeroWorkerDependencies-${surface}-${worker.id}`}
      >
        {hasMissing ? (
          <EuiText
            size="xs"
            color="subdued"
            css={css`
              margin-bottom: ${euiTheme.size.xs};
            `}
          >
            <p id={settingsTitleId}>
              <strong>
                {isBlocked ? i18n.ONBOARDING_BLOCKED_TITLE : i18n.ONBOARDING_SETTINGS_TITLE}
              </strong>
            </p>
          </EuiText>
        ) : null}
        {rows}
      </div>
    );
  }

  return (
    <div
      css={css`
        margin-bottom: ${euiTheme.size.m};
      `}
      data-test-subj={`alertZeroWorkerDependencies-${surface}-${worker.id}`}
    >
      <EuiCallOut
        size="s"
        color={showWarning ? 'warning' : 'primary'}
        iconType={showWarning ? 'warning' : 'info'}
        title={
          isBlocked ? i18n.BLOCKED_TITLE : hasMissing ? i18n.MISSING_TITLE : i18n.UNKNOWN_TITLE
        }
      >
        {rows}
      </EuiCallOut>
    </div>
  );
};

export const WorkerDependenciesCallout: React.FC<Props> = (props) =>
  DEPENDENCIES_BY_WORKER[props.worker.id] ? (
    <ConfiguredWorkerDependenciesCallout {...props} />
  ) : null;
