/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, type ReactNode } from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGrid,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiIcon,
  EuiLink,
  EuiLoadingChart,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTextColor,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import {
  encodeJourneyPath,
  outstandingJourneySignals,
  type ApplicationJourneyStepResponse,
  type JourneyNodeRef,
  type JourneySignalKind,
  type JourneySignalShares,
  type JourneyStepDetails,
  type JourneyStepEvidence,
} from '../../../common/journeys';
import { type JourneyStep } from '../../../common/analysis/step';
import { encodeSessionIds } from '../../../common/sessions';
import type { ApplicationSource } from '../../../common/types/applications';
import { ShareBar, ShareValue } from '../../components/bar_list';
import { getJourneyKind, getJourneyKindColor } from '../../components/journey_chart/journey_colors';
import type { JourneyNode } from '../../components/journey_chart/journey_layout';
import { LoadErrorPrompt } from '../../components/load_error_prompt';
import { WebVitalValue } from '../../components/web_vital_badges';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, JOURNEYS_EBT_ELEMENTS } from '../../ebt_constants';
import { useApplicationData, type ApplicationRequest } from '../../hooks/use_application_data';
import { useApplicationLinks } from '../../hooks/use_application_links';
import { useFormatters } from '../../hooks/use_formatters';
import { frustrationFilterRt } from '../../utils/sessions_list_query';
import { formatVital } from '../../utils/web_vitals';
import { JourneyStepChip } from './journey_step_chip';
import type { JourneyNeighbor, JourneyNodeDescription } from './to_journey_chart';
import { journeySettingsQuery, type JourneySettings } from './use_journey_settings';

/** The node the flyout is about: where it is, and what the chart shows of it. */
export interface SelectedJourneyNode {
  offset: number;
  node: JourneyNode;
  columnTitle: string;
  /** The node's step, unset for a boundary or the node of the other steps. */
  step?: JourneyStep;
  /** For a click or action step: where it happened, and on what. */
  details?: JourneyStepDetails;
}

/** What the evidence of a node is about: its step, or the step next to its boundary. */
const DESCRIPTIONS: Record<'step' | 'exit' | 'entry', string> = {
  step: i18n.translate('xpack.digitalExperience.journeys.step.description', {
    defaultMessage:
      'What the sessions ran into while on this step, until they went on to the next one.',
  }),
  exit: i18n.translate('xpack.digitalExperience.journeys.step.exitDescription', {
    defaultMessage:
      'What the sessions that ended here ran into on their last step, next to the sessions that went on from the same column.',
  }),
  entry: i18n.translate('xpack.digitalExperience.journeys.step.entryDescription', {
    defaultMessage:
      'What the sessions that started here ran into on their first step, next to the sessions that came to it from another step.',
  }),
};

/** Whom a node's sessions are compared with, in words. */
const COMPARED_WITH: Record<'exit' | 'entry' | 'journey', string> = {
  exit: i18n.translate('xpack.digitalExperience.journeys.step.comparedWithWentOn', {
    defaultMessage: 'the sessions that went on',
  }),
  entry: i18n.translate('xpack.digitalExperience.journeys.step.comparedWithCameFrom', {
    defaultMessage: 'the sessions that came from a step',
  }),
  journey: i18n.translate('xpack.digitalExperience.journeys.step.comparedWithJourney', {
    defaultMessage: 'the journey',
  }),
};

const SIGNAL_LABELS: Record<JourneySignalKind, string> = {
  jsErrors: i18n.translate('xpack.digitalExperience.journeys.step.jsErrors', {
    defaultMessage: 'Hit a JS error',
  }),
  failedRequests: i18n.translate('xpack.digitalExperience.journeys.step.failedRequests', {
    defaultMessage: 'Hit a failed request',
  }),
  frustration: i18n.translate('xpack.digitalExperience.journeys.step.frustration', {
    defaultMessage: 'Rage, dead or error clicks',
  }),
  poorLcp: i18n.translate('xpack.digitalExperience.journeys.step.poorLcp', {
    defaultMessage: 'Poor LCP',
  }),
};

const SIGNAL_ICONS: Record<JourneySignalKind, string> = {
  jsErrors: 'bug',
  failedRequests: 'globe',
  frustration: 'faceSad',
  poorLcp: 'clock',
};

const NO_RESPONSE = i18n.translate('xpack.digitalExperience.journeys.step.noResponse', {
  defaultMessage: 'no response',
});

