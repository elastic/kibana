/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IconType, UseEuiTheme } from '@elastic/eui';
import {
  EuiBadge,
  EuiIcon,
  EuiPanel,
  EuiSpacer,
  EuiText,
  euiCanAnimate,
  euiMinBreakpoint,
} from '@elastic/eui';
import type { SerializedStyles } from '@emotion/react';
import { css, keyframes } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import React, { useRef } from 'react';

const texts = {
  conversations: {
    title: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.conversations', {
      defaultMessage: 'Agent conversations',
    }),
    subtitle: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.memory', {
      defaultMessage: 'Memory',
    }),
  },
  dreaming: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.dreaming', {
    defaultMessage: 'Dreaming',
  }),
  data: {
    title: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.data', {
      defaultMessage: 'Your data and apps',
    }),
    subtitle: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.sources', {
      defaultMessage: 'Sources',
    }),
  },
  automations: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.automations', {
    defaultMessage: 'Automations',
  }),
  knowledge: {
    title: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.knowledge', {
      defaultMessage: 'Knowledge documents',
    }),
    subtitle: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.storedHere', {
      defaultMessage: 'Stored in this AI index',
    }),
  },
  agents: {
    title: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.agents', {
      defaultMessage: 'Your agents',
    }),
    subtitle: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.searchFirst', {
      defaultMessage: 'Search before answering',
    }),
  },
};

// The picture shows a flow that the boxes' words alone don't tell, so screen readers get it as one sentence.
const withMemoryLabel = i18n.translate(
  'xpack.contextEngine.setupWizard.getStarted.diagram.withMemoryLabel',
  {
    defaultMessage:
      'Agent conversations go through dreaming, and your data and apps go through automations. Both become knowledge documents stored in this AI index. Your agents search them before answering.',
  }
);

const withoutMemoryLabel = i18n.translate(
  'xpack.contextEngine.setupWizard.getStarted.diagram.withoutMemoryLabel',
  {
    defaultMessage:
      'Your data and apps go through automations and become knowledge documents stored in this AI index. Your agents search them before answering.',
  }
);

type ThemedStyle = (euiThemeContext: UseEuiTheme) => SerializedStyles;

/** Boxes and lines side by side need room, so narrower screens show the boxes stacked. */
const wide = (euiThemeContext: UseEuiTheme) => euiMinBreakpoint(euiThemeContext, 'm');

/** The gap between the memory row and the sources row. Both curves meet in its middle. */
const getRowGap = ({ euiTheme }: UseEuiTheme) => euiTheme.size.l;
/**
 * The space between a source box and Knowledge documents: a straight part with the label, then the
 * curve. The straight part is wide enough that the curve starts after the label.
 */
const getJoinWidth = ({ euiTheme }: UseEuiTheme) =>
  `calc(${euiTheme.size.xxxxl} * 2 + ${euiTheme.size.xxxl})`;
const getCurveWidth = ({ euiTheme }: UseEuiTheme) => euiTheme.size.xxxxl;
/** The space between Knowledge documents and Your agents. */
const getLineGapWidth = ({ euiTheme }: UseEuiTheme) => `calc(${euiTheme.size.xxl} * 2)`;

/*
 * A curve is an S from the start of its box to the opposite corner. Its control points are the same
 * as the CSS easing below, so a dot that moves sideways at a steady speed and up or down with that
 * easing stays on the curve at any box size.
 */
const CURVE_EASING = 'cubic-bezier(0.42, 0, 0.58, 1)';
const DOWN_CURVE_PATH = 'M0,0 C42,0 58,100 100,100';
const UP_CURVE_PATH = 'M0,100 C42,100 58,0 100,0';

/** The dot moves on a line from `startMs` for `lengthMs`, and again every `periodMs`. */
interface DotTiming {
  startMs: number;
  lengthMs: number;
  periodMs: number;
}

interface DotMove {
  from: string;
  to: string;
  /** Without motion, the dot stays here: the middle of its line. */
  resting: string;
  easing: string;
}

