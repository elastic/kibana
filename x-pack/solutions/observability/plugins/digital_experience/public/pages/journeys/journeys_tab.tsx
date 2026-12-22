/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { findLast, omit, pick } from 'lodash';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingChart,
  EuiPanel,
  EuiPortal,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import {
  encodeJourneyPath,
  JOURNEY_MAX_SESSION_EVENTS,
  JOURNEY_MAX_SESSIONS,
  JOURNEY_OTHER_NODE_ID,
  revealedJourneySteps,
  type ApplicationJourneyResponse,
  type ApplicationJourneySignalsResponse,
  type ApplicationJourneyStepsResponse,
  type JourneyNodeRef,
  type JourneySessionSteps,
  JOURNEY_FILTER_NAMES,
  type JourneyFilterName,
} from '../../../common/journeys';
import { APPLICATION_SOURCE } from '../../../common/application_source';
import { encodeSessionIds } from '../../../common/sessions';
import { PAGE_FILTER_NAMES } from '../../../common/overview_filters';
import {
  encodeOverviewFilters,
  OVERVIEW_FILTERS_PARAM_MAX_LENGTH,
} from '../../../common/overview_filters_param';
import type { FacetConfig, FacetValues } from '../../components/facet_controls';
import { FacetToolbar } from '../../components/tab_filter_toolbar';
import {
  JourneyChart,
  type JourneyElementEvent,
} from '../../components/journey_chart/journey_chart';
import { LoadErrorPrompt } from '../../components/load_error_prompt';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, JOURNEYS_EBT_ELEMENTS } from '../../ebt_constants';
import { useApiClient } from '../../hooks/use_api_client';
import { useApplicationData, type ApplicationRequest } from '../../hooks/use_application_data';
import { useApplicationLinks } from '../../hooks/use_application_links';
import { useEnvironment } from '../../hooks/use_environment';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { useTimeRange } from '../../hooks/use_time_range';
import { toTimeRangeQuery } from '../../utils/time_range_query';
import { useFormatters } from '../../hooks/use_formatters';
import { useLastTabOptions } from '../../hooks/use_last_environments';
import { useOverviewFilters } from '../../hooks/use_overview_filters';
import { useOverviewKuery } from '../../hooks/use_overview_search';
import {
  FILTER_EBT_ELEMENTS,
  FILTER_LABELS,
} from '../application_details/otel_overview/components/overview_filter_labels';
import { OverviewSearchBar } from '../application_details/otel_overview/components/overview_search_bar';
import { describeSessionSteps, JourneyConfigBar } from './journey_config_bar';
import { JourneyInsights } from './journey_insights';
import { JourneyStepFlyout, type SelectedJourneyNode } from './journey_step_flyout';
import {
  journeyColumnTitle,
  journeyNodeBadges,
  describeJourneyNode,
  JOURNEY_COMPARISON_LABELS,
  journeyChartLinksOf,
  journeyMoves,
  journeyNeighbors,
  toJourneyChart,
  type JourneyNeighbor,
} from './to_journey_chart';
import { useJourneyInsightsState } from './use_journey_insights_state';
import { useChartFullScreen } from './use_chart_full_screen';
import {
  journeySettingsQuery,
  useJourneyComparison,
  useJourneySettings,
  type JourneySettings,
} from './use_journey_settings';

const CHART_HEIGHT = 560;

const NO_NEIGHBORS: { before: JourneyNeighbor[]; after: JourneyNeighbor[] } = {
  before: [],
  after: [],
};

const FETCH_ERROR_TITLE = i18n.translate('xpack.digitalExperience.journeys.fetchErrorTitle', {
  defaultMessage: 'Could not load the journeys',
});

const SIGNALS_ERROR_TITLE = i18n.translate('xpack.digitalExperience.journeys.signalsErrorTitle', {
  defaultMessage: 'Could not load the badges and insights of this journey',
});

const WATCH_ERROR_TITLE = i18n.translate('xpack.digitalExperience.journeys.watchError', {
  defaultMessage: 'Could not open these sessions',
});

const WATCH_EMPTY_TITLE = i18n.translate('xpack.digitalExperience.journeys.watchEmpty', {
  defaultMessage: 'No sessions to watch',
});

