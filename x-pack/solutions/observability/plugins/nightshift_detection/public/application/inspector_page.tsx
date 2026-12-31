/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPageTemplate,
  EuiPopover,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import type { HttpStart } from '@kbn/core/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import { i18n } from '@kbn/i18n';
import { KbnInfoCallout } from '@kbn/ui-callout';
import {
  createHttpServiceAccountsApi,
  ensureNightshiftServiceAccount,
} from '@kbn/nightshift-shared';
import { DETECTION_ENGINE_API_PATH } from '../../common/constants';
import { JUDGE_CASE_REPLAY_PATH } from '../../common/judge_case_replay';
import type {
  SequentialTriageReplayResponse,
  TriagerReplayResponse,
} from '../../common/triager_replay';
import { TRIAGER_REPLAY_PATH } from '../../common/triager_replay';
import type { JudgeCaseReplayResponse } from '../../common/judge_case_replay';
import type { ReconcileRulesResponse } from '../../common/reconcile';
import type { DetectionEngineEnableBody } from '../../common/service_account';
import type { TickResult } from '../../common/tick';
import type { ActionOutcome, ActionResult } from './result_card';
import { ResultCard } from './result_card';
import { HealthBadge } from './runs/health_badge';
import { RunsPanel } from './runs/runs_panel';
import { useEngineRuns } from './runs/use_engine_runs';
import type { DiscoverLinks } from './signals_in_discover';
import { SignalsPanel } from './signals/signals_panel';
import { useLiveSignals } from './signals/use_live_signals';

/** One thing the inspector can do; `run` returns the response tagged with the view that shows it. */
interface EngineAction {
  id: string;
  label: string;
  run: (http: HttpStart, signal?: AbortSignal) => Promise<ActionOutcome>;
}

function getEngineActions({ isServerless }: { isServerless: boolean }): EngineAction[] {
  return [
    {
      id: 'service_account_status',
      label: i18n.translate('xpack.nightshiftDetection.inspector.serviceAccountStatusButtonLabel', {
        defaultMessage: 'Service account status',
      }),
      run: async (http) => ({
        view: 'raw',
        response: await http.get(`${DETECTION_ENGINE_API_PATH}/service_account`),
      }),
    },
    {
      id: 'set_up_space',
      label: i18n.translate('xpack.nightshiftDetection.inspector.setUpSpaceButtonLabel', {
        defaultMessage: 'Set up this space',
      }),
      run: async (http) => ({ view: 'raw', response: await setUpSpace({ http, isServerless }) }),
    },
    {
      id: 'tick',
      label: i18n.translate('xpack.nightshiftDetection.inspector.tickButtonLabel', {
        defaultMessage: 'Tick',
      }),
      run: (http) => tick({ http, skipBacklog: false }),
    },
    {
      id: 'tick_skip_backlog',
      label: i18n.translate('xpack.nightshiftDetection.inspector.skipBacklogButtonLabel', {
        defaultMessage: 'Tick, skip backlog',
      }),
      run: (http) => tick({ http, skipBacklog: true }),
    },
    {
      id: 'reconcile',
      label: i18n.translate('xpack.nightshiftDetection.inspector.reconcileRulesButtonLabel', {
        defaultMessage: 'Reconcile rules',
      }),
      run: async (http) => ({
        view: 'reconcile',
        response: await http.post<ReconcileRulesResponse>(
          `${DETECTION_ENGINE_API_PATH}/_reconcile`
        ),
      }),
    },
  ];
}

function getTriageActions(): EngineAction[] {
  return [
    {
      id: 'cases',
      label: i18n.translate('xpack.nightshiftDetection.inspector.casesButtonLabel', {
        defaultMessage: 'Inspect detection cases',
      }),
      run: async (http) => ({
        view: 'cases',
        response: await http.post<JudgeCaseReplayResponse>(JUDGE_CASE_REPLAY_PATH),
      }),
    },
    {
      // This action can call the triager.
      id: 'triager',
      label: i18n.translate('xpack.nightshiftDetection.inspector.triageNewestSignalsButtonLabel', {
        defaultMessage: 'Run batch triage',
      }),
      run: async (http) => ({
        view: 'raw',
        response: await http.post<TriagerReplayResponse>(TRIAGER_REPLAY_PATH, {
          body: JSON.stringify({ sequential: false }),
        }),
      }),
    },
    {
      id: 'sequentialTriage',
      label: i18n.translate('xpack.nightshiftDetection.inspector.sequentialTriageButtonLabel', {
        defaultMessage: 'Run sequential triage (dry run)',
      }),
      run: async (http, signal) => ({
        view: 'sequentialTriage',
        response: await http.post<SequentialTriageReplayResponse>(TRIAGER_REPLAY_PATH, {
          body: JSON.stringify({ sequential: true }),
          signal,
        }),
      }),
    },
  ];
}