// A track is as big as its line, so moving it by 100% of its size moves the dot to the line's end.
const moveRight: DotMove = {
  from: 'translateX(0)',
  to: 'translateX(100%)',
  resting: 'translateX(50%)',
  easing: 'linear',
};
const moveDown: DotMove = {
  from: 'translateY(0)',
  to: 'translateY(100%)',
  resting: 'translateY(50%)',
  easing: CURVE_EASING,
};
const moveUp: DotMove = {
  from: 'translateY(100%)',
  to: 'translateY(0)',
  resting: 'translateY(50%)',
  easing: CURVE_EASING,
};

/** Moves the dot in the first `movingPercent` of the cycle, then hides it until its next turn. */
const getMoveKeyframes = ({ from, to, easing }: DotMove, movingPercent: number) => keyframes`
  0% { opacity: 1; transform: ${from}; animation-timing-function: ${easing}; }
  ${movingPercent}% { opacity: 1; transform: ${to}; }
  ${movingPercent + 0.01}%, 100% { opacity: 0; transform: ${to}; }
`;

/** Runs before the dots stop, so the motion ends within 5 seconds (WCAG 2.2.2, Pause, Stop, Hide). */
const DOT_RUNS = 2;

const getTrackStyle = (
  move: DotMove,
  { startMs, lengthMs, periodMs }: DotTiming
): SerializedStyles => {
  const moveKeyframes = getMoveKeyframes(move, Number(((lengthMs / periodMs) * 100).toFixed(3)));
  // A negative delay starts the cycle at once, already `startMs` in. That uses up one cycle, so the
  // animation plays one more. After the last one, the dot stays hidden.
  const delayMs = startMs - periodMs;

  return css`
    position: absolute;
    inset: 0;
    transform: ${move.resting};

    ${euiCanAnimate} {
      animation: ${moveKeyframes} ${periodMs}ms linear ${delayMs}ms ${DOT_RUNS + 1} forwards;
    }
  `;
};

const getDotStyle =
  (top: '0' | '50%'): ThemedStyle =>
  ({ euiTheme }) =>
    css`
      &::before {
        content: '';
        position: absolute;
        top: ${top};
        left: 0;
        width: ${euiTheme.size.s};
        height: ${euiTheme.size.s};
        border-radius: 50%;
        background-color: ${euiTheme.colors.primary};
        transform: translate(-50%, -50%);
      }
    `;

const dotOnStraightLine = getDotStyle('50%');
const dotOnCurve = getDotStyle('0');

interface StraightDot {
  track: SerializedStyles;
}

interface CurveDot {
  sideways: SerializedStyles;
  upOrDown: SerializedStyles;
}

const getStraightDot = (timing: DotTiming): StraightDot => ({
  track: getTrackStyle(moveRight, timing),
});

const getCurveDot = (direction: 'down' | 'up', timing: DotTiming): CurveDot => ({
  sideways: getTrackStyle(moveRight, timing),
  upOrDown: getTrackStyle(direction === 'down' ? moveDown : moveUp, timing),
});

/*
 * Dots run from the source boxes to Your agents, one line after another. With memory, both rows run
 * side by side and their dots meet where the curves join, so one dot goes on. Each run ends with a
 * short pause. Every line takes the time its length needs, so the dot keeps one speed.
 */
const DOT_SPEED_PX_PER_S = 160;
const PAUSE_MS = 250;
// Line lengths in px, from the widths above (EUI sizes are fixed px). The curve also depends on the
// box height, so its length is an estimate.
const JOIN_PX = 176;
const CURVE_WIDTH_PX = 64;
const CURVE_PX = 88;
const STRAIGHT_PX = JOIN_PX - CURVE_WIDTH_PX;
const TO_AGENTS_PX = 80;

const toMs = (px: number): number => Math.round((px / DOT_SPEED_PX_PER_S) * 1000);

const STRAIGHT_MS = toMs(STRAIGHT_PX);
const CURVE_MS = toMs(CURVE_PX);
const TO_AGENTS_MS = toMs(TO_AGENTS_PX);
const WITH_MEMORY_RUN_MS = STRAIGHT_MS + CURVE_MS + TO_AGENTS_MS + PAUSE_MS;