const shareOf = (count: number, total: number) => (total > 0 ? count / total : 0);

/** The shares of a step's sessions that hit each signal; a poor LCP of those that measured one. */
const sharesOf = (evidence: JourneyStepEvidence): JourneySignalShares => ({
  jsErrors: shareOf(evidence.jsErrorSessions, evidence.sessions),
  failedRequests: shareOf(evidence.failedRequestSessions, evidence.sessions),
  frustration: shareOf(evidence.frustratedSessions, evidence.sessions),
  poorLcp: shareOf(evidence.poorLcpSessions, evidence.lcpSessions),
});

/** What a node's sessions are compared with: those next to its boundary, or the journey. */
interface Comparison {
  label: string;
  shares: JourneySignalShares;
  /** Of the sessions next to the boundary, whose vitals can be compared too. */
  evidence?: JourneyStepEvidence;
}

const comparisonOf = (
  boundary: JourneyNode['boundary'],
  continued: JourneyStepEvidence | undefined,
  baseline: JourneySignalShares | undefined
): Comparison | undefined => {
  // Narrowed to the boundary's own sessions, none went on or came from a step to compare with.
  if (boundary && continued && continued.sessions > 0) {
    return { label: COMPARED_WITH[boundary], shares: sharesOf(continued), evidence: continued };
  }
  return baseline ? { label: COMPARED_WITH.journey, shares: baseline } : undefined;
};

/** One number of what a step's sessions ran into, what it is compared with, and what to do. */
function SignalTile({
  iconType,
  label,
  value,
  isOutstanding = false,
  detail,
  comparison,
  action,
  'data-test-subj': dataTestSubj,
}: {
  iconType: string;
  label: string;
  value: ReactNode;
  isOutstanding?: boolean;
  detail?: string;
  comparison?: ReactNode;
  action?: ReactNode;
  'data-test-subj': string;
}) {
  return (
    <EuiPanel
      hasBorder
      paddingSize="m"
      color={isOutstanding ? 'danger' : 'plain'}
      css={{ height: '100%' }}
      data-test-subj={dataTestSubj}
    >
      <EuiFlexGroup direction="column" gutterSize="xs" css={{ height: '100%' }}>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
            <EuiIcon type={iconType} size="s" color="subdued" aria-hidden={true} />
            <EuiText size="xs" color="subdued">
              <span>{label}</span>
            </EuiText>
          </EuiFlexGroup>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiTitle size="m">
            <p>{isOutstanding ? <EuiTextColor color="danger">{value}</EuiTextColor> : value}</p>
          </EuiTitle>
        </EuiFlexItem>
        {detail && (
          <EuiFlexItem grow={false}>
            <EuiText size="xs">{detail}</EuiText>
          </EuiFlexItem>
        )}
        {comparison && (
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued">
              {comparison}
            </EuiText>
          </EuiFlexItem>
        )}
        {action && (
          <EuiFlexItem grow={false} css={{ marginTop: 'auto', alignSelf: 'flex-start' }}>
            {action}
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    </EuiPanel>
  );
}

/** A section of the flyout: a titled panel, with what to do about it under it. */
function EvidencePanel({
  iconType,
  title,
  footer,
  children,
  'data-test-subj': dataTestSubj,
}: {
  iconType: string;
  title: string;
  footer?: ReactNode;
  children: ReactNode;
  'data-test-subj': string;
}) {
  return (
    <EuiPanel hasBorder paddingSize="m" css={{ height: '100%' }} data-test-subj={dataTestSubj}>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiIcon type={iconType} aria-hidden={true} />
        <EuiTitle size="xxs">
          <h3>{title}</h3>
        </EuiTitle>
      </EuiFlexGroup>
      <EuiSpacer size="m" />
      {children}
      {footer && (
        <>
          <EuiSpacer size="m" />
          {footer}
        </>
      )}
    </EuiPanel>
  );
}

/** Ranked rows, a gap between each. */
function RankedList({ children }: { children: ReactNode }) {
  const { euiTheme } = useEuiTheme();
  return (
    <ul css={{ display: 'flex', flexDirection: 'column', gap: euiTheme.size.m }}>{children}</ul>
  );
}

/** A ranked row: its name, its sessions and their share, a bar, and a button to watch them. */
function RankedRow({
  label,
  title,
  sessions,
  total,
  watchHref,
  watchLabel,
  watchEbtElement,
  'data-test-subj': dataTestSubj,
}: {
  label: ReactNode;
  title: string;
  sessions: number;
  total: number;
  watchHref?: string;
  watchLabel: string;
  watchEbtElement: string;
  'data-test-subj': string;
}) {
  return (
    <li data-test-subj={dataTestSubj}>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem css={{ minWidth: 0 }}>
          <EuiText size="s" className="eui-textTruncate" title={title}>
            {label}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <ShareValue value={sessions} total={total} wholePercent />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiToolTip content={watchLabel} disableScreenReaderOutput>
            <EuiButtonIcon
              iconType="play"
              display="empty"
              size="xs"
              href={watchHref}
              isDisabled={!watchHref}
              aria-label={watchLabel}
              data-test-subj={`${dataTestSubj}Watch`}
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_SESSIONS,
                element: watchEbtElement,
              })}
            />
          </EuiToolTip>
        </EuiFlexItem>
      </EuiFlexGroup>
      <ShareBar value={sessions} total={total} label={title} color="danger" />
    </li>
  );
}