async function tick({
  http,
  skipBacklog,
}: {
  http: HttpStart;
  skipBacklog: boolean;
}): Promise<ActionOutcome> {
  const response = await http.post<TickResult>(`${DETECTION_ENGINE_API_PATH}/_tick`, {
    body: JSON.stringify({ skip_backlog: skipBacklog }),
  });
  return { view: 'tick', response };
}

/**
 * Finds or creates the deployment's detection service account as the current user, then binds
 * this space to it, the same steps the Scout setup takes. The account's role must already exist.
 */
async function setUpSpace({
  http,
  isServerless,
}: {
  http: HttpStart;
  isServerless: boolean;
}): Promise<unknown> {
  const serviceAccountId = await ensureNightshiftServiceAccount(
    createHttpServiceAccountsApi({
      request: (path, { method, query, body, version }) =>
        http.fetch(path, { method, query, body, version }),
      getStatus: (error) =>
        typeof error === 'object' &&
        error !== null &&
        'response' in error &&
        error.response instanceof Response
          ? error.response.status
          : undefined,
    }),
    { kind: 'detection', isServerless }
  );
  const body: DetectionEngineEnableBody = { serviceAccountId };
  return http.post(`${DETECTION_ENGINE_API_PATH}/service_account/_enable`, {
    body: JSON.stringify(body),
  });
}

/** The route's own error body when it sent one, so setup and busy errors read as the engine says. */
function toErrorResponse(error: unknown): unknown {
  if (typeof error === 'object' && error !== null && 'body' in error && error.body !== undefined) {
    return error.body;
  }
  return { message: error instanceof Error ? error.message : String(error) };
}

interface InspectorPageProps {
  http: HttpStart;
  isServerless: boolean;
  data: DataPublicPluginStart;
  /** The active space, whose signals the page lists. */
  spaceId: string;
  /** Absent when Discover can't be linked to. */
  discoverLinks?: DiscoverLinks;
}