// Both rows use the same timing, so their dots move side by side.
const withMemoryDots = {
  straight: getStraightDot({ startMs: 0, lengthMs: STRAIGHT_MS, periodMs: WITH_MEMORY_RUN_MS }),
  curveDown: getCurveDot('down', {
    startMs: STRAIGHT_MS,
    lengthMs: CURVE_MS,
    periodMs: WITH_MEMORY_RUN_MS,
  }),
  curveUp: getCurveDot('up', {
    startMs: STRAIGHT_MS,
    lengthMs: CURVE_MS,
    periodMs: WITH_MEMORY_RUN_MS,
  }),
  toAgents: getStraightDot({
    startMs: STRAIGHT_MS + CURVE_MS,
    lengthMs: TO_AGENTS_MS,
    periodMs: WITH_MEMORY_RUN_MS,
  }),
};

// Without memory, the one row goes straight into Knowledge documents.
const FULL_JOIN_MS = toMs(JOIN_PX);
const WITHOUT_MEMORY_RUN_MS = FULL_JOIN_MS + TO_AGENTS_MS + PAUSE_MS;
const withoutMemoryDots = {
  straight: getStraightDot({ startMs: 0, lengthMs: FULL_JOIN_MS, periodMs: WITHOUT_MEMORY_RUN_MS }),
  toAgents: getStraightDot({
    startMs: FULL_JOIN_MS,
    lengthMs: TO_AGENTS_MS,
    periodMs: WITHOUT_MEMORY_RUN_MS,
  }),
};

/** On narrow screens, the source boxes sit side by side, with their label under each. */
const getDiagramStyle =
  ({
    wideRowCount,
    narrowColumnCount,
  }: {
    wideRowCount: number;
    narrowColumnCount: number;
  }): ThemedStyle =>
  (euiThemeContext) => {
    const { euiTheme } = euiThemeContext;
    return css`
      display: grid;
      grid-template-columns: repeat(${narrowColumnCount}, minmax(0, 1fr));
      gap: ${euiTheme.size.s};

      ${wide(euiThemeContext)} {
        grid-template-columns:
          minmax(0, 1fr) ${getJoinWidth(euiThemeContext)} minmax(0, 1fr)
          ${getLineGapWidth(euiThemeContext)} minmax(0, 1fr);
        /* Equal rows, so the middle of the gap between them is the middle of the diagram. */
        grid-template-rows: repeat(${wideRowCount}, 1fr);
        row-gap: ${getRowGap(euiThemeContext)};
        column-gap: 0;
      }
    `;
  };

// Lines only make sense side by side, so narrow screens show no lines.
const connectorStyle = (euiThemeContext: UseEuiTheme) => css`
  display: none;

  ${wide(euiThemeContext)} {
    display: block;
    position: relative;
  }
`;

const straightLineStyle = ({ euiTheme }: UseEuiTheme) => css`
  position: absolute;
  top: 50%;
  left: 0;
  height: ${euiTheme.border.width.thick};
  margin-top: calc(${euiTheme.border.width.thick} / -2);
  background-color: ${euiTheme.colors.borderBasePlain};
`;

const fullWidthStyle = css`
  right: 0;
`;

const beforeCurveStyle = (euiThemeContext: UseEuiTheme) => css`
  right: ${getCurveWidth(euiThemeContext)};
`;

const curveBoxStyle = (euiThemeContext: UseEuiTheme) => css`
  position: absolute;
  left: calc(100% - ${getCurveWidth(euiThemeContext)});
  right: 0;
`;

// From the middle of the row down (or up) to the middle of the gap between the rows.
const downCurveStyle = (euiThemeContext: UseEuiTheme) => css`
  top: 50%;
  bottom: calc(${getRowGap(euiThemeContext)} / -2);
`;

const upCurveStyle = (euiThemeContext: UseEuiTheme) => css`
  top: calc(${getRowGap(euiThemeContext)} / -2);
  bottom: 50%;
`;

// The curve is stretched to its box, so its stroke keeps its width (`non-scaling-stroke`).
const curveSvgStyle = css`
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
`;