const watchLabelOf = (count: number) =>
  i18n.translate('xpack.digitalExperience.journeys.step.watchSessions', {
    defaultMessage: 'Watch {count, plural, one {# session} other {# sessions}}',
    values: { count },
  });

/** The steps sessions came to the node from, or went on to, each narrowing the journey to them. */
function NeighborList({
  neighbors,
  total,
  describe,
  onSelect,
  'data-test-subj': dataTestSubj,
}: {
  neighbors: JourneyNeighbor[];
  total: number;
  describe: (node: JourneyNodeRef) => JourneyNodeDescription;
  onSelect: (neighbor: JourneyNodeRef) => void;
  'data-test-subj': string;
}) {
  const theme = useEuiTheme();
  return (
    <EuiFlexGroup direction="column" gutterSize="xs" data-test-subj={dataTestSubj}>
      {neighbors.map(({ node, sessions }) => {
        const description = describe(node);
        return (
          <EuiPanel
            key={`${node.offset}:${node.id}`}
            paddingSize="s"
            hasShadow={false}
            hasBorder
            onClick={() => onSelect(node)}
            aria-label={i18n.translate('xpack.digitalExperience.journeys.step.narrowToNeighbor', {
              defaultMessage: 'Narrow the journey to the sessions through {step}',
              values: { step: description.name },
            })}
            data-test-subj={`${dataTestSubj}Item`}
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
              element: JOURNEYS_EBT_ELEMENTS.STEP_NEIGHBOR,
            })}
          >
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
              <EuiFlexItem css={{ minWidth: 0 }}>
                <div>
                  <JourneyStepChip
                    description={description}
                    data-test-subj="digitalExperienceJourneyStepNeighbor"
                  />
                </div>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <ShareValue value={sessions} total={total} wholePercent />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiIcon type="filter" size="s" color="subdued" aria-hidden={true} />
              </EuiFlexItem>
            </EuiFlexGroup>
            <EuiSpacer size="xs" />
            <ShareBar
              value={sessions}
              total={total}
              label={description.name}
              color={getJourneyKindColor(description.kind, theme)}
            />
          </EuiPanel>
        );
      })}
    </EuiFlexGroup>
  );
}

/**
 * What the sessions of a node of a journey ran into on its step, to investigate it: JS errors,
 * frustration and web vitals next to the journey's (or, for the sessions that ended or started
 * there, next to those that went on or came from a step), the errors and elements behind them, and
 * where the sessions came from and went on to. Every finding opens its sessions, and every
 * neighbor narrows the journey to the sessions that went that way.
 */