const WATCH_EMPTY_TEXT = i18n.translate('xpack.digitalExperience.journeys.watchEmptyText', {
  defaultMessage: 'No session of the journey went this way. Load the journey again and retry.',
});

const isOtherNode = ({ id }: JourneyNodeRef) => id === JOURNEY_OTHER_NODE_ID;

const LOADING_LABEL = i18n.translate('xpack.digitalExperience.journeys.loading', {
  defaultMessage: 'Loading the journeys',
});

const PAGE_FILTERS_NOTE = i18n.translate('xpack.digitalExperience.journeys.pageFiltersNote', {
  defaultMessage:
    'The page filters of the Overview do not apply here: a journey follows every page of a session.',
});

const chartLabel = ({ direction, anchor }: JourneySettings): string => {
  if (!anchor) {
    return direction === 'startsWith'
      ? i18n.translate('xpack.digitalExperience.journeys.chartLabel.fromEntry', {
          defaultMessage: 'Where sessions went from their entry page',
        })
      : i18n.translate('xpack.digitalExperience.journeys.chartLabel.toExit', {
          defaultMessage: 'Where sessions came from to their exit page',
        });
  }
  return direction === 'startsWith'
    ? i18n.translate('xpack.digitalExperience.journeys.chartLabel.fromStep', {
        defaultMessage: 'Where sessions went after {step}',
        values: { step: anchor.key },
      })
    : i18n.translate('xpack.digitalExperience.journeys.chartLabel.toStep', {
        defaultMessage: 'Where sessions came from before {step}',
        values: { step: anchor.key },
      });
};

function EmptyJourney({ settings }: { settings: JourneySettings }) {
  const { anchor, sessionSteps } = settings;
  const length = describeSessionSteps(sessionSteps);
  return (
    <EuiEmptyPrompt
      data-test-subj="digitalExperienceJourneysEmpty"
      iconType="branch"
      title={
        <h2>
          {anchor
            ? i18n.translate('xpack.digitalExperience.journeys.empty.stepTitle', {
                defaultMessage: 'No sessions reached {step}',
                values: { step: anchor.key },
              })
            : i18n.translate('xpack.digitalExperience.journeys.empty.title', {
                defaultMessage: 'No page views in this time range',
              })}
        </h2>
      }
      body={
        <p>
          {length
            ? i18n.translate('xpack.digitalExperience.journeys.empty.sessionStepsBody', {
                defaultMessage:
                  'It only has sessions with {length}. Widen the session steps, the time range or the filters.',
                values: { length },
              })
            : anchor
              ? i18n.translate('xpack.digitalExperience.journeys.empty.stepBody', {
                  defaultMessage: 'Pick another step, or widen the time range or the filters.',
                })
              : i18n.translate('xpack.digitalExperience.journeys.empty.body', {
                  defaultMessage:
                    'Journeys are built from the page views that EDOT Browser records. Widen the time range or the filters.',
                })}
        </p>
      }
    />
  );
}

/** The Overview's filters on a session's device and app, which the journeys apply. */
const JOURNEY_FILTERS: FacetConfig<JourneyFilterName> = {
  prefix: 'digitalExperienceJourneys',
  buttonPrefix: 'digitalExperienceJourneysFilter',
  names: JOURNEY_FILTER_NAMES,
  pinned: JOURNEY_FILTER_NAMES,
  labels: pick(FILTER_LABELS, JOURNEY_FILTER_NAMES),
  elements: pick(FILTER_EBT_ELEMENTS, JOURNEY_FILTER_NAMES),
  actions: JOURNEYS_EBT_ELEMENTS,
};

/** Every journey filter unset, as a patch of the Overview's filters, which merges a patch. */
const NO_JOURNEY_FILTERS = Object.fromEntries(JOURNEY_FILTER_NAMES.map((name) => [name, []]));

const NARROWED_LABEL = i18n.translate('xpack.digitalExperience.journeys.narrowed.label', {
  defaultMessage: 'Sessions through',
});

