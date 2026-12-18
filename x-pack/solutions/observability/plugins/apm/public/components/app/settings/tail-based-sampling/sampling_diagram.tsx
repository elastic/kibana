/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { useEuiTheme } from '@elastic/eui';

type TraceKind = 'error' | 'slow' | 'routine';

const E: TraceKind = 'error';
const S: TraceKind = 'slow';
const R: TraceKind = 'routine';

// Dot grids, row by row, as in the design.
const EVERY_TRACE: TraceKind[][] = [
  [E, S, R, R, R],
  [S, R, E, R, R],
  [R, R, S, R, E],
  [R, R, R, S, R],
];
const KEPT: TraceKind[][] = [
  [E, S, S, R],
  [S, E, S, R],
  [S, E, S, E],
];
const DROPPED: TraceKind[][] = [
  [R, R, R, R],
  [R, R, R, R],
];

const DOT_RADIUS = 6;
const DOT_GAP = 18;
const ARROW_ID = 'tailSamplingDiagramArrow';

function DotGrid({
  rows,
  x,
  y,
  colors,
}: {
  rows: TraceKind[][];
  x: number;
  y: number;
  colors: Record<TraceKind, string>;
}) {
  return (
    <>
      {rows.flatMap((row, rowIndex) =>
        row.map((kind, columnIndex) => (
          <circle
            key={`${rowIndex}-${columnIndex}`}
            cx={x + columnIndex * DOT_GAP}
            cy={y + rowIndex * DOT_GAP}
            r={DOT_RADIUS}
            fill={colors[kind]}
          />
        ))
      )}
    </>
  );
}

export function SamplingDiagram() {
  const { euiTheme } = useEuiTheme();

  const colors: Record<TraceKind, string> = {
    error: euiTheme.colors.vis.euiColorVisDanger0,
    slow: euiTheme.colors.vis.euiColorVisWarning0,
    routine: euiTheme.colors.lightShade,
  };
  const textColor = euiTheme.colors.textParagraph;
  const subduedTextColor = euiTheme.colors.textSubdued;
  const arrowColor = euiTheme.colors.mediumShade;

  const labelProps = { textAnchor: 'middle' as const, fontSize: 16, fill: textColor };
  const policyLineProps = { textAnchor: 'middle' as const, fontSize: 15, fill: textColor };
  const legendProps = { textAnchor: 'start' as const, fontSize: 15, fill: subduedTextColor };
  const arrowProps = {
    stroke: arrowColor,
    strokeWidth: 1.25,
    markerEnd: `url(#${ARROW_ID})`,
  };

  return (
    <svg
      viewBox="0 0 680 236"
      role="img"
      aria-label={i18n.translate('xpack.apm.tailBasedSampling.diagram.ariaLabel', {
        defaultMessage:
          'Diagram: every trace goes through the sampling policies, which keep some traces and drop the rest',
      })}
      css={css`
        display: block;
        width: 100%;
        height: auto;
        font-family: ${euiTheme.font.family};
      `}
    >
      <defs>
        <marker
          id={ARROW_ID}
          markerWidth="8"
          markerHeight="8"
          refX="7"
          refY="4"
          orient="auto"
        >
          <path d="M0,0 L8,4 L0,8 Z" fill={arrowColor} />
        </marker>
      </defs>

      {/* Every trace */}
      <text x={72} y={28} {...labelProps}>
        {i18n.translate('xpack.apm.tailBasedSampling.diagram.everyTrace', {
          defaultMessage: 'Every trace',
        })}
      </text>
      <DotGrid rows={EVERY_TRACE} x={36} y={42} colors={colors} />

      <line x1={148} y1={86} x2={196} y2={86} {...arrowProps} />

      {/* Policies */}
      <rect
        x={208}
        y={36}
        width={196}
        height={124}
        rx={16}
        fill={euiTheme.colors.backgroundBasePlain}
        stroke={euiTheme.colors.borderBasePrimary}
        strokeWidth={1.5}
      />
      <text x={306} y={68} {...labelProps} fontSize={17} fontWeight={600}>
        {i18n.translate('xpack.apm.tailBasedSampling.diagram.policies', {
          defaultMessage: 'Policies',
        })}
      </text>
      <text x={306} y={94} {...policyLineProps}>
        {i18n.translate('xpack.apm.tailBasedSampling.diagram.errorKeep', {
          defaultMessage: 'Error: keep',
        })}
      </text>
      <text x={306} y={114} {...policyLineProps}>
        {i18n.translate('xpack.apm.tailBasedSampling.diagram.slowKeep', {
          defaultMessage: 'Slow: keep',
        })}
      </text>
      <text x={306} y={134} {...policyLineProps}>
        {i18n.translate('xpack.apm.tailBasedSampling.diagram.randomKeep', {
          defaultMessage: 'Random 10%: keep',
        })}
      </text>

      <line x1={416} y1={78} x2={470} y2={64} {...arrowProps} />
      <line x1={416} y1={128} x2={478} y2={156} {...arrowProps} />

      {/* Kept */}
      <text x={546} y={28} {...labelProps}>
        {i18n.translate('xpack.apm.tailBasedSampling.diagram.kept', {
          defaultMessage: 'Kept',
        })}
      </text>
      <DotGrid rows={KEPT} x={492} y={42} colors={colors} />

      {/* Dropped */}
      <text x={546} y={128} {...labelProps}>
        {i18n.translate('xpack.apm.tailBasedSampling.diagram.dropped', {
          defaultMessage: 'Dropped',
        })}
      </text>
      <DotGrid rows={DROPPED} x={492} y={146} colors={colors} />

      {/* Legend */}
      <circle cx={36} cy={214} r={DOT_RADIUS} fill={colors.error} />
      <text x={50} y={219} {...legendProps}>
        {i18n.translate('xpack.apm.tailBasedSampling.diagram.legendError', {
          defaultMessage: 'Error',
        })}
      </text>
      <circle cx={128} cy={214} r={DOT_RADIUS} fill={colors.slow} />
      <text x={142} y={219} {...legendProps}>
        {i18n.translate('xpack.apm.tailBasedSampling.diagram.legendSlow', {
          defaultMessage: 'Slow',
        })}
      </text>
      <circle cx={220} cy={214} r={DOT_RADIUS} fill={colors.routine} />
      <text x={234} y={219} {...legendProps}>
        {i18n.translate('xpack.apm.tailBasedSampling.diagram.legendRoutine', {
          defaultMessage: 'Routine',
        })}
      </text>
    </svg>
  );
}