export function JourneyStepFlyout({
  serviceName,
  source,
  selected,
  settings,
  filtersParam,
  kuery,
  baseline,
  neighbors,
  describe,
  onNarrow,
  onNarrowTo,
  onClose,
}: {
  serviceName: string;
  source: ApplicationSource;
  selected: SelectedJourneyNode;
  settings: JourneySettings;
  /** The journey's filters, as its route takes them. */
  filtersParam?: string;
  kuery?: string;
  /** The journey's shares, to tell what stands out on a step; unset while they load. */
  baseline?: JourneySignalShares;
  /** The nodes the chart links to the node, in the columns before and after it. */
  neighbors: { before: JourneyNeighbor[]; after: JourneyNeighbor[] };
  /** A node in words, whether or not the journey's columns show it. */
  describe: (node: JourneyNodeRef) => JourneyNodeDescription;
  /** Narrows the journey to the node's sessions; unset when it already is. */
  onNarrow?: () => void;
  /** Narrows the journey to the sessions through these nodes, in place of what it had there. */
  onNarrowTo: (nodes: JourneyNodeRef[]) => void;
  onClose: () => void;
}) {
  const theme = useEuiTheme();
  const titleId = useGeneratedHtmlId({ prefix: 'journeyStep' });
  const { formatNumber, formatKpiPercent } = useFormatters();
  const { sessionsHref, pageErrorsHref, networkHref } = useApplicationLinks(serviceName, source);
  const { offset, node, columnTitle, step, details } = selected;
  // A click's or an action's errors are those of the page it happened on the most.
  const page = step?.type === 'page' ? step.key : details?.page;
  // A named click shows its selector too, which says which element it is.
  const clickSelector = step?.type === 'click' && node.label !== step.key ? step.key : undefined;

  const request = useCallback<ApplicationRequest<ApplicationJourneyStepResponse>>(
    (apiClient, { signal, params: { path, query } }) =>
      apiClient.fetch('GET /internal/digital_experience/applications/{serviceName}/journey/step', {
        signal,
        params: {
          path,
          query: {
            ...query,
            ...(filtersParam && { filters: filtersParam }),
            ...(kuery && { kuery }),
            ...journeySettingsQuery(settings),
            node: encodeJourneyPath([{ offset, id: node.id }]),
          },
        },
      }),
    [filtersParam, kuery, settings, offset, node.id]
  );
  const { response, error, refresh } = useApplicationData(serviceName, request);

  const watchHrefOf = useCallback(
    (ids: string[]) => {
      const encoded = encodeSessionIds(ids);
      return encoded ? sessionsHref({ sessionIds: encoded }) : undefined;
    },
    [sessionsHref]
  );
  const watchHref = useMemo(
    () => (response ? watchHrefOf(response.sessionIds) : undefined),
    [response, watchHrefOf]
  );
  // A neighbor narrows the journey to the sessions through it and the node, in time order.
  const narrowWith = (neighbor: JourneyNodeRef) =>
    onNarrowTo([{ offset, id: node.id }, neighbor].sort((a, b) => a.offset - b.offset));

  const renderSignals = (
    {
      evidence,
      continued,
      jsErrorSessionIds,
      failedRequestSessionIds,
      frustratedSessionIds,
    }: ApplicationJourneyStepResponse,
    comparison: Comparison | undefined
  ) => {
    const shares = sharesOf(evidence);
    const outstanding = new Set(
      comparison
        ? outstandingJourneySignals(
            {
              offset,
              id: node.id,
              sessions: evidence.sessions,
              lcpSessions: evidence.lcpSessions,
              ...shares,
            },
            comparison.shares
          )
        : []
    );
    const sessionsOf = (count: number, of: number) =>
      i18n.translate('xpack.digitalExperience.journeys.step.sessionsOf', {
        defaultMessage: '{count} of {total, plural, one {# session} other {# sessions}}',
        values: { count: formatNumber(count), total: of },
      });
    const compareShare = (kind: JourneySignalKind) => {
      if (!comparison) {
        return undefined;
      }
      const other = comparison.shares[kind];
      const ratio = other > 0 ? shares[kind] / other : undefined;
      return (
        <>
          {outstanding.has(kind) && ratio !== undefined && (
            <>
              <EuiBadge color="danger">
                {i18n.translate('xpack.digitalExperience.journeys.step.ratio', {
                  defaultMessage: '{ratio, number, ::.0}×',
                  values: { ratio },
                })}
              </EuiBadge>{' '}
            </>
          )}
          {i18n.translate('xpack.digitalExperience.journeys.step.comparedShare', {
            defaultMessage: 'vs {share} for {whom}',
            values: { share: formatKpiPercent(other), whom: comparison.label },
          })}
        </>
      );
    };
    const watchAction = (ids: string[], element: string, kind: JourneySignalKind) => {
      const href = ids.length > 0 ? watchHrefOf(ids) : undefined;
      return href ? (
        <EuiButtonEmpty
          size="xs"
          flush="left"
          iconType="play"
          href={href}
          data-test-subj={`digitalExperienceJourneyStepWatch-${kind}`}
          {...getEbtProps({ action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_SESSIONS, element })}
        >
          {watchLabelOf(ids.length)}
        </EuiButtonEmpty>
      ) : undefined;
    };
    const compareVital = (value: number | null | undefined, vital: 'lcp' | 'inp') =>
      comparison?.evidence && value !== null && value !== undefined
        ? i18n.translate('xpack.digitalExperience.journeys.step.comparedVital', {
            defaultMessage: 'vs {value} for {whom}',
            values: { value: formatVital(vital, value), whom: comparison.label },
          })
        : undefined;

    return (
      <EuiFlexGrid columns={3} gutterSize="m" data-test-subj="digitalExperienceJourneyStepMetrics">
        <EuiFlexItem>
          <SignalTile
            iconType={SIGNAL_ICONS.jsErrors}
            label={SIGNAL_LABELS.jsErrors}
            value={formatKpiPercent(shares.jsErrors)}
            isOutstanding={outstanding.has('jsErrors')}
            detail={sessionsOf(evidence.jsErrorSessions, evidence.sessions)}
            comparison={compareShare('jsErrors')}
            action={watchAction(
              jsErrorSessionIds,
              JOURNEYS_EBT_ELEMENTS.STEP_WATCH_ERRORS,
              'jsErrors'
            )}
            data-test-subj="digitalExperienceJourneyStepSignal-jsErrors"
          />
        </EuiFlexItem>
        <EuiFlexItem>
          <SignalTile
            iconType={SIGNAL_ICONS.failedRequests}
            label={SIGNAL_LABELS.failedRequests}
            value={formatKpiPercent(shares.failedRequests)}
            isOutstanding={outstanding.has('failedRequests')}
            detail={sessionsOf(evidence.failedRequestSessions, evidence.sessions)}
            comparison={compareShare('failedRequests')}
            action={watchAction(
              failedRequestSessionIds,
              JOURNEYS_EBT_ELEMENTS.STEP_WATCH_FAILED_REQUESTS,
              'failedRequests'
            )}
            data-test-subj="digitalExperienceJourneyStepSignal-failedRequests"
          />
        </EuiFlexItem>
        <EuiFlexItem>
          <SignalTile
            iconType={SIGNAL_ICONS.frustration}
            label={SIGNAL_LABELS.frustration}
            value={formatKpiPercent(shares.frustration)}
            isOutstanding={outstanding.has('frustration')}
            detail={sessionsOf(evidence.frustratedSessions, evidence.sessions)}
            comparison={compareShare('frustration')}
            action={watchAction(
              frustratedSessionIds,
              JOURNEYS_EBT_ELEMENTS.STEP_WATCH_FRUSTRATION,
              'frustration'
            )}
            data-test-subj="digitalExperienceJourneyStepSignal-frustration"
          />
        </EuiFlexItem>
        <EuiFlexItem>
          <SignalTile
            iconType={SIGNAL_ICONS.poorLcp}
            label={SIGNAL_LABELS.poorLcp}
            // Of the sessions that measured an LCP: a route change measures none.
            value={evidence.lcpSessions > 0 ? formatKpiPercent(shares.poorLcp) : '-'}
            isOutstanding={outstanding.has('poorLcp')}
            detail={
              evidence.lcpSessions > 0
                ? sessionsOf(evidence.poorLcpSessions, evidence.lcpSessions)
                : i18n.translate('xpack.digitalExperience.journeys.step.noLcp', {
                    defaultMessage: 'No page loads measured an LCP',
                  })
            }
            comparison={evidence.lcpSessions > 0 ? compareShare('poorLcp') : undefined}
            data-test-subj="digitalExperienceJourneyStepSignal-poorLcp"
          />
        </EuiFlexItem>
        <EuiFlexItem>
          <SignalTile
            iconType="chartGauge"
            label={i18n.translate('xpack.digitalExperience.journeys.step.lcpP75', {
              defaultMessage: 'LCP (p75)',
            })}
            value={
              evidence.lcpP75Ms === null ? (
                '-'
              ) : (
                <WebVitalValue
                  vital="lcp"
                  value={evidence.lcpP75Ms}
                  data-test-subj="digitalExperienceJourneyStepLcp"
                />
              )
            }
            comparison={compareVital(continued?.lcpP75Ms, 'lcp')}
            data-test-subj="digitalExperienceJourneyStepSignal-lcp"
          />
        </EuiFlexItem>
        <EuiFlexItem>
          <SignalTile
            iconType="bolt"
            label={i18n.translate('xpack.digitalExperience.journeys.step.inpP75', {
              defaultMessage: 'INP (p75)',
            })}
            value={
              evidence.inpP75Ms === null ? (
                '-'
              ) : (
                <WebVitalValue
                  vital="inp"
                  value={evidence.inpP75Ms}
                  data-test-subj="digitalExperienceJourneyStepInp"
                />
              )
            }
            comparison={compareVital(continued?.inpP75Ms, 'inp')}
            data-test-subj="digitalExperienceJourneyStepSignal-inp"
          />
        </EuiFlexItem>
      </EuiFlexGrid>
    );
  };

  const renderEvidence = (stepResponse: ApplicationJourneyStepResponse) => {
    const { sessions, evidence, continued } = stepResponse;
    const comparison = comparisonOf(node.boundary, continued, baseline);
    return (
      <>
        <EuiText size="s" color="subdued">
          <p>{DESCRIPTIONS[node.boundary ?? 'step']}</p>
        </EuiText>
        <EuiSpacer size="m" />
        {renderSignals(stepResponse, comparison)}
        {evidence.sessions < sessions && (
          <>
            <EuiSpacer size="s" />
            <EuiText size="xs" color="subdued">
              <p>
                {i18n.translate('xpack.digitalExperience.journeys.step.evidenceSample', {
                  defaultMessage: 'Read from {read} of {total} sessions.',
                  values: {
                    read: formatNumber(evidence.sessions),
                    total: formatNumber(sessions),
                  },
                })}
              </p>
            </EuiText>
          </>
        )}
        <EuiSpacer size="l" />
        <EuiFlexGrid columns={2} gutterSize="m">
          <EuiFlexItem css={{ minWidth: 0 }}>
            <EvidencePanel
              iconType="bug"
              title={i18n.translate('xpack.digitalExperience.journeys.step.topErrors', {
                defaultMessage: 'JS errors',
              })}
              footer={
                page && evidence.topErrors.length > 0 ? (
                  <EuiLink
                    href={pageErrorsHref(page)}
                    data-test-subj="digitalExperienceJourneyStepErrorsLink"
                    {...getEbtProps({
                      action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_ERRORS,
                      element: JOURNEYS_EBT_ELEMENTS.STEP_ERRORS,
                    })}
                  >
                    {i18n.translate('xpack.digitalExperience.journeys.step.openErrors', {
                      defaultMessage: 'Open the errors of this page',
                    })}
                  </EuiLink>
                ) : undefined
              }
              data-test-subj="digitalExperienceJourneyStepErrors"
            >
              {evidence.topErrors.length === 0 ? (
                <EuiText size="s" color="subdued">
                  {i18n.translate('xpack.digitalExperience.journeys.step.noErrors', {
                    defaultMessage: 'No JS errors on this step',
                  })}
                </EuiText>
              ) : (
                <RankedList>
                  {evidence.topErrors.map(({ type, message, sessions: count, sessionIds }) => {
                    const title = [type, message].filter(Boolean).join(': ');
                    return (
                      <RankedRow
                        key={title}
                        label={
                          <>
                            <strong>{type ?? '-'}</strong> {message ?? ''}
                          </>
                        }
                        title={title}
                        sessions={count}
                        total={evidence.sessions}
                        watchHref={watchHrefOf(sessionIds)}
                        watchLabel={watchLabelOf(sessionIds.length)}
                        watchEbtElement={JOURNEYS_EBT_ELEMENTS.STEP_WATCH_ERROR}
                        data-test-subj="digitalExperienceJourneyStepError"
                      />
                    );
                  })}
                </RankedList>
              )}
            </EvidencePanel>
          </EuiFlexItem>
          <EuiFlexItem css={{ minWidth: 0 }}>
            <EvidencePanel
              iconType={SIGNAL_ICONS.failedRequests}
              title={i18n.translate('xpack.digitalExperience.journeys.step.topFailedRequests', {
                defaultMessage: 'Failed requests',
              })}
              footer={
                evidence.topFailedRequests.length > 0 ? (
                  <EuiLink
                    href={networkHref}
                    data-test-subj="digitalExperienceJourneyStepNetworkLink"
                    {...getEbtProps({
                      action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_ALL,
                      element: JOURNEYS_EBT_ELEMENTS.STEP_NETWORK,
                    })}
                  >
                    {i18n.translate('xpack.digitalExperience.journeys.step.openNetwork', {
                      defaultMessage: 'Open the Network tab',
                    })}
                  </EuiLink>
                ) : undefined
              }
              data-test-subj="digitalExperienceJourneyStepFailedRequests"
            >
              {evidence.topFailedRequests.length === 0 ? (
                <EuiText size="s" color="subdued">
                  {i18n.translate('xpack.digitalExperience.journeys.step.noFailedRequests', {
                    defaultMessage: 'No failed requests on this step',
                  })}
                </EuiText>
              ) : (
                <RankedList>
                  {evidence.topFailedRequests.map(
                    ({ method, path, statuses, sessions: count, sessionIds }) => {
                      const endpoint = [method, path].filter(Boolean).join(' ') || '-';
                      const statusText = statuses
                        .map((status) => (status === null ? NO_RESPONSE : String(status)))
                        .join(', ');
                      return (
                        <RankedRow
                          key={endpoint}
                          label={
                            <>
                              <code>{endpoint}</code>{' '}
                              <EuiTextColor color="danger">{statusText}</EuiTextColor>
                            </>
                          }
                          title={`${endpoint} ${statusText}`}
                          sessions={count}
                          total={evidence.sessions}
                          watchHref={watchHrefOf(sessionIds)}
                          watchLabel={watchLabelOf(sessionIds.length)}
                          watchEbtElement={JOURNEYS_EBT_ELEMENTS.STEP_WATCH_FAILED_REQUEST}
                          data-test-subj="digitalExperienceJourneyStepFailedRequest"
                        />
                      );
                    }
                  )}
                </RankedList>
              )}
            </EvidencePanel>
          </EuiFlexItem>
          <EuiFlexItem css={{ minWidth: 0 }}>
            <EvidencePanel
              iconType="faceSad"
              title={i18n.translate('xpack.digitalExperience.journeys.step.topTargets', {
                defaultMessage: 'Frustrating elements',
              })}
              data-test-subj="digitalExperienceJourneyStepTargets"
            >
              {evidence.topTargets.length === 0 ? (
                <EuiText size="s" color="subdued">
                  {i18n.translate('xpack.digitalExperience.journeys.step.noTargets', {
                    defaultMessage: 'No rage, dead or error clicks on this step',
                  })}
                </EuiText>
              ) : (
                <RankedList>
                  {evidence.topTargets.map(({ selector, sessions: count, sessionIds }) => {
                    // The list filters every session by a selector it can take, beyond these.
                    const allHref = frustrationFilterRt.is(selector)
                      ? sessionsHref({ withFrustration: true, frustrationTarget: selector })
                      : undefined;
                    return (
                      <RankedRow
                        key={selector}
                        label={
                          allHref ? (
                            <EuiLink
                              href={allHref}
                              title={i18n.translate(
                                'xpack.digitalExperience.journeys.step.allFrustrated',
                                {
                                  defaultMessage:
                                    'Every session frustrated by this element, beyond this step',
                                }
                              )}
                              data-test-subj="digitalExperienceJourneyStepTargetLink"
                              {...getEbtProps({
                                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_SESSIONS,
                                element: JOURNEYS_EBT_ELEMENTS.STEP_TARGET,
                              })}
                            >
                              <code>{selector}</code>
                            </EuiLink>
                          ) : (
                            <code>{selector}</code>
                          )
                        }
                        title={selector}
                        sessions={count}
                        total={evidence.sessions}
                        watchHref={watchHrefOf(sessionIds)}
                        watchLabel={watchLabelOf(sessionIds.length)}
                        watchEbtElement={JOURNEYS_EBT_ELEMENTS.STEP_WATCH_TARGET}
                        data-test-subj="digitalExperienceJourneyStepTarget"
                      />
                    );
                  })}
                </RankedList>
              )}
            </EvidencePanel>
          </EuiFlexItem>
        </EuiFlexGrid>
        {(neighbors.before.length > 0 || neighbors.after.length > 0) && (
          <>
            <EuiSpacer size="l" />
            <EuiFlexGroup gutterSize="m" alignItems="stretch">
              {neighbors.before.length > 0 && (
                <EuiFlexItem css={{ minWidth: 0 }}>
                  <EvidencePanel
                    iconType="sortLeft"
                    title={i18n.translate('xpack.digitalExperience.journeys.step.cameFromTitle', {
                      defaultMessage: 'Where they came from',
                    })}
                    data-test-subj="digitalExperienceJourneyStepBefore"
                  >
                    <NeighborList
                      neighbors={neighbors.before}
                      total={node.value}
                      describe={describe}
                      onSelect={narrowWith}
                      data-test-subj="digitalExperienceJourneyStepBeforeList"
                    />
                  </EvidencePanel>
                </EuiFlexItem>
              )}
              {neighbors.after.length > 0 && (
                <EuiFlexItem css={{ minWidth: 0 }}>
                  <EvidencePanel
                    iconType="sortRight"
                    title={i18n.translate('xpack.digitalExperience.journeys.step.wentNextTitle', {
                      defaultMessage: 'Where they went next',
                    })}
                    data-test-subj="digitalExperienceJourneyStepAfter"
                  >
                    <NeighborList
                      neighbors={neighbors.after}
                      total={node.value}
                      describe={describe}
                      onSelect={narrowWith}
                      data-test-subj="digitalExperienceJourneyStepAfterList"
                    />
                  </EvidencePanel>
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
          </>
        )}
      </>
    );
  };

  const renderBody = () => {
    if (error) {
      return (
        <LoadErrorPrompt
          data-test-subj="digitalExperienceJourneyStepError"
          retryDataTestSubj="digitalExperienceJourneyStepRetry"
          retryEbtElement={JOURNEYS_EBT_ELEMENTS.RETRY}
          title={i18n.translate('xpack.digitalExperience.journeys.step.fetchErrorTitle', {
            defaultMessage: 'Could not load the step',
          })}
          error={error}
          onRetry={refresh}
          headingLevel="h3"
        />
      );
    }
    if (!response) {
      return (
        <EuiFlexGroup justifyContent="center" data-test-subj="digitalExperienceJourneyStepLoading">
          <EuiLoadingChart
            size="l"
            aria-label={i18n.translate('xpack.digitalExperience.journeys.step.loading', {
              defaultMessage: 'Loading the step',
            })}
          />
        </EuiFlexGroup>
      );
    }
    return renderEvidence(response);
  };

  return (
    <EuiFlyout
      onClose={onClose}
      size="l"
      ownFocus
      aria-labelledby={titleId}
      data-test-subj="digitalExperienceJourneyStepFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiBadge color="hollow">
          <EuiIcon
            type="dot"
            size="s"
            color={getJourneyKindColor(getJourneyKind(node), theme)}
            css={{ marginRight: theme.euiTheme.size.xs }}
            aria-hidden={true}
          />
          {node.kind}
        </EuiBadge>
        <EuiSpacer size="s" />
        <EuiTitle size="m">
          <h2 id={titleId} className="eui-textBreakAll">
            {node.label}
          </h2>
        </EuiTitle>
        {clickSelector && (
          <EuiText size="xs" className="eui-textBreakAll">
            <code data-test-subj="digitalExperienceJourneyStepSelector">{clickSelector}</code>
          </EuiText>
        )}
        <EuiSpacer size="xs" />
        <EuiText size="s" color="subdued">
          {i18n.translate('xpack.digitalExperience.journeys.step.subtitle', {
            defaultMessage:
              '{column} · {count, plural, one {{sessions} session} other {{sessions} sessions}}',
            values: { column: columnTitle, count: node.value, sessions: formatNumber(node.value) },
          })}
        </EuiText>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>{renderBody()}</EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween" responsive={false}>
          <EuiFlexItem grow={false}>
            {onNarrow && (
              <EuiButtonEmpty
                iconType="filter"
                onClick={onNarrow}
                data-test-subj="digitalExperienceJourneyStepNarrow"
                {...getEbtProps({
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                  element: JOURNEYS_EBT_ELEMENTS.STEP_NARROW,
                })}
              >
                {i18n.translate('xpack.digitalExperience.journeys.step.narrow', {
                  defaultMessage: 'Narrow to these sessions',
                })}
              </EuiButtonEmpty>
            )}
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              fill
              iconType="play"
              href={watchHref}
              isDisabled={!watchHref}
              data-test-subj="digitalExperienceJourneyStepWatch"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_SESSIONS,
                element: JOURNEYS_EBT_ELEMENTS.STEP_WATCH,
              })}
            >
              {i18n.translate('xpack.digitalExperience.journeys.step.watch', {
                defaultMessage: 'Watch {count, plural, one {# session} other {# sessions}}',
                values: { count: response?.sessionIds.length ?? 0 },
              })}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
}
