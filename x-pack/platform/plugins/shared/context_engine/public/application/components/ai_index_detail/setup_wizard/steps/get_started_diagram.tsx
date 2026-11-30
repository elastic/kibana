/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UseEuiTheme } from '@elastic/eui';
import { EuiPanel, EuiText, euiCanAnimate, euiMinBreakpoint } from '@elastic/eui';
import type { SerializedStyles } from '@emotion/react';
import { css, keyframes } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import React from 'react';

const texts = {
  conversations: {
    title: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.conversations', {
      defaultMessage: 'Agent conversations',
    }),
    subtitle: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.memory', {
      defaultMessage: 'Memory',
    }),
  },
  dreaming: {
    title: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.dreaming', {
      defaultMessage: 'Dreaming',
    }),
  },
  data: {
    title: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.data', {
      defaultMessage: 'Your data and apps',
    }),
    subtitle: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.sources', {
      defaultMessage: 'Sources',
    }),
  },
  automations: {
    title: i18n.translate('xpack.contextEngine.setupWizard.getStarted.diagram.automations', {
      defaultMessage: 'Automations',
    }),
  },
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

const DOT_DURATION = '2s';

type FlowDirection = 'right' | 'down' | 'up';

type ThemedStyle = (euiThemeContext: UseEuiTheme) => SerializedStyles;

// The track is as long as its line, so moving it by 100% of its size moves the dot to the line's end.
const getMoveDot = (from: string, to: string) => keyframes`
  0% { opacity: 0; transform: ${from}; }
  20% { opacity: 1; }
  80% { opacity: 1; }
  100% { opacity: 0; transform: ${to}; }
`;

const moveDot: Record<FlowDirection, ReturnType<typeof keyframes>> = {
  right: getMoveDot('translateX(0)', 'translateX(100%)'),
  down: getMoveDot('translateY(0)', 'translateY(100%)'),
  up: getMoveDot('translateY(100%)', 'translateY(0)'),
};

// Without motion, the dot stays in the middle of its line.
const restingDot: Record<FlowDirection, string> = {
  right: 'translateX(50%)',
  down: 'translateY(50%)',
  up: 'translateY(50%)',
};

/** Boxes and lines side by side need room, so narrower screens show the boxes stacked. */
const wide = (euiThemeContext: UseEuiTheme) => euiMinBreakpoint(euiThemeContext, 'm');

/** The gap between the memory row and the sources row. Both branches meet in its middle. */
const getRowGap = ({ euiTheme }: UseEuiTheme) => euiTheme.size.m;

const getDiagramStyle =
  (rowCount: number): ThemedStyle =>
  (euiThemeContext) => {
    const { euiTheme } = euiThemeContext;
    return css`
      display: flex;
      flex-direction: column;
      gap: ${euiTheme.size.s};

      ${wide(euiThemeContext)} {
        display: grid;
        grid-template-columns:
          minmax(0, 1fr) ${euiTheme.size.xxl} minmax(0, 1fr) ${euiTheme.size.xxl}
          minmax(0, 1fr) ${euiTheme.size.xxl} minmax(0, 1fr);
        /* Equal rows, so the middle of the gap between them is the middle of the diagram. */
        grid-template-rows: repeat(${rowCount}, 1fr);
        row-gap: ${getRowGap(euiThemeContext)};
        column-gap: 0;
      }
    `;
  };

const connectorStyle = (euiThemeContext: UseEuiTheme) => css`
  display: none;

  ${wide(euiThemeContext)} {
    display: block;
    position: relative;
  }
`;

const lineStyle = ({ euiTheme }: UseEuiTheme) => css`
  position: absolute;
  background-color: ${euiTheme.colors.borderBasePlain};
`;

const arrowHeadStyle = ({ euiTheme }: UseEuiTheme) => css`
  &::after {
    content: '';
    position: absolute;
    right: 0;
    top: 50%;
    transform: translateY(-50%);
    border-style: solid;
    border-width: ${euiTheme.size.xs} 0 ${euiTheme.size.xs} ${euiTheme.size.s};
    border-color: transparent transparent transparent ${euiTheme.colors.borderBasePlain};
  }
`;

