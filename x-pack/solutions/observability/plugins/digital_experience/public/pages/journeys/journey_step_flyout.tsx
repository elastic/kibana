/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import {
  EuiBasicTable,
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiLink,
  EuiLoadingChart,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import {
  encodeJourneyPath,
  encodeJourneyStep,
  type ApplicationJourneyStepResponse,
  type JourneyStep,
  type JourneyStepDetails,
  type JourneyStepError,
  type JourneyStepEvidence,
  type JourneyStepTarget,
} from '../../../common/journeys';
import { encodeSessionIds } from '../../../common/sessions';
import type { ApplicationSource } from '../../../common/types/applications';
import type { JourneyNode } from '../../components/journey_chart/journey_layout';
import { LoadErrorPrompt } from '../../components/load_error_prompt';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, JOURNEYS_EBT_ELEMENTS } from '../../ebt_constants';
import { useApplicationData, type ApplicationRequest } from '../../hooks/use_application_data';
import { useApplicationLinks } from '../../hooks/use_application_links';
import { useFormatters } from '../../hooks/use_formatters';
import { frustrationFilterRt } from '../../utils/sessions_list_query';
import { formatVital } from '../../utils/web_vitals';
import type { JourneySettings } from './use_journey_settings';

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

const LEFT_LABEL = i18n.translate('xpack.digitalExperience.journeys.step.left', {
  defaultMessage: 'Left',
});

const WENT_ON_LABEL = i18n.translate('xpack.digitalExperience.journeys.step.wentOn', {
  defaultMessage: 'Went on',
});

const STARTED_LABEL = i18n.translate('xpack.digitalExperience.journeys.step.started', {
  defaultMessage: 'Started here',
});

const CAME_FROM_LABEL = i18n.translate('xpack.digitalExperience.journeys.step.cameFrom', {
  defaultMessage: 'Came from a step',
});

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

const METRIC_LABEL = i18n.translate('xpack.digitalExperience.journeys.step.metric', {
  defaultMessage: 'On the step',
});

interface MetricRow {
  id: string;
  label: string;
  values: string[];
}

const shareOf = (count: number, total: number) => (total > 0 ? count / total : 0);

/** The rows of the evidence table: one column of values per evidence. */
const metricRows = (
  evidences: JourneyStepEvidence[],
  {
    formatKpiPercent,
    formatNumber,
  }: Pick<ReturnType<typeof useFormatters>, 'formatKpiPercent' | 'formatNumber'>
): MetricRow[] => {
  const sessionsShare = (count: number, sessions: number) =>
    i18n.translate('xpack.digitalExperience.journeys.step.sessionsShare', {
      defaultMessage: '{share} ({count, plural, one {{value} session} other {{value} sessions}})',
      values: {
        share: formatKpiPercent(shareOf(count, sessions)),
        count,
        value: formatNumber(count),
      },
    });
  const vital = (value: number | null, name: 'lcp' | 'inp') =>
    value === null ? '-' : formatVital(name, value);
  return [
    {
      id: 'jsErrors',
      label: i18n.translate('xpack.digitalExperience.journeys.step.jsErrors', {
        defaultMessage: 'Hit a JS error',
      }),
      values: evidences.map((evidence) =>
        sessionsShare(evidence.jsErrorSessions, evidence.sessions)
      ),
    },
    {
      id: 'frustration',
      label: i18n.translate('xpack.digitalExperience.journeys.step.frustration', {
        defaultMessage: 'Rage, dead or error clicks',
      }),
      values: evidences.map((evidence) =>
        sessionsShare(evidence.frustratedSessions, evidence.sessions)
      ),
    },
    {
      id: 'poorLcp',
      label: i18n.translate('xpack.digitalExperience.journeys.step.poorLcp', {
        defaultMessage: 'Poor LCP',
      }),
      // Of the sessions that measured an LCP: a route change measures none.
      values: evidences.map((evidence) =>
        evidence.lcpSessions > 0
          ? sessionsShare(evidence.poorLcpSessions, evidence.lcpSessions)
          : '-'
      ),
    },
    {
      id: 'lcp',
      label: i18n.translate('xpack.digitalExperience.journeys.step.lcpP75', {
        defaultMessage: 'LCP (p75)',
      }),
      values: evidences.map(({ lcpP75Ms }) => vital(lcpP75Ms, 'lcp')),
    },
    {
      id: 'inp',
      label: i18n.translate('xpack.digitalExperience.journeys.step.inpP75', {
        defaultMessage: 'INP (p75)',
      }),
      values: evidences.map(({ inpP75Ms }) => vital(inpP75Ms, 'inp')),
    },
  ];
};