/** The engine inspector: calls the engine's routes in the current space and shows what they return. */
export function InspectorPage({
  http,
  isServerless,
  data,
  spaceId,
  discoverLinks,
}: InspectorPageProps) {
  const engineActions = getEngineActions({ isServerless });
  const triageActions = getTriageActions();
  const triageMenuLabel = i18n.translate('xpack.nightshiftDetection.inspector.triageMenuLabel', {
    defaultMessage: 'Triage',
  });
  const [isTriageOpen, setTriageOpen] = useState(false);
  const [runningActionId, setRunningActionId] = useState<string | null>(null);
  const [dryRunController, setDryRunController] = useState<AbortController>();
  const [results, setResults] = useState<ActionResult[]>([]);
  const [isLive, setIsLive] = useState(true);
  const liveSignals = useLiveSignals({ data, spaceId, isLive });
  const engineRuns = useEngineRuns({ http, isLive });

  useEffect(() => () => dryRunController?.abort(), [dryRunController]);

  const handleRunAction = async (action: EngineAction) => {
    setRunningActionId(action.id);
    const controller = action.id === 'sequentialTriage' ? new AbortController() : undefined;
    if (controller) setDryRunController(controller);
    const startedAt = new Date();
    const record = (ok: boolean, outcome: ActionOutcome) =>
      setResults((previous) => [
        {
          key: startedAt.getTime(),
          label: action.label,
          startedAt: startedAt.toISOString(),
          durationMs: Date.now() - startedAt.getTime(),
          ok,
          outcome,
        },
        ...previous,
      ]);

    try {
      record(true, await action.run(http, controller?.signal));
      // A tick may have written signals; show them without waiting for the next read.
      liveSignals.refresh();
    } catch (error) {
      if (!controller?.signal.aborted) {
        record(false, { view: 'raw', response: toErrorResponse(error) });
      }
    } finally {
      // A tick that fails still writes a failed run, the one most worth reading.
      engineRuns.refresh();
      setDryRunController(undefined);
      setRunningActionId(null);
    }
  };

  return (
    <EuiPageTemplate data-test-subj="nightshiftDetectionInspector" restrictWidth={false}>
      <EuiPageTemplate.Header
        pageTitle={i18n.translate('xpack.nightshiftDetection.inspector.pageTitle', {
          defaultMessage: 'Detection engine inspector',
        })}
        rightSideItems={[
          <HealthBadge key="health" health={engineRuns.health} error={engineRuns.healthError} />,
          ...(discoverLinks
            ? [
                <EuiButtonEmpty
                  key="signals"
                  iconType="discoverApp"
                  href={discoverLinks.getSignalsHref({ from: 'now-24h', to: 'now' })}
                  data-test-subj="nightshiftDetectionInspectorSignalsLink"
                >
                  {i18n.translate('xpack.nightshiftDetection.inspector.openSignalsLinkText', {
                    defaultMessage: 'Signals of the last 24 hours in Discover',
                  })}
                </EuiButtonEmpty>,
              ]
            : []),
        ]}
      />
      <EuiPageTemplate.Section>
        <KbnInfoCallout
          size="s"
          title={i18n.translate('xpack.nightshiftDetection.inspector.developerCalloutTitle', {
            defaultMessage:
              'Ticks and reconciliations run as the detection service account for this space.',
          })}
        />
        <EuiSpacer />
        <EuiFlexGroup gutterSize="s" wrap responsive={false}>
          {engineActions.map((action) => (
            <EuiFlexItem grow={false} key={action.id}>
              <EuiButton
                data-test-subj={`nightshiftDetectionInspectorAction-${action.id}`}
                isLoading={runningActionId === action.id}
                isDisabled={runningActionId !== null}
                onClick={() => handleRunAction(action)}
              >
                {action.label}
              </EuiButton>
            </EuiFlexItem>
          ))}
          <EuiFlexItem grow={false}>
            <EuiPopover
              aria-label={triageMenuLabel}
              isOpen={isTriageOpen}
              closePopover={() => setTriageOpen(false)}
              panelPaddingSize="none"
              button={
                <EuiButton
                  data-test-subj="nightshiftDetectionInspectorTriageMenu"
                  iconType="chevronSingleDown"
                  iconSide="right"
                  isLoading={triageActions.some(({ id }) => id === runningActionId)}
                  isDisabled={runningActionId !== null}
                  onClick={() => setTriageOpen((open) => !open)}
                >
                  {triageMenuLabel}
                </EuiButton>
              }
            >
              <EuiContextMenuPanel
                items={triageActions.map((action) => (
                  <EuiContextMenuItem
                    key={action.id}
                    data-test-subj={`nightshiftDetectionInspectorAction-${action.id}`}
                    onClick={() => {
                      setTriageOpen(false);
                      void handleRunAction(action);
                    }}
                  >
                    {action.label}
                  </EuiContextMenuItem>
                ))}
              />
            </EuiPopover>
          </EuiFlexItem>
          {dryRunController && (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                data-test-subj="nightshiftDetectionInspectorCancelDryRun"
                onClick={() => dryRunController.abort()}
              >
                {i18n.translate('xpack.nightshiftDetection.inspector.cancelSequentialDryRun', {
                  defaultMessage: 'Cancel dry run',
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
        <EuiSpacer />
        <RunsPanel engineRuns={engineRuns} />
        <EuiSpacer />
        <SignalsPanel
          live={liveSignals}
          isLive={isLive}
          onLiveChange={setIsLive}
          discoverLinks={discoverLinks}
        />
        <EuiSpacer />
        {results.length === 0 ? (
          <EuiText color="subdued" size="s">
            <p>
              {i18n.translate('xpack.nightshiftDetection.inspector.noResultsDescription', {
                defaultMessage: 'Nothing run yet in this session.',
              })}
            </p>
          </EuiText>
        ) : (
          results.map((result) => (
            <React.Fragment key={result.key}>
              <ResultCard result={result} getSignalsHref={discoverLinks?.getSignalsHref} />
              <EuiSpacer size="m" />
            </React.Fragment>
          ))
        )}
      </EuiPageTemplate.Section>
    </EuiPageTemplate>
  );
}
