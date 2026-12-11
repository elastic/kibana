/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense, useLayoutEffect, useMemo, useState } from 'react';
import { EuiLoadingSpinner, EuiSpacer, EuiSwitch, EuiText, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  SessionReplayThumbnail,
  extractThumbnailSnapshot,
  parseReplayEvents,
} from '@kbn/session-replay-player';
import type { ClickMapBin, ClickMapSnapshot, ClickType } from '../../../common/click_map';
import {
  DEFAULT_CLICK_MAP_VIEWPORT,
  stageHeight,
  toHeatCells,
  CLICK_TYPE_HEAT_COLORS,
  toPageSize,
  type ClickMapViewport,
} from './click_heat';

const MAX_STAGE_WIDTH_PX = 1100;

/** The width of `element`, kept current as it is resized; 0 until it is there. */
const useElementWidth = (element: HTMLElement | null): number => {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!element) {
      return undefined;
    }
    setWidth(element.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return width;
};

/**
 * The page's clicks drawn as a heat map over the recorded frame of that page, or over a plain
 * grid, as tall as the clicks need, when no recording of the page can be drawn.
 */
export function ClickMapStage({
  bins,
  snapshot,
  clickType,
}: {
  bins: ClickMapBin[];
  /** The kind of click drawn; it sets the heat colour. */
  clickType: ClickType;
  /** The recorded frame of the page; a plain grid shows without one. */
  snapshot: ClickMapSnapshot | null;
}) {
  const { euiTheme } = useEuiTheme();
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [showPage, setShowPage] = useState(true);
  const containerWidth = useElementWidth(container);
  const frame = useMemo(
    () => (snapshot ? extractThumbnailSnapshot(parseReplayEvents(snapshot.events)) : undefined),
    [snapshot]
  );
  // The page is as tall as the lowest click needs, drawn at the recorded width, so the clicks
  // below the fold sit over the page's layout and not only in a count.
  const page: ClickMapViewport = useMemo(
    () => toPageSize(bins, frame?.viewport ?? DEFAULT_CLICK_MAP_VIEWPORT),
    [bins, frame]
  );
  const tallFrame = useMemo(() => (frame ? { ...frame, viewport: page } : undefined), [frame, page]);
  // Never larger than the recorded page: a phone's page is drawn at its own width, not blown up.
  const displayWidth = Math.min(containerWidth, MAX_STAGE_WIDTH_PX, page.width);
  const height = stageHeight(page, displayWidth);
  const { cells, offViewportClicks } = useMemo(
    () => toHeatCells(bins, page, displayWidth),
    [bins, page, displayWidth]
  );
  const heat = CLICK_TYPE_HEAT_COLORS[clickType];

  return (
    <div ref={setContainer} data-test-subj="digitalExperienceClickMapStage">
      {tallFrame && (
        <>
          <EuiSwitch
            compressed
            label={i18n.translate('xpack.digitalExperience.clickMap.showPage', {
              defaultMessage: 'Show the recorded page',
            })}
            checked={showPage}
            onChange={(event) => setShowPage(event.target.checked)}
            data-test-subj="digitalExperienceClickMapShowPage"
          />
          <EuiSpacer size="s" />
        </>
      )}
      {displayWidth > 0 && (
        <div css={{ position: 'relative', width: displayWidth, height }}>
          {tallFrame && showPage ? (
            <Suspense fallback={<EuiLoadingSpinner size="l" />}>
              <SessionReplayThumbnail snapshot={tallFrame} width={displayWidth} height={height} />
            </Suspense>
          ) : (
            <div
              css={{
                position: 'absolute',
                inset: 0,
                border: euiTheme.border.thin,
                backgroundColor: euiTheme.colors.backgroundBaseSubdued,
                backgroundImage: `linear-gradient(${euiTheme.colors.lightShade} 1px, transparent 1px), linear-gradient(90deg, ${euiTheme.colors.lightShade} 1px, transparent 1px)`,
                backgroundSize: '64px 64px',
              }}
            />
          )}
          <div css={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}>
            {cells.map(({ left, top, size, clicks, intensity }) => (
              <div
                key={`${left}:${top}`}
                title={i18n.translate('xpack.digitalExperience.clickMap.cellTitle', {
                  defaultMessage: '{clicks, plural, one {# click} other {# clicks}}',
                  values: { clicks },
                })}
                css={{
                  position: 'absolute',
                  left: left - size,
                  top: top - size,
                  width: size * 3,
                  height: size * 3,
                  borderRadius: '50%',
                  pointerEvents: 'auto',
                  background: `radial-gradient(circle, color-mix(in srgb, ${heat} ${Math.round(
                    20 + intensity * 70
                  )}%, transparent) 0%, transparent 70%)`,
                }}
              />
            ))}
          </div>
        </div>
      )}
      {offViewportClicks > 0 && (
        <EuiText size="xs" color="subdued" data-test-subj="digitalExperienceClickMapOffViewport">
          {i18n.translate('xpack.digitalExperience.clickMap.offViewport', {
            defaultMessage:
              '{clicks, plural, one {# click} other {# clicks}} fall outside the page the map draws and are not shown.',
            values: { clicks: offViewportClicks },
          })}
        </EuiText>
      )}
    </div>
  );
}