/**
 * What the sessions of a node of a journey ran into on its step: JS errors, frustration and web
 * vitals, and for the sessions that ended there, what they ran into on their last step next to
 * those that went on. Its sessions can be watched, and the journey narrowed to them.
 */
export function JourneyStepFlyout({
  serviceName,
  source,
  selected,
  settings,
  filtersParam,
  kuery,
  onNarrow,
  onClose,
}: {
  serviceName: string;
  source: ApplicationSource;
  selected: SelectedJourneyNode;
  settings: JourneySettings;
  /** The journey's filters, as its route takes them. */
  filtersParam?: string;
  kuery?: string;
  /** Narrows the journey to the node's sessions; unset when it already is. */
  onNarrow?: () => void;
  onClose: () => void;
}) {
  const titleId = useGeneratedHtmlId({ prefix: 'journeyStep' });
  const formatters = useFormatters();
  const { formatNumber } = formatters;
  const { sessionsHref, pageErrorsHref } = useApplicationLinks(serviceName, source);
  const { offset, node, columnTitle, step, details } = selected;
  // A click's or an action's errors are those of the page it happened on the most.
  const page = step?.type === 'page' ? step.key : details?.page;
  // A named click shows its selector too, which says which element it is.
  const clickSelector = step?.type === 'click' && node.label !== step.key ? step.key : undefined;
  const { direction, anchor, steps, combineRepeated, includeClicks, through } = settings;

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
            direction,
            ...(anchor && { anchor: encodeJourneyStep(anchor) }),
            steps: String(steps),
            combineRepeated: String(combineRepeated),
            includeClicks: String(includeClicks),
            ...(through.length > 0 && { through: encodeJourneyPath(through) }),
            node: encodeJourneyPath([{ offset, id: node.id }]),
          },
        },
      }),
    [
      filtersParam,
      kuery,
      direction,
      anchor,
      steps,
      combineRepeated,
      includeClicks,
      through,
      offset,
      node.id,
    ]
  );
  const { response, error, refresh } = useApplicationData(serviceName, request);

  const isBoundary = node.boundary !== undefined;
  const columns = useMemo(() => {
    if (!isBoundary) {
      return [METRIC_LABEL];
    }
    return node.boundary === 'exit'
      ? [LEFT_LABEL, WENT_ON_LABEL]
      : [STARTED_LABEL, CAME_FROM_LABEL];
  }, [isBoundary, node.boundary]);

  const watchHref = useMemo(() => {
    const ids = response ? encodeSessionIds(response.sessionIds) : undefined;
    return ids ? sessionsHref({ sessionIds: ids }) : undefined;
  }, [response, sessionsHref]);

  const renderEvidence = ({ sessions, evidence, continued }: ApplicationJourneyStepResponse) => {
    const evidences = continued ? [evidence, continued] : [evidence];
    const rows = metricRows(evidences, formatters);
    const tableColumns: Array<EuiBasicTableColumn<MetricRow>> = [
      { field: 'label', name: '', width: '14em' },
      ...columns.map((name, index) => ({
        field: 'values',
        name,
        render: (values: string[]) => values[index],
      })),
    ];
    return (
      <>
        <EuiText size="s" color="subdued">
          <p>{DESCRIPTIONS[node.boundary ?? 'step']}</p>
        </EuiText>
        <EuiSpacer size="m" />
        <EuiBasicTable<MetricRow>
          tableCaption={i18n.translate('xpack.digitalExperience.journeys.step.metricsCaption', {
            defaultMessage: 'What the sessions ran into on the step',
          })}
          items={rows}
          columns={tableColumns}
          compressed
          data-test-subj="digitalExperienceJourneyStepMetrics"
        />
        {evidence.sessions < sessions && (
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
        )}
        <EuiSpacer size="l" />
        <EuiTitle size="xxs">
          <h3>
            {i18n.translate('xpack.digitalExperience.journeys.step.topErrors', {
              defaultMessage: 'JS errors',
            })}
          </h3>
        </EuiTitle>
        <EuiSpacer size="s" />
        <EuiBasicTable<JourneyStepError>
          tableCaption={i18n.translate('xpack.digitalExperience.journeys.step.topErrorsCaption', {
            defaultMessage: 'The JS errors of the most sessions on the step',
          })}
          items={evidence.topErrors}
          compressed
          noItemsMessage={i18n.translate('xpack.digitalExperience.journeys.step.noErrors', {
            defaultMessage: 'No JS errors on this step',
          })}
          columns={[
            {
              field: 'message',
              name: i18n.translate('xpack.digitalExperience.journeys.step.errorColumn', {
                defaultMessage: 'Error',
              }),
              render: (message: string | null, { type }: JourneyStepError) => (
                <EuiText size="xs">
                  <strong>{type ?? '-'}</strong> {message ?? ''}
                </EuiText>
              ),
            },
            {
              field: 'sessions',
              name: i18n.translate('xpack.digitalExperience.journeys.step.sessionsColumn', {
                defaultMessage: 'Sessions',
              }),
              width: '90px',
              render: (count: number) => formatNumber(count),
            },
          ]}
          data-test-subj="digitalExperienceJourneyStepErrors"
        />
        {page && evidence.topErrors.length > 0 && (
          <>
            <EuiSpacer size="s" />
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
          </>
        )}
        <EuiSpacer size="l" />
        <EuiTitle size="xxs">
          <h3>
            {i18n.translate('xpack.digitalExperience.journeys.step.topTargets', {
              defaultMessage: 'Frustrating elements',
            })}
          </h3>
        </EuiTitle>
        <EuiSpacer size="s" />
        <EuiBasicTable<JourneyStepTarget>
          tableCaption={i18n.translate('xpack.digitalExperience.journeys.step.topTargetsCaption', {
            defaultMessage: 'The elements of the most frustrated sessions on the step',
          })}
          items={evidence.topTargets}
          compressed
          noItemsMessage={i18n.translate('xpack.digitalExperience.journeys.step.noTargets', {
            defaultMessage: 'No rage, dead or error clicks on this step',
          })}
          columns={[
            {
              field: 'selector',
              name: i18n.translate('xpack.digitalExperience.journeys.step.elementColumn', {
                defaultMessage: 'Element',
              }),
              render: (selector: string) => {
                // The list filters by a selector it can take; a longer one is shown as text.
                const href = frustrationFilterRt.is(selector)
                  ? sessionsHref({ withFrustration: true, frustrationTarget: selector })
                  : undefined;
                return href ? (
                  <EuiLink
                    href={href}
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
                );
              },
            },
            {
              field: 'sessions',
              name: i18n.translate('xpack.digitalExperience.journeys.step.sessionsColumn', {
                defaultMessage: 'Sessions',
              }),
              width: '90px',
              render: (count: number) => formatNumber(count),
            },
          ]}
          data-test-subj="digitalExperienceJourneyStepTargets"
        />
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
      size="m"
      ownFocus
      aria-labelledby={titleId}
      data-test-subj="digitalExperienceJourneyStepFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiText size="xs" color="subdued">
          {node.kind}
        </EuiText>
        <EuiTitle size="s">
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