const curvePathStyle = ({ euiTheme }: UseEuiTheme) => css`
  fill: none;
  stroke: ${euiTheme.colors.borderBasePlain};
  stroke-width: ${euiTheme.border.width.thick};
`;

/*
 * On wide screens, the label shares the line's grid cell and sits on the line. It comes after the
 * line and is positioned too, so it covers the line and the dot passes behind it.
 */
const lineLabelStyle = (euiThemeContext: UseEuiTheme) => css`
  position: relative;
  justify-self: center;

  ${wide(euiThemeContext)} {
    align-self: center;
    justify-self: start;
    margin-left: ${euiThemeContext.euiTheme.size.s};
  }
`;

const StraightLine = ({ dot, isFullWidth }: { dot: StraightDot; isFullWidth: boolean }) => (
  <div css={[straightLineStyle, isFullWidth ? fullWidthStyle : beforeCurveStyle]}>
    <span css={[dot.track, dotOnStraightLine]} />
  </div>
);

const Curve = ({ direction, dot }: { direction: 'down' | 'up'; dot: CurveDot }) => (
  <div css={[curveBoxStyle, direction === 'down' ? downCurveStyle : upCurveStyle]}>
    <svg css={curveSvgStyle} viewBox="0 0 100 100" preserveAspectRatio="none">
      <path
        css={curvePathStyle}
        d={direction === 'down' ? DOWN_CURVE_PATH : UP_CURVE_PATH}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
    <span css={dot.sideways}>
      <span css={[dot.upOrDown, dotOnCurve]} />
    </span>
  </div>
);

/**
 * The line from a source box toward Knowledge documents. With memory, it ends in a curve to the
 * middle of the gap between the rows, where both lines meet.
 */
const Join = ({
  cell,
  curve,
}: {
  cell: ThemedStyle;
  curve?: { direction: 'down' | 'up'; dot: CurveDot };
}) => (
  <div css={[connectorStyle, cell]} aria-hidden={true}>
    <StraightLine
      dot={curve ? withMemoryDots.straight : withoutMemoryDots.straight}
      isFullWidth={curve === undefined}
    />
    {curve && <Curve {...curve} />}
  </div>
);

/** What happens on the way from a source box: on its line, or under the box on narrow screens. */
const LineLabel = ({
  label,
  cell,
  testSubj,
}: {
  label: string;
  cell: ThemedStyle;
  testSubj: string;
}) => (
  <span css={[lineLabelStyle, cell]} data-test-subj={`contextSetupWizardDiagram-${testSubj}`}>
    <EuiBadge color="hollow">{label}</EuiBadge>
  </span>
);

/** The line from Knowledge documents to Your agents. */
const ToAgents = ({ cell, dot }: { cell: ThemedStyle; dot: StraightDot }) => (
  <div css={[connectorStyle, cell]} aria-hidden={true}>
    <StraightLine dot={dot} isFullWidth />
  </div>
);

/*
 * A box keeps its content in the middle when its row is taller. Boxes can be narrow (side by side
 * on a phone), so a long word breaks with a hyphen where the language allows it, else anywhere,
 * instead of spilling out of the box.
 */
const boxStyle = css`
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  min-width: 0;
  overflow-wrap: anywhere;
  hyphens: auto;
`;

const Box = ({
  icon,
  title,
  subtitle,
  cell,
  testSubj,
}: {
  icon: IconType;
  title: string;
  subtitle: string;
  cell: ThemedStyle;
  testSubj: string;
}) => (
  <EuiPanel
    css={[boxStyle, cell]}
    hasBorder
    hasShadow={false}
    paddingSize="m"
    data-test-subj={`contextSetupWizardDiagram-${testSubj}`}
  >
    <EuiIcon type={icon} color="primary" aria-hidden={true} />
    <EuiSpacer size="s" />
    <EuiText size="s">
      <strong>{title}</strong>
    </EuiText>
    <EuiText size="xs" color="subdued">
      {subtitle}
    </EuiText>
  </EuiPanel>
);

interface GridPlace {
  column: number | string;
  row: number | string;
}

