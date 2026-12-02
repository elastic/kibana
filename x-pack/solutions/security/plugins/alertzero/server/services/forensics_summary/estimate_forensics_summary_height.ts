/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { sumBy, uniq } from 'lodash';
import type { ForensicsSummaryViewModel } from './view_model';

// The sandboxed card can't measure itself, so its height is summed from section sizes measured with the
// renderer's styles in a 768 px frame (the 736 px card and the frame's padding), in the system font the
// sandbox falls back to. Nearly every line of text is clamped or truncated to one line (the summary to
// two), so the sizes don't depend on the text's length. The margin covers a wider font.

const MARGIN = 16;
const HEIGHTS = {
  /** The frame's padding at both ends, the header with its line of facts, the KPI tiles, and the Decide heading. */
  base: 344,
  /** The attack's title under the host. */
  subtitle: 20,
  /** The summary under the header rule, one line, and its second line. */
  callout: 46,
  calloutLine: 21,
  /** The "No endpoint evidence" banner. */
  banner: 72,
  /** The line saying nothing was proposed. */
  noProposals: 18,
  /** The kill chain: heading, the row of tactics, one line naming the detected ones, and each further line. */
  chain: 98,
  chainLine: 18,
  /** A category's label, the gap before each label after the first, a proposal card, its comment line, and the gap between cards. */
  group: 22,
  groupGap: 8,
  proposal: 62,
  comment: 18,
  cardGap: 8,
  /** The timeline's section and heading, its chart inside a panel, one step, and the line counting the rest. */
  timeline: 66,
  timelineChart: 103,
  event: 40,
  moreEvents: 18,
  /** The section gap, the taller of the entity graph's panel and the indicator panel's fixed part, and one indicator bar. */
  colsGap: 16,
  graphPanel: 282,
  indicatorPanel: 78,
  indicatorBar: 24,
  /** The alerts' section and summary line, the open section's scale and reach line, one alert's bar, and the line when none is left. */
  alertsSummary: 54,
  alertsOpen: 72,
  alertBar: 24,
  noAlertsLine: 30,
};
/** At most this many characters fit on one line of the callout. */
const CALLOUT_CHARACTERS_PER_LINE = 90;
/** At most this many characters fit on one line naming the detected tactics. */
const CHAIN_CHARACTERS_PER_LINE = 100;

/** The height of the forensics summary card in pixels: an estimate, plus a margin. */
export const estimateForensicsSummaryHeight = (viewModel: ForensicsSummaryViewModel): number => {
  const { attackTitle, summary, killChain, proposals, timeline, indicators, alerts } = viewModel;
  const hasEvidence = timeline.total > 0 || indicators.length > 0;

  const header = HEIGHTS.base + (attackTitle ? HEIGHTS.subtitle : 0);
  const callout = summary
    ? HEIGHTS.callout + (summary.length > CALLOUT_CHARACTERS_PER_LINE ? HEIGHTS.calloutLine : 0)
    : 0;
  const detectedNames = killChain
    .filter(({ detected }) => detected)
    .map(({ name }) => name)
    .join(', ');
  const chain = killChain.length
    ? HEIGHTS.chain +
      (Math.ceil(`Detected: ${detectedNames}`.length / CHAIN_CHARACTERS_PER_LINE) - 1) *
        HEIGHTS.chainLine
    : 0;
  const groups = uniq(proposals.map(({ category }) => category)).length;
  const decide = proposals.length
    ? groups * HEIGHTS.group +
      (groups - 1) * HEIGHTS.groupGap +
      (proposals.length - groups) * HEIGHTS.cardGap +
      sumBy(proposals, ({ comment }) => HEIGHTS.proposal + (comment ? HEIGHTS.comment : 0))
    : HEIGHTS.noProposals;
  const timelineHeight = timeline.events.length
    ? HEIGHTS.timeline +
      (timeline.events.some(({ timestamp }) => !Number.isNaN(Date.parse(timestamp)))
        ? HEIGHTS.timelineChart
        : 0) +
      timeline.events.length * HEIGHTS.event +
      (timeline.total > timeline.events.length ? HEIGHTS.moreEvents : 0)
    : 0;
  const cols = indicators.length
    ? HEIGHTS.colsGap +
      Math.max(
        HEIGHTS.graphPanel,
        HEIGHTS.indicatorPanel + indicators.length * HEIGHTS.indicatorBar
      )
    : 0;
  const alertsHeight =
    alerts.total > 0
      ? HEIGHTS.alertsSummary +
        (alerts.closePending
          ? HEIGHTS.alertsOpen +
            (alerts.shown.length ? alerts.shown.length * HEIGHTS.alertBar : HEIGHTS.noAlertsLine)
          : 0)
      : 0;

  return (
    MARGIN +
    header +
    callout +
    (hasEvidence ? 0 : HEIGHTS.banner) +
    chain +
    decide +
    timelineHeight +
    cols +
    alertsHeight
  );
};
