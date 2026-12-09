/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ReactNode } from 'react';
import { css } from '@emotion/react';
import { EuiHorizontalRule, EuiPanel, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { SessionPageVisit } from '../../../../common/sessions';
import { WebVitalBadges } from '../../../components/web_vital_badges';
import { useFormatters } from '../../../hooks/use_formatters';
import { UNKNOWN_PAGE } from '../../../labels';
import { formatBytes } from '../../../utils/format_bytes';
import { formatSessionDuration } from '../../../utils/format_session_duration';
import { formatOffset } from '../utils/session_timeline';
import { formatElapsed } from '../utils/visit_activity';
import { JUMP_HINT } from './waterfall_shared';

const pageOf = (visit: SessionPageVisit): string => visit.page ?? UNKNOWN_PAGE;

/** One line of the tooltip: what it counts, and how many. */
function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <>
      <span css={css({ opacity: 0.75 })}>{label}</span>
      <span>{value}</span>
    </>
  );
}

/**
 * What a click on the bar would go to, as the session counts it: the page and when, how long, what
 * the visit did and how it loaded. It is the visit the pointer is over, not the segment under it,
 * as the segments of a long session are narrower than the pointer.
 */
export function VisitTooltip({
  visit,
  position,
  total,
  offsetMs,
  isNearest,
}: {
  visit: SessionPageVisit;
  position: number;
  total: number;
  offsetMs: number;
  /** The visit the pointer is over is left out by the search, and this is the nearest that is not. */
  isNearest: boolean;
}) {
  const { euiTheme } = useEuiTheme();
  const { formatDate } = useFormatters();
  const requests =
    visit.transferSize > 0
      ? i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.tip.requestsWithSize', {
          defaultMessage: '{count} · {size}',
          values: { count: visit.requestCount, size: formatBytes(visit.transferSize) },
        })
      : String(visit.requestCount);
  return (
    <div
      data-test-subj="digitalExperienceWaterfallVisitTooltip"
      css={css({ textAlign: 'start', fontSize: euiTheme.size.m, lineHeight: 1.5 })}
    >
      <div
        css={css({
          fontFamily: euiTheme.font.familyCode,
          fontWeight: euiTheme.font.weight.bold,
          overflowWrap: 'anywhere',
        })}
      >
        {pageOf(visit)}
      </div>
      <div css={css({ opacity: 0.75 })}>
        {i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.tip.position', {
          defaultMessage: 'Visit {position} of {total} · {offset} into the session',
          values: { position, total, offset: formatOffset(offsetMs) },
        })}
      </div>
      <div>
        {i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.tip.when', {
          defaultMessage: '{startTime} for {duration}',
          values: {
            startTime: formatDate(visit.startTime),
            duration: formatSessionDuration(visit.durationMs),
          },
        })}
      </div>
      <EuiHorizontalRule margin="xs" />
      <div
        css={css({
          display: 'grid',
          gridTemplateColumns: 'max-content 1fr',
          columnGap: euiTheme.size.m,
        })}
      >
        <Fact
          label={i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.tip.requests', {
            defaultMessage: 'Requests',
          })}
          value={
            visit.failedRequestCount > 0
              ? i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.tip.failed', {
                  defaultMessage: '{requests} · {failed} failed',
                  values: { requests, failed: visit.failedRequestCount },
                })
              : requests
          }
        />
        <Fact
          label={i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.tip.clicks', {
            defaultMessage: 'Clicks',
          })}
          value={visit.clickCount}
        />
        <Fact
          label={i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.tip.errors', {
            defaultMessage: 'Errors',
          })}
          value={visit.errorCount}
        />
        <Fact
          label={i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.tip.frustration', {
            defaultMessage: 'Frustration',
          })}
          value={visit.frustrationCount}
        />
        <Fact
          label={i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.tip.load', {
            defaultMessage: 'Page load',
          })}
          value={
            visit.load === null
              ? i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.tip.inApp', {
                  defaultMessage: 'In-app navigation',
                })
              : visit.load.loadMs === null
                ? '–'
                : formatElapsed(visit.load.loadMs)
          }
        />
      </div>
      <div css={css({ marginTop: euiTheme.size.xs })}>
        <WebVitalBadges webVitals={visit.webVitals} />
      </div>
      <EuiHorizontalRule margin="xs" />
      <div css={css({ opacity: 0.75 })}>
        {isNearest
          ? i18n.translate('xpack.digitalExperience.sessionDetail.waterfall.tip.nearest', {
              defaultMessage: 'No match here: a click goes to the nearest visit that matches',
            })
          : JUMP_HINT}
      </div>
    </div>
  );
}

const CARD_WIDTH_PX = 264;
/** About as tall as the card is, to know whether it fits under the bar. */
const CARD_HEIGHT_PX = 250;
const CARD_MARGIN_PX = 8;

/**
 * A card on the page that hangs from the pointer over the bar: under it, or over it where the
 * page ends too soon, and kept in the window. It does not take the pointer, so that it can't end
 * the hover it shows.
 */
export function VisitCard({
  clientX,
  barTop,
  barBottom,
  children,
}: {
  clientX: number;
  barTop: number;
  barBottom: number;
  children: ReactNode;
}) {
  const { euiTheme } = useEuiTheme();
  const left = Math.min(
    Math.max(clientX - CARD_WIDTH_PX / 2, CARD_MARGIN_PX),
    window.innerWidth - CARD_WIDTH_PX - CARD_MARGIN_PX
  );
  const fitsBelow = barBottom + CARD_MARGIN_PX + CARD_HEIGHT_PX < window.innerHeight;
  return (
    <EuiPanel
      hasShadow
      paddingSize="s"
      role="tooltip"
      css={css({
        position: 'fixed',
        left,
        width: CARD_WIDTH_PX,
        // Over everything the page has, as a tooltip is.
        zIndex: euiTheme.levels.toast,
        pointerEvents: 'none',
        ...(fitsBelow
          ? { top: barBottom + CARD_MARGIN_PX }
          : { bottom: window.innerHeight - barTop + CARD_MARGIN_PX }),
      })}
    >
      {children}
    </EuiPanel>
  );
}