const getDotTrackStyle =
  (direction: FlowDirection): ThemedStyle =>
  ({ euiTheme }) =>
    css`
      position: absolute;
      inset: 0;
      transform: ${restingDot[direction]};

      &::before {
        content: '';
        position: absolute;
        ${direction === 'right' ? 'top: 50%; left: 0;' : 'top: 0; left: 50%;'}
        width: ${euiTheme.size.s};
        height: ${euiTheme.size.s};
        border-radius: 50%;
        background-color: ${euiTheme.colors.primary};
        transform: translate(-50%, -50%);
      }

      ${euiCanAnimate} {
        animation: ${moveDot[direction]} ${DOT_DURATION} linear infinite;
      }
    `;

const dotTrackStyles: Record<FlowDirection, ThemedStyle> = {
  right: getDotTrackStyle('right'),
  down: getDotTrackStyle('down'),
  up: getDotTrackStyle('up'),
};

// The dot stops where the arrowhead starts, so it doesn't cover it.
const stopBeforeArrowHeadStyle = ({ euiTheme }: UseEuiTheme) => css`
  right: ${euiTheme.size.s};
`;

/** Where a line sits in its connector cell. Values may depend on the theme. */
type Edges<Keys extends string> = Record<Keys, (euiThemeContext: UseEuiTheme) => string>;

const at = (value: string) => (): string => value;

const horizontalLine =
  ({ left, right, top }: Edges<'left' | 'right' | 'top'>): ThemedStyle =>
  (euiThemeContext) => {
    const thickness = euiThemeContext.euiTheme.border.width.thick;
    return css`
      left: ${left(euiThemeContext)};
      right: ${right(euiThemeContext)};
      top: ${top(euiThemeContext)};
      height: ${thickness};
      margin-top: calc(${thickness} / -2);
    `;
  };

const verticalLine =
  ({ top, bottom }: Edges<'top' | 'bottom'>): ThemedStyle =>
  (euiThemeContext) => {
    const thickness = euiThemeContext.euiTheme.border.width.thick;
    return css`
      left: 50%;
      top: ${top(euiThemeContext)};
      bottom: ${bottom(euiThemeContext)};
      width: ${thickness};
      margin-left: calc(${thickness} / -2);
    `;
  };

// Past the cell's edge by half the row gap, so it reaches the middle of the gap.
const intoRowGap = (euiThemeContext: UseEuiTheme) => `calc(${getRowGap(euiThemeContext)} / -2)`;

const fullWidth = horizontalLine({ left: at('0'), right: at('0'), top: at('50%') });
const toMiddle = horizontalLine({ left: at('0'), right: at('50%'), top: at('50%') });
const downToRowGap = verticalLine({ top: at('50%'), bottom: intoRowGap });
const upToRowGap = verticalLine({ top: intoRowGap, bottom: at('50%') });
const outOfRowGap = horizontalLine({
  left: at('50%'),
  right: at('0'),
  top: (euiThemeContext) => `calc(100% + ${getRowGap(euiThemeContext)} / 2)`,
});

const FlowLine = ({
  direction,
  placement,
  hasArrowHead = false,
}: {
  direction: FlowDirection;
  placement: ThemedStyle;
  hasArrowHead?: boolean;
}) => (
  <div css={[lineStyle, placement, hasArrowHead && arrowHeadStyle]}>
    <span css={[dotTrackStyles[direction], hasArrowHead && stopBeforeArrowHeadStyle]} />
  </div>
);

/** A straight arrow from the box on the left to the box on the right. */
const Arrow = ({ cell }: { cell: ThemedStyle }) => (
  <div css={[connectorStyle, cell]} aria-hidden={true}>
    <FlowLine direction="right" placement={fullWidth} hasArrowHead />
  </div>
);

/**
 * The upper half of the join of memory and sources: it turns down to the middle of the gap between
 * the rows, where one arrow goes on to the knowledge documents.
 */
const UpperJoin = ({ cell }: { cell: ThemedStyle }) => (
  <div css={[connectorStyle, cell]} aria-hidden={true}>
    <FlowLine direction="right" placement={toMiddle} />
    <FlowLine direction="down" placement={downToRowGap} />
    <FlowLine direction="right" placement={outOfRowGap} hasArrowHead />
  </div>
);