/** The nodes the journey is narrowed to, each removable, and a button that removes them all. */
function NarrowedPath({
  through,
  labelOf,
  onChange,
}: {
  through: JourneyNodeRef[];
  labelOf: (node: JourneyNodeRef) => string;
  onChange: (through: JourneyNodeRef[]) => void;
}) {
  return (
    <EuiFlexGroup
      gutterSize="s"
      alignItems="center"
      wrap
      responsive={false}
      data-test-subj="digitalExperienceJourneysNarrowed"
    >
      <EuiFlexItem grow={false}>
        <EuiText size="xs">
          <strong>{NARROWED_LABEL}</strong>
        </EuiText>
      </EuiFlexItem>
      {[...through]
        .sort((a, b) => a.offset - b.offset)
        .map((node) => {
          const label = labelOf(node);
          return (
            <EuiFlexItem grow={false} key={node.offset} css={{ maxInlineSize: '100%' }}>
              <EuiBadge
                color="hollow"
                iconType="cross"
                iconSide="right"
                iconOnClick={() => onChange(through.filter(({ offset }) => offset !== node.offset))}
                iconOnClickAriaLabel={i18n.translate(
                  'xpack.digitalExperience.journeys.narrowed.remove',
                  { defaultMessage: 'Remove {label}', values: { label } }
                )}
                data-test-subj={`digitalExperienceJourneysNarrowed-${node.offset}`}
              >
                {label}
              </EuiBadge>
            </EuiFlexItem>
          );
        })}
      <EuiFlexItem grow={false}>
        <EuiButtonEmpty
          size="xs"
          onClick={() => onChange([])}
          data-test-subj="digitalExperienceJourneysNarrowedClear"
          {...getEbtProps({
            action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CLEAR_FILTERS,
            element: JOURNEYS_EBT_ELEMENTS.CLEAR_NARROWING,
          })}
        >
          {i18n.translate('xpack.digitalExperience.journeys.narrowed.clear', {
            defaultMessage: 'Show all sessions',
          })}
        </EuiButtonEmpty>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}

function JourneySummary({
  journey,
  sessionSteps,
  hasBadges,
  signalSessions,
}: {
  journey: ApplicationJourneyResponse;
  sessionSteps: JourneySessionSteps;
  /** Whether a node has a badge, which the summary then explains. */
  hasBadges: boolean;
  /** The sessions the badges were read from. */
  signalSessions?: number;
}) {
  const { formatNumber, formatDate } = useFormatters();
  const { sessions, matchingSessions, cappedSessions, sessionShare } = journey;
  const isSampled = matchingSessions > JOURNEY_MAX_SESSIONS || sessionShare !== undefined;
  const length = describeSessionSteps(sessionSteps);
  const summaryOf = () => {
    // Read from a slice of the sessions, the journey only estimates how many there are.
    if (sessionShare !== undefined) {
      return i18n.translate('xpack.digitalExperience.journeys.summary.sampledEstimate', {
        defaultMessage: 'Based on a sample of {sessions} of about {total} sessions.',
        values: { sessions: formatNumber(sessions), total: formatNumber(matchingSessions) },
      });
    }
    return isSampled
      ? i18n.translate('xpack.digitalExperience.journeys.summary.sampled', {
          defaultMessage: 'Based on a sample of {sessions} of {total} sessions.',
          values: { sessions: formatNumber(sessions), total: formatNumber(matchingSessions) },
        })
      : i18n.translate('xpack.digitalExperience.journeys.summary.all', {
          defaultMessage:
            'Based on {count, plural, one {{sessions} session} other {{sessions} sessions}}.',
          values: { count: sessions, sessions: formatNumber(sessions) },
        });
  };
  return (
    <EuiText size="xs" color="subdued" data-test-subj="digitalExperienceJourneysSummary">
      <p>
        {summaryOf()}
        {journey.comparison &&
          ` ${i18n.translate('xpack.digitalExperience.journeys.summary.comparison', {
            defaultMessage:
              'Compared with {when}, {range}: {count, plural, one {{sessions} session} other {{sessions} sessions}}, the arrows on the steps being the change in their share.',
            values: {
              when: JOURNEY_COMPARISON_LABELS[journey.comparison.comparison],
              range: `${formatDate(journey.comparison.start)} → ${formatDate(
                journey.comparison.end
              )}`,
              count: journey.comparison.sessions,
              sessions: formatNumber(journey.comparison.sessions),
            },
          })}`}
        {length &&
          ` ${i18n.translate('xpack.digitalExperience.journeys.summary.sessionSteps', {
            defaultMessage: 'Only sessions with {length}.',
            values: { length },
          })}`}
        {cappedSessions > 0 &&
          ` ${i18n.translate('xpack.digitalExperience.journeys.summary.capped', {
            defaultMessage:
              '{count, plural, one {{sessions} session has} other {{sessions} sessions have}} more than {max} page views past the step, so later steps can be missing.',
            values: {
              count: cappedSessions,
              sessions: formatNumber(cappedSessions),
              max: JOURNEY_MAX_SESSION_EVENTS,
            },
          })}`}
        {hasBadges &&
          signalSessions !== undefined &&
          ` ${i18n.translate('xpack.digitalExperience.journeys.summary.badges', {
            defaultMessage:
              'Badges mark the steps whose sessions hit JS errors, frustration or poor LCPs far more than the journey does, from a sample of {sessions} sessions.',
            values: { sessions: formatNumber(signalSessions) },
          })}`}
      </p>
    </EuiText>
  );
}

/**
 * Where an EDOT Browser application's sessions went after a step, or came from before it: the
 * paths of a sample of its sessions, drawn as a journey from the step.
 */
export function JourneysTab({ serviceName }: { serviceName: string }) {
  const { settings, setSettings } = useJourneySettings();
  const { isFullScreen, toggleFullScreen, panelProps: fullScreenPanelProps } = useChartFullScreen();
  const { compareTo, setCompareTo } = useJourneyComparison();
  const insightsState = useJourneyInsightsState();
  const { filters, setFilter, setFilters } = useOverviewFilters();
  const journeyFilters = useMemo(() => pick(filters, JOURNEY_FILTER_NAMES), [filters]);
  const applyFilters = useCallback(
    (next: FacetValues<JourneyFilterName>) => setFilters({ ...NO_JOURNEY_FILTERS, ...next }),
    [setFilters]
  );
  // The Overview's page filters stay in the URL for the way back, and count toward its length.
  const fitsInUrl = useCallback(
    (next: FacetValues<JourneyFilterName>) =>
      (encodeOverviewFilters({ ...filters, ...NO_JOURNEY_FILTERS, ...next })?.length ?? 0) <=
      OVERVIEW_FILTERS_PARAM_MAX_LENGTH,
    [filters]
  );
  const { kuery } = useOverviewKuery();
  const hasPageFilters = PAGE_FILTER_NAMES.some((name) => (filters[name] ?? []).length > 0);
  // A page filter would keep the views of its page only, so the journeys leave them out.
  const filtersParam = encodeOverviewFilters(omit(filters, PAGE_FILTER_NAMES));

  const stepsRequest = useCallback<ApplicationRequest<ApplicationJourneyStepsResponse>>(
    (apiClient, { signal, params: { path, query } }) =>
      apiClient.fetch('GET /internal/digital_experience/applications/{serviceName}/journey/steps', {
        signal,
        params: {
          path,
          query: {
            ...query,
            ...(filtersParam && { filters: filtersParam }),
            ...(kuery && { kuery }),
          },
        },
      }),
    [filtersParam, kuery]
  );
  const { direction, anchor, through, steps } = settings;
  const hasAnchor = anchor !== undefined;
  const [selected, setSelected] = useState<SelectedJourneyNode>();
  const journeyRequest = useCallback<ApplicationRequest<ApplicationJourneyResponse>>(
    (apiClient, { signal, params: { path, query } }) =>
      apiClient.fetch('GET /internal/digital_experience/applications/{serviceName}/journey', {
        signal,
        params: {
          path,
          query: {
            ...query,
            ...(filtersParam && { filters: filtersParam }),
            ...(kuery && { kuery }),
            ...journeySettingsQuery(settings),
            ...(compareTo && { compareTo }),
          },
        },
      }),
    [filtersParam, kuery, settings, compareTo]
  );
  // Its own request, so the chart never waits for what its badges call out.
  const signalsRequest = useCallback<ApplicationRequest<ApplicationJourneySignalsResponse>>(
    (apiClient, { signal, params: { path, query } }) =>
      apiClient.fetch(
        'GET /internal/digital_experience/applications/{serviceName}/journey/signals',
        {
          signal,
          params: {
            path,
            query: {
              ...query,
              ...(filtersParam && { filters: filtersParam }),
              ...(kuery && { kuery }),
              ...journeySettingsQuery(settings),
            },
          },
        }
      ),
    [filtersParam, kuery, settings]
  );
  const stepOptions = useApplicationData(serviceName, stepsRequest);
  const journey = useApplicationData(serviceName, journeyRequest);
  const signals = useApplicationData(serviceName, signalsRequest);
  const { formatKpiPercent } = useFormatters();
  const badges = useMemo(
    () => (signals.response ? journeyNodeBadges(signals.response, formatKpiPercent) : undefined),
    [signals.response, formatKpiPercent]
  );
  const pickers = useLastTabOptions(serviceName, stepOptions.response);
  const chart = useMemo(
    () =>
      journey.response
        ? toJourneyChart(
            journey.response,
            { direction, hasAnchor, steps },
            badges,
            formatKpiPercent
          )
        : undefined,
    [journey.response, direction, hasAnchor, steps, badges, formatKpiPercent]
  );
  const moves = useMemo(
    () =>
      journey.response ? journeyMoves(journey.response, direction, signals.response?.moves) : [],
    [journey.response, direction, signals.response]
  );

  const columnTitleOf = useCallback(
    (offset: number) => journeyColumnTitle(offset, { direction, hasAnchor }),
    [direction, hasAnchor]
  );
  const onNodeClick = useCallback(
    ({ node, column }: JourneyElementEvent) => {
      // The sessions that went on: the journey shows more of their steps.
      if (node.limit === 'continues') {
        const revealed = revealedJourneySteps(steps);
        if (revealed !== undefined) {
          setSettings({ steps: revealed });
        }
        return;
      }
      const index = chart?.columns.findIndex(({ id }) => id === column.id) ?? -1;
      const data = journey.response?.columns[index];
      if (data) {
        const { step, details } = data.nodes.find(({ id }) => id === node.id) ?? {};
        setSelected({ offset: data.offset, node, columnTitle: column.title, step, details });
      }
    },
    [chart, journey.response, steps, setSettings]
  );
  // A node of the journey by its card; a step of the insights the chart folds by the signals' details.
  const describeNode = useCallback(
    ({ offset, id }: JourneyNodeRef) =>
      describeJourneyNode(
        id,
        journey.response?.columns
          .find((column) => column.offset === offset)
          ?.nodes.find((candidate) => candidate.id === id)?.details ?? signals.response?.steps[id]
      ),
    [journey.response, signals.response]
  );
  const labelOf = useCallback(
    (node: JourneyNodeRef) => `${columnTitleOf(node.offset)}: ${describeNode(node).name}`,
    [columnTitleOf, describeNode]
  );
  // Nodes of the chart narrow the journey further, in place of what it had in their columns. The
  // server reads each node against the journey narrowed by those before it, so the nodes it has
  // keep their place, and a node of the other steps goes before the steps picked with it.
  const narrowedThrough = useCallback(
    (nodes: JourneyNodeRef[]): JourneyNodeRef[] => {
      const added = nodes.filter(
        (node) => !through.some(({ offset, id }) => offset === node.offset && id === node.id)
      );
      const offsets = new Set(added.map(({ offset }) => offset));
      return [
        ...through.filter(({ offset }) => !offsets.has(offset)),
        ...added.filter(isOtherNode),
        ...added.filter((node) => !isOtherNode(node)),
      ];
    },
    [through]
  );
  const narrowTo = useCallback(
    (nodes: JourneyNodeRef[]) => setSettings({ through: narrowedThrough(nodes) }),
    [narrowedThrough, setSettings]
  );

  // The sessions of a path are those of its last step in the journey narrowed through its other
  // nodes, the most troubled first, as the step's flyout lists them. What the other steps are is
  // judged on the chart's columns: a node of them narrows the journey before the steps of the path,
  // and is never the one asked for, as a journey narrowed to one step folds few steps, if any.
  const apiClient = useApiClient();
  const { timeRange } = useTimeRange();
  const { environment } = useEnvironment();
  const { application, notifications } = useKibanaServices();
  const { sessionsHref } = useApplicationLinks(serviceName, APPLICATION_SOURCE.otel);
  const watchPath = useCallback(
    async (nodes: JourneyNodeRef[]) => {
      const target = findLast(nodes, (node) => !isOtherNode(node)) ?? nodes[nodes.length - 1];
      try {
        const pathThrough = narrowedThrough(nodes.filter((node) => node !== target)).filter(
          ({ offset }) => offset !== target.offset
        );
        const { sessionIds } = await apiClient.fetch(
          'GET /internal/digital_experience/applications/{serviceName}/journey/step',
          {
            params: {
              path: { serviceName },
              query: {
                ...toTimeRangeQuery(timeRange, environment),
                ...(filtersParam && { filters: filtersParam }),
                ...(kuery && { kuery }),
                ...journeySettingsQuery({ ...settings, through: pathThrough }),
                node: encodeJourneyPath([target]),
              },
            },
          }
        );
        const encoded = encodeSessionIds(sessionIds);
        if (!encoded) {
          notifications.toasts.addWarning({ title: WATCH_EMPTY_TITLE, text: WATCH_EMPTY_TEXT });
          return;
        }
        await application.navigateToUrl(sessionsHref({ sessionIds: encoded }));
      } catch (error) {
        notifications.toasts.addDanger({
          title: WATCH_ERROR_TITLE,
          text: error instanceof Error ? error.message : String(error),
        });
      }
    },
    [
      narrowedThrough,
      apiClient,
      serviceName,
      timeRange,
      environment,
      filtersParam,
      kuery,
      settings,
      application,
      notifications,
      sessionsHref,
    ]
  );
  // The nodes of the insight row the pointer is on, drawn in the chart as if it were on their links.
  const [highlightedNodes, setHighlightedNodes] = useState<JourneyNodeRef[]>();
  const highlightedLinks = useMemo(
    () =>
      highlightedNodes && journey.response
        ? journeyChartLinksOf(journey.response, highlightedNodes)
        : undefined,
    [highlightedNodes, journey.response]
  );

  const { refresh: refreshSteps } = stepOptions;
  const { refresh: refreshJourney } = journey;
  const { refresh: refreshSignals } = signals;
  const onRefresh = useCallback(() => {
    refreshSteps();
    refreshJourney();
    refreshSignals();
  }, [refreshSteps, refreshJourney, refreshSignals]);

  const renderBody = () => {
    if (journey.error) {
      return (
        <LoadErrorPrompt
          data-test-subj="digitalExperienceJourneysError"
          retryDataTestSubj="digitalExperienceJourneysRetry"
          retryEbtElement={JOURNEYS_EBT_ELEMENTS.RETRY}
          title={FETCH_ERROR_TITLE}
          error={journey.error}
          onRetry={onRefresh}
        />
      );
    }
    if (!journey.response || !chart) {
      return (
        <EuiFlexGroup
          justifyContent="center"
          alignItems="center"
          css={{ blockSize: CHART_HEIGHT }}
          data-test-subj="digitalExperienceJourneysLoading"
        >
          <EuiLoadingChart size="xl" aria-label={LOADING_LABEL} />
        </EuiFlexGroup>
      );
    }
    if (journey.response.sessions === 0) {
      return <EmptyJourney settings={settings} />;
    }
    return (
      <>
        <JourneySummary
          journey={journey.response}
          sessionSteps={settings.sessionSteps}
          hasBadges={Boolean(badges && [...badges.values()].some((list) => list.length > 0))}
          signalSessions={signals.response?.sessions}
        />
        <EuiSpacer size="s" />
        {/* In full screen, the chart takes what the panel has left under its settings. */}
        <div css={isFullScreen ? { flex: 1, minBlockSize: 0 } : undefined}>
          <JourneyChart
            columns={chart.columns}
            links={chart.links}
            height={isFullScreen ? '100%' : CHART_HEIGHT}
            isFullScreen={isFullScreen}
            onToggleFullScreen={toggleFullScreen}
            onNodeClick={onNodeClick}
            highlightedLinks={highlightedLinks}
            nodePaths={chart.nodePaths}
            aria-label={chartLabel(settings)}
            data-test-subj="digitalExperienceJourneysChart"
          />
        </div>
      </>
    );
  };

  const chartPanel = (
    <EuiPanel
      paddingSize="m"
      {...fullScreenPanelProps}
      data-test-subj="digitalExperienceJourneysChartPanel"
    >
      {/* A block of its own, so that in full screen only the chart grows. */}
      <div>
        <JourneyConfigBar
          settings={settings}
          stepOptions={stepOptions.response?.steps}
          areStepSessionsEstimated={stepOptions.response?.sessionShare !== undefined}
          isLoadingSteps={stepOptions.isLoading}
          onChange={setSettings}
          compareTo={compareTo}
          onCompareChange={setCompareTo}
        />
        {hasPageFilters && (
          <>
            <EuiSpacer size="s" />
            <EuiText
              size="xs"
              color="subdued"
              data-test-subj="digitalExperienceJourneysPageFiltersNote"
            >
              {PAGE_FILTERS_NOTE}
            </EuiText>
          </>
        )}
        {through.length > 0 && (
          <>
            <EuiSpacer size="s" />
            <NarrowedPath
              through={through}
              labelOf={labelOf}
              onChange={(next) => setSettings({ through: next })}
            />
          </>
        )}
        <EuiSpacer size="m" />
      </div>
      {renderBody()}
    </EuiPanel>
  );

  return (
    <>
      <EuiSpacer size="m" />
      <FacetToolbar<JourneyFilterName>
        tab="journeys"
        config={JOURNEY_FILTERS}
        filters={journeyFilters}
        options={stepOptions.error ? undefined : pickers?.filterOptions}
        environments={pickers?.environments}
        isLoading={journey.isLoading || stepOptions.isLoading}
        onRefresh={onRefresh}
        leading={
          <EuiFlexItem grow css={{ minInlineSize: 300 }}>
            <OverviewSearchBar onRefresh={onRefresh} />
          </EuiFlexItem>
        }
        setFilter={setFilter}
        onClear={() => applyFilters({})}
        onApply={applyFilters}
        isValid={fitsInUrl}
      />
      <EuiSpacer size="m" />
      {/* In full screen the panel is drawn over the whole page, from outside the app's layers. */}
      {isFullScreen ? <EuiPortal>{chartPanel}</EuiPortal> : chartPanel}
      {signals.error && journey.response && journey.response.sessions > 0 && (
        <>
          <EuiSpacer size="m" />
          <EuiPanel hasBorder paddingSize="m">
            <LoadErrorPrompt
              data-test-subj="digitalExperienceJourneysSignalsError"
              retryDataTestSubj="digitalExperienceJourneysSignalsRetry"
              retryEbtElement={JOURNEYS_EBT_ELEMENTS.SIGNALS_RETRY}
              title={SIGNALS_ERROR_TITLE}
              error={signals.error}
              onRetry={refreshSignals}
              headingLevel="h3"
            />
          </EuiPanel>
        </>
      )}
      {journey.response && journey.response.sessions > 0 && (
        <>
          <EuiSpacer size="m" />
          <JourneyInsights
            problemPaths={signals.response?.problemPaths}
            baseline={signals.response?.baseline}
            comparison={journey.response.comparison?.comparison}
            isLoadingSignals={signals.isLoading && !signals.response}
            moves={moves}
            direction={direction}
            tab={insightsState.tab}
            onTabChange={insightsState.setTab}
            movesView={insightsState.moves}
            onMovesViewChange={insightsState.setMoves}
            columnTitleOf={columnTitleOf}
            describe={describeNode}
            fileName={`${serviceName}-journey-transitions`}
            onNarrow={narrowTo}
            onWatch={watchPath}
            onHighlight={setHighlightedNodes}
          />
        </>
      )}
      {selected && (
        <JourneyStepFlyout
          serviceName={serviceName}
          source={APPLICATION_SOURCE.otel}
          selected={selected}
          settings={settings}
          filtersParam={filtersParam}
          kuery={kuery}
          onNarrow={
            through.some(({ offset, id }) => offset === selected.offset && id === selected.node.id)
              ? undefined
              : () => {
                  narrowTo([{ offset: selected.offset, id: selected.node.id }]);
                  setSelected(undefined);
                }
          }
          baseline={signals.response?.baseline}
          neighbors={
            journey.response
              ? journeyNeighbors(journey.response, {
                  offset: selected.offset,
                  id: selected.node.id,
                })
              : NO_NEIGHBORS
          }
          describe={describeNode}
          onNarrowTo={(nodes) => {
            narrowTo(nodes);
            setSelected(undefined);
          }}
          onClose={() => setSelected(undefined)}
        />
      )}
    </>
  );
}
