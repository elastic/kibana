/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { OverviewFilters } from '../../../common/overview_filters';
import type {
  AssessedCoreWebVital,
  ScorecardMeasure,
  ScorecardReport,
  ScorecardWorstPage,
} from '../../../common/types/scorecard';
import { formatMeasureValue, formatSignedDelta } from './format';
import { escapeMarkdown, escapeMarkdownUrl } from './markdown';
import {
  ASSESSED_VITAL_LABELS,
  ASSESSMENT_MARKERS,
  DIRECTION_LABELS,
  RATING_LABELS,
  SECTION_MARKERS,
  MANAGE_REPORT_LABEL,
  VERDICT_MARKERS,
  VIEW_IN_KIBANA_LABEL,
  WORST_PAGES_MARKER,
  WORST_PAGES_TITLE,
  describeCoreWebVitalsAssessment,
  describeScorecardHeading,
} from './scorecard_summary';

/** The chat apps a scorecard is posted to, which read different markup. */
export type ChatFormat = 'slack' | 'teams';

interface ChatMarkup {
  /** Ends a line of a block, like a measure: Teams needs a blank line where Slack needs a line break. */
  lineBreak: string;
  /** Ends a block, like a section of measures. */
  blockBreak: string;
  bold: (text: string) => string;
  link: (text: string, url: string) => string;
  /** Text in monospace, like a route. */
  code: (text: string) => string;
  /** Untrusted text, like an application name, as text that is not read as markup. */
  escape: (text: string) => string;
}

const singleLine = (value: string): string => value.replace(/[\r\n]+/g, ' ');

// Slack asks for these three escaped and reads `*`, `_` and the like as formatting in words
// the user wrote only when they stand alone, so nothing else is escaped.
const escapeSlack = (value: string): string =>
  singleLine(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// A link of Slack ends at `|` or `>`, and breaks at a space.
const escapeSlackUrl = (url: string): string =>
  url.replace(/[|<>\s]/g, (char) => encodeURIComponent(char));

const stripBackticks = (value: string): string => singleLine(value).replace(/`/g, "'");

const SLACK_MARKUP: ChatMarkup = {
  lineBreak: '\n',
  blockBreak: '\n\n',
  bold: (text) => `*${text}*`,
  link: (text, url) => `<${escapeSlackUrl(url)}|${text}>`,
  code: (text) => `\`${escapeSlack(stripBackticks(text))}\``,
  escape: escapeSlack,
};

const TEAMS_MARKUP: ChatMarkup = {
  lineBreak: '\n\n',
  blockBreak: '\n\n',
  bold: (text) => `**${text}**`,
  link: (text, url) => `[${text}](${escapeMarkdownUrl(url)})`,
  code: (text) => `\`${stripBackticks(text)}\``,
  escape: escapeMarkdown,
};

const MARKUP: Record<ChatFormat, ChatMarkup> = { slack: SLACK_MARKUP, teams: TEAMS_MARKUP };

const BULLET = '•';

const formatMeasureLine = (measure: ScorecardMeasure): string => {
  const { label, unit, value, change, changeUnit, direction, rating } = measure;
  const marker = VERDICT_MARKERS[direction] ?? BULLET;
  const details = [
    ...(rating ? [RATING_LABELS[rating]] : []),
    ...(change !== null ? [formatSignedDelta(change, changeUnit)] : []),
    ...(DIRECTION_LABELS[direction] ? [DIRECTION_LABELS[direction]] : []),
  ];
  return `${marker} ${singleLine(label)}: ${formatMeasureValue(unit, value)}${
    details.length > 0 ? ` (${details.join(', ')})` : ''
  }`;
};

const formatWorstPageLine = (
  { page, pageLoads, lcpP75Ms, inpP75Ms, clsP75, failing }: ScorecardWorstPage,
  { code }: ChatMarkup
): string => {
  const vitalValues: Record<AssessedCoreWebVital, string> = {
    lcp: formatMeasureValue('ms', lcpP75Ms),
    inp: formatMeasureValue('ms', inpP75Ms),
    cls: formatMeasureValue('score', clsP75),
  };
  const loads = i18n.translate('xpack.digitalExperience.report.chatSummary.pageLoads', {
    defaultMessage: '{pageLoads} page loads',
    values: { pageLoads: pageLoads.toLocaleString('en-US') },
  });
  return [
    `${BULLET} ${code(page)}`,
    loads,
    ...failing.map((vital) => `${ASSESSED_VITAL_LABELS[vital]} ${vitalValues[vital]}`),
  ].join(' · ');
};

/**
 * The scorecard as a short message for Slack or Microsoft Teams: the Core Web Vitals verdict, every
 * measure with its change, the pages that fail, and a link to the live scorecard. Chat shows no
 * tables, so the measures are lines, and the PDF carries the detail.
 */
export const buildScorecardChatSummary = (
  format: ChatFormat,
  report: ScorecardReport,
  timeZone = 'UTC',
  scorecardUrl?: string,
  scope?: { filters?: OverviewFilters; kuery?: string },
  /** Where to customize or stop the scheduled report that posts this message. */
  manageUrl?: string
): string => {
  const markup = MARKUP[format];
  const { bold, link, escape, lineBreak, blockBreak } = markup;
  const { coreWebVitals, sections, worstPages } = report;

  const { title, periods, filtersLine } = describeScorecardHeading(report, timeZone, scope, escape);

  const assessment = describeCoreWebVitalsAssessment(coreWebVitals);
  const assessmentLine = `${ASSESSMENT_MARKERS[coreWebVitals.current.status]} ${bold(
    assessment.title
  )} ${assessment.details}`;

  const sectionBlocks = sections.map(({ id, title: sectionTitle, measures }) =>
    [`${SECTION_MARKERS[id]} ${bold(sectionTitle)}`, ...measures.map(formatMeasureLine)].join(
      lineBreak
    )
  );

  const worstPagesBlock =
    worstPages.length > 0
      ? [
          `${WORST_PAGES_MARKER} ${bold(WORST_PAGES_TITLE)}`,
          ...worstPages.map((page) => formatWorstPageLine(page, markup)),
        ].join(lineBreak)
      : undefined;

  return [
    bold(title),
    [periods, ...(filtersLine ? [filtersLine] : [])].join(lineBreak),
    assessmentLine,
    ...sectionBlocks,
    ...(worstPagesBlock ? [worstPagesBlock] : []),
    ...(scorecardUrl ? [link(VIEW_IN_KIBANA_LABEL, scorecardUrl)] : []),
    ...(manageUrl ? [link(MANAGE_REPORT_LABEL, manageUrl)] : []),
  ].join(blockBreak);
};