/** The lower half of the join: it turns up to the middle of the gap between the rows. */
const LowerJoin = ({ cell }: { cell: ThemedStyle }) => (
  <div css={[connectorStyle, cell]} aria-hidden={true}>
    <FlowLine direction="right" placement={toMiddle} />
    <FlowLine direction="up" placement={upToRowGap} />
  </div>
);

/*
 * A box without a subtitle keeps its title in the middle, like its neighbours. Boxes can be narrow,
 * so a long word (in some languages) breaks instead of spilling into the lines.
 */
const boxStyle = css`
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
  overflow-wrap: anywhere;
`;

const Box = ({
  title,
  subtitle,
  cell,
  isHighlighted = false,
  testSubj,
}: {
  title: string;
  subtitle?: string;
  cell: ThemedStyle;
  isHighlighted?: boolean;
  testSubj: string;
}) => (
  <EuiPanel
    css={[boxStyle, cell]}
    hasBorder
    hasShadow={false}
    paddingSize="s"
    color={isHighlighted ? 'primary' : 'plain'}
    data-test-subj={`contextSetupWizardDiagram-${testSubj}`}
  >
    <EuiText size="s">
      <strong>{title}</strong>
    </EuiText>
    {subtitle && (
      <EuiText size="xs" color="subdued">
        {subtitle}
      </EuiText>
    )}
  </EuiPanel>
);

/**
 * One grid cell on wide screens. A box that spans every row sits in the middle, where the branches
 * meet.
 */
const gridCell =
  ({
    column,
    row,
    isFullHeight = false,
  }: {
    column: number;
    row?: number;
    isFullHeight?: boolean;
  }): ThemedStyle =>
  (euiThemeContext) =>
    css({
      [wide(euiThemeContext)]: {
        gridColumn: column,
        gridRow: isFullHeight ? '1 / -1' : row,
        ...(isFullHeight && { alignSelf: 'center' }),
      },
    });

/**
 * How an AI index gets its knowledge: memory and sources flow into knowledge documents, which
 * agents search. Only a picture, nothing in it is clickable.
 */
export const GetStartedDiagram = ({ isMemoryEnabled }: { isMemoryEnabled: boolean }) => {
  // With memory, sources are the second row. Without it, they are the only one.
  const sourcesRow = isMemoryEnabled ? 2 : 1;
  // After the join, a box spans both rows. With one row, it fills it like the boxes before it.
  const getAfterJoinCell = (column: number) =>
    gridCell({ column, row: 1, isFullHeight: isMemoryEnabled });

  return (
    <div
      css={getDiagramStyle(sourcesRow)}
      role="img"
      aria-label={isMemoryEnabled ? withMemoryLabel : withoutMemoryLabel}
      data-test-subj="contextSetupWizardDiagram"
    >
      {isMemoryEnabled && (
        <>
          <Box {...texts.conversations} cell={gridCell({ column: 1, row: 1 })} testSubj="memory" />
          <Arrow cell={gridCell({ column: 2, row: 1 })} />
          <Box {...texts.dreaming} cell={gridCell({ column: 3, row: 1 })} testSubj="dreaming" />
          <UpperJoin cell={gridCell({ column: 4, row: 1 })} />
        </>
      )}
      <Box {...texts.data} cell={gridCell({ column: 1, row: sourcesRow })} testSubj="sources" />
      <Arrow cell={gridCell({ column: 2, row: sourcesRow })} />
      <Box
        {...texts.automations}
        cell={gridCell({ column: 3, row: sourcesRow })}
        testSubj="automations"
      />
      {isMemoryEnabled ? (
        <LowerJoin cell={gridCell({ column: 4, row: sourcesRow })} />
      ) : (
        <Arrow cell={gridCell({ column: 4, row: sourcesRow })} />
      )}
      <Box {...texts.knowledge} cell={getAfterJoinCell(5)} isHighlighted testSubj="knowledge" />
      <Arrow cell={getAfterJoinCell(6)} />
      <Box {...texts.agents} cell={getAfterJoinCell(7)} testSubj="agents" />
    </div>
  );
};
