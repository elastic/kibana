/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useLayoutEffect, useMemo, useState } from 'react';
import { useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  EXIT_LABEL,
  OTHER_PAGES_LABEL,
  type JourneyNode,
  type JourneyResult,
} from '../../../common/journey';
import { useFormatters } from '../../hooks/use_formatters';
import { layoutSankey } from './sankey_layout';

const HEIGHT_PX = 420;
const NODE_WIDTH_PX = 12;
const NODE_PADDING_PX = 14;
const HEADER_PX = 24;
const LABEL_ROOM_PX = 200;
const LABEL_MIN_HEIGHT_PX = 14;

export const journeyNodeLabel = (node: JourneyNode): string =>
  node.kind === 'page' ? node.page : node.kind === 'other' ? OTHER_PAGES_LABEL : EXIT_LABEL;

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
 * The journey as a flow: a column per step with the pages users are on, and ribbons as thick as the
 * sessions that move from one page to the next, ending in the exits of those who leave.
 */
export function JourneySankey({ journey }: { journey: JourneyResult }) {
  const { euiTheme } = useEuiTheme();
  const { formatNumber, formatPercent } = useFormatters();
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const containerWidth = useElementWidth(container);
  const columnsWidth = Math.max(containerWidth - LABEL_ROOM_PX, 0);
  const layout = useMemo(
    () =>
      layoutSankey(journey, {
        width: columnsWidth,
        height: HEIGHT_PX,
        nodeWidth: NODE_WIDTH_PX,
        nodePadding: NODE_PADDING_PX,
      }),
    [journey, columnsWidth]
  );
  const colorOf = (node: JourneyNode): string =>
    node.kind === 'exit'
      ? euiTheme.colors.danger
      : node.kind === 'other'
      ? euiTheme.colors.mediumShade
      : euiTheme.colors.vis.euiColorVis1;

  return (
    <div ref={setContainer} data-test-subj="digitalExperienceJourneySankey">
      {containerWidth > 0 && (
        <svg
          width={containerWidth}
          height={HEIGHT_PX + HEADER_PX + NODE_PADDING_PX}
          role="img"
          aria-label={i18n.translate('xpack.digitalExperience.journeys.sankeyLabel', {
            defaultMessage: 'Pages users view after {page}',
            values: { page: journey.startPage },
          })}
        >
          <g transform={`translate(${NODE_WIDTH_PX / 2}, ${HEADER_PX})`}>
            {Array.from({ length: layout.columns }, (_, step) => (
              <text
                key={step}
                x={layout.columns > 1 ? (step * (columnsWidth - NODE_WIDTH_PX)) / (layout.columns - 1) : 0}
                y={-8}
                fontSize={12}
                fill={euiTheme.colors.subduedText}
              >
                {step === 0
                  ? i18n.translate('xpack.digitalExperience.journeys.startColumn', {
                      defaultMessage: 'Start',
                    })
                  : i18n.translate('xpack.digitalExperience.journeys.stepColumn', {
                      defaultMessage: 'Step {step}',
                      values: { step },
                    })}
              </text>
            ))}
            {layout.ribbons.map(({ link, path, thickness, source, target }) => (
              <path
                key={`${link.source}>${link.target}`}
                d={path}
                fill="none"
                stroke={colorOf(target.node.kind === 'exit' ? target.node : source.node)}
                strokeOpacity={0.3}
                strokeWidth={thickness}
                data-test-subj="digitalExperienceJourneyRibbon"
              >
                <title>
                  {i18n.translate('xpack.digitalExperience.journeys.ribbonTitle', {
                    defaultMessage: '{from} to {to}: {sessions} sessions ({share} of those on {from})',
                    values: {
                      from: journeyNodeLabel(source.node),
                      to: journeyNodeLabel(target.node),
                      sessions: formatNumber(link.sessions),
                      share: formatPercent(link.sessions / source.node.sessions),
                    },
                  })}
                </title>
              </path>
            ))}
            {layout.boxes.map(({ node, x, y, height }) => {
              const onLastColumn = node.step === layout.columns - 1 && layout.columns > 1;
              return (
                <g key={node.id} data-test-subj={`digitalExperienceJourneyNode-${node.id}`}>
                  <rect
                    x={x}
                    y={y}
                    width={NODE_WIDTH_PX}
                    height={height}
                    rx={2}
                    fill={colorOf(node)}
                  >
                    <title>
                      {i18n.translate('xpack.digitalExperience.journeys.nodeTitle', {
                        defaultMessage: '{page}: {sessions} sessions ({share} of {total})',
                        values: {
                          page: journeyNodeLabel(node),
                          sessions: formatNumber(node.sessions),
                          share: formatPercent(node.sessions / journey.sessions),
                          total: formatNumber(journey.sessions),
                        },
                      })}
                    </title>
                  </rect>
                  {height >= LABEL_MIN_HEIGHT_PX && (
                    <text
                      x={onLastColumn ? x - 6 : x + NODE_WIDTH_PX + 6}
                      y={y + height / 2}
                      dominantBaseline="middle"
                      textAnchor={onLastColumn ? 'end' : 'start'}
                      fontSize={12}
                      fill={euiTheme.colors.text}
                      stroke={euiTheme.colors.backgroundBasePlain}
                      strokeWidth={3}
                      paintOrder="stroke"
                    >
                      {journeyNodeLabel(node)} • {formatNumber(node.sessions)}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      )}
    </div>
  );
}