/**
 * Where an item sits on narrow and on wide screens. Left out on narrow: the item is hidden there.
 * `isCentered`: a box that spans both wide rows sits in the middle, where the curves meet.
 */
const gridCell =
  ({
    narrow,
    wide: widePlace,
    isCentered = false,
  }: {
    narrow?: GridPlace;
    wide: GridPlace;
    isCentered?: boolean;
  }): ThemedStyle =>
  (euiThemeContext) =>
    css({
      ...(narrow && { gridColumn: narrow.column, gridRow: narrow.row }),
      [wide(euiThemeContext)]: {
        gridColumn: widePlace.column,
        gridRow: widePlace.row,
        ...(isCentered && { alignSelf: 'center' }),
      },
    });

const ALL = '1 / -1';

/**
 * How an AI index gets its knowledge: memory and sources flow into knowledge documents, which
 * agents search. Only a picture, nothing in it is clickable.
 */
export const GetStartedDiagram = ({ isMemoryEnabled }: { isMemoryEnabled: boolean }) => {
  const diagramRef = useRef<HTMLDivElement>(null);

  // The dots stop after a few runs. Moving the mouse over the picture plays them again.
  const replayDots = () => {
    const animations = diagramRef.current?.getAnimations?.({ subtree: true }) ?? [];
    if (animations.length > 0 && animations.every(({ playState }) => playState === 'finished')) {
      animations.forEach((animation) => animation.play());
    }
  };

  // With memory, sources are the second wide row and the second narrow column.
  const sources = isMemoryEnabled ? 2 : 1;
  // After the join, a wide box spans both rows. Narrow, it spans both columns.
  const afterJoinRow = isMemoryEnabled ? ALL : 1;

  return (
    // Hovering only replays the dots, so the wrapper needs no role or keyboard access.
    <div ref={diagramRef} onMouseEnter={replayDots}>
      <div
        css={getDiagramStyle({ wideRowCount: sources, narrowColumnCount: sources })}
        role="img"
        aria-label={isMemoryEnabled ? withMemoryLabel : withoutMemoryLabel}
        data-test-subj="contextSetupWizardDiagram"
      >
        {isMemoryEnabled && (
          <>
            <Box
              icon="comment"
              {...texts.conversations}
              cell={gridCell({ narrow: { column: 1, row: 1 }, wide: { column: 1, row: 1 } })}
              testSubj="memory"
            />
            <Join
              cell={gridCell({ wide: { column: 2, row: 1 } })}
              curve={{ direction: 'down', dot: withMemoryDots.curveDown }}
            />
            <LineLabel
              label={texts.dreaming}
              cell={gridCell({ narrow: { column: 1, row: 2 }, wide: { column: 2, row: 1 } })}
              testSubj="dreaming"
            />
          </>
        )}
        <Box
          icon="database"
          {...texts.data}
          cell={gridCell({
            narrow: { column: sources, row: 1 },
            wide: { column: 1, row: sources },
          })}
          testSubj="sources"
        />
        <Join
          cell={gridCell({ wide: { column: 2, row: sources } })}
          curve={isMemoryEnabled ? { direction: 'up', dot: withMemoryDots.curveUp } : undefined}
        />
        <LineLabel
          label={texts.automations}
          cell={gridCell({
            narrow: { column: sources, row: 2 },
            wide: { column: 2, row: sources },
          })}
          testSubj="automations"
        />
        <Box
          icon="document"
          {...texts.knowledge}
          cell={gridCell({
            narrow: { column: ALL, row: 3 },
            wide: { column: 3, row: afterJoinRow },
            isCentered: isMemoryEnabled,
          })}
          testSubj="knowledge"
        />
        <ToAgents
          cell={gridCell({ wide: { column: 4, row: afterJoinRow } })}
          dot={isMemoryEnabled ? withMemoryDots.toAgents : withoutMemoryDots.toAgents}
        />
        <Box
          icon="sparkles"
          {...texts.agents}
          cell={gridCell({
            narrow: { column: ALL, row: 4 },
            wide: { column: 5, row: afterJoinRow },
            isCentered: isMemoryEnabled,
          })}
          testSubj="agents"
        />
      </div>
    </div>
  );
};
