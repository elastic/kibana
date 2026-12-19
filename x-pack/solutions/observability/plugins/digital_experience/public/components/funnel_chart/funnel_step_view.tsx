/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { CSSProperties } from 'react';
import { css } from '@emotion/react';
import {
  EuiScreenReaderOnly,
  EuiToolTip,
  transparentize,
  useEuiFontSize,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import {
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
  DIGITAL_EXPERIENCE_EBT_ELEMENTS,
} from '../../ebt_constants';
import type { FunnelOrientation, FunnelPart, FunnelStepLayout, Rect } from './funnel_layout';

/** What is under the pointer: a step with those it lost on the way, or only the latter. */
export interface FunnelHighlight {
  index: number;
  part: FunnelPart;
}

/** The numbers of a step as they are shown, formatted the way Kibana is set up to. */
export interface FunnelStepText {
  value: string;
  ofFirst: string;
  ofPrevious: string;
  dropoff: string;
  dropoffRatio: string;
}

export interface FunnelStepViewProps {
  layout: FunnelStepLayout;
  text: FunnelStepText;
  color: string;
  orientation: FunnelOrientation;
  highlight: FunnelHighlight | null;
  /** Whether the step and its drop-off can be clicked, which makes them buttons. */
  isInteractive: boolean;
  onHighlight: (highlight: FunnelHighlight | null) => void;
  onElementClick: (index: number, part: FunnelPart) => void;
}

/** How much of what the pointer is not on is left visible. */
export const DIMMED_OPACITY = 0.35;

/** Whether a step, and the flow after it, is past what the pointer is on, and so faded. */
export const isStepDimmed = (highlight: FunnelHighlight | null, index: number): boolean => {
  if (highlight === null) {
    return false;
  }
  return highlight.part === 'step' ? index > highlight.index : index !== highlight.index;
};

const toStyle = ({ x, y, width, height }: Rect): CSSProperties => ({
  position: 'absolute',
  left: x,
  top: y,
  width,
  height,
});

const stepAriaLabel = (layout: FunnelStepLayout, text: FunnelStepText): string =>
  layout.index === 0
    ? i18n.translate('xpack.digitalExperience.funnelChart.firstStepAriaLabel', {
        defaultMessage: '{label}: {value}',
        values: { label: layout.step.label, value: text.value },
      })
    : i18n.translate('xpack.digitalExperience.funnelChart.stepAriaLabel', {
        defaultMessage:
          '{label}: {value}, {ofFirst} of the first step, {ofPrevious} of the previous step',
        values: {
          label: layout.step.label,
          value: text.value,
          ofFirst: text.ofFirst,
          ofPrevious: text.ofPrevious,
        },
      });

const dropoffAriaLabel = (layout: FunnelStepLayout, text: FunnelStepText): string =>
  layout.isLargestDropoff
    ? i18n.translate('xpack.digitalExperience.funnelChart.largestDropoffAriaLabel', {
        defaultMessage:
          '{label}, the largest drop-off, lost since the previous step: {dropoff}, {dropoffRatio}',
        values: {
          label: layout.step.label,
          dropoff: text.dropoff,
          dropoffRatio: text.dropoffRatio,
        },
      })
    : i18n.translate('xpack.digitalExperience.funnelChart.dropoffAriaLabel', {
        defaultMessage: '{label}, lost since the previous step: {dropoff}, {dropoffRatio}',
        values: {
          label: layout.step.label,
          dropoff: text.dropoff,
          dropoffRatio: text.dropoffRatio,
        },
      });

const TooltipContent = ({
  layout,
  text,
  part,
}: {
  layout: FunnelStepLayout;
  text: FunnelStepText;
  part: FunnelPart;
}) => {
  const { euiTheme } = useEuiTheme();
  const rows: Array<{ name: string; value: string; isActive: boolean }> = [
    {
      name: i18n.translate('xpack.digitalExperience.funnelChart.tooltip.reached', {
        defaultMessage: 'Reached',
      }),
      value: text.value,
      isActive: part === 'step',
    },
    {
      name: i18n.translate('xpack.digitalExperience.funnelChart.tooltip.ofFirst', {
        defaultMessage: 'Of the first step',
      }),
      value: text.ofFirst,
      isActive: false,
    },
    ...(layout.index > 0
      ? [
          {
            name: i18n.translate('xpack.digitalExperience.funnelChart.tooltip.ofPrevious', {
              defaultMessage: 'Of the previous step',
            }),
            value: text.ofPrevious,
            isActive: false,
          },
          {
            name: i18n.translate('xpack.digitalExperience.funnelChart.tooltip.dropoff', {
              defaultMessage: 'Lost',
            }),
            value: i18n.translate('xpack.digitalExperience.funnelChart.tooltip.dropoffValue', {
              defaultMessage: '{dropoff} ({dropoffRatio})',
              values: { dropoff: text.dropoff, dropoffRatio: text.dropoffRatio },
            }),
            isActive: part === 'dropoff',
          },
        ]
      : []),
  ];
  return (
    <div data-test-subj="funnelChartTooltip">
      <strong css={{ display: 'block', marginBottom: euiTheme.size.xs }}>
        {layout.step.label}
      </strong>
      <dl
        css={{
          display: 'grid',
          gridTemplateColumns: 'auto auto',
          columnGap: euiTheme.size.m,
          margin: 0,
        }}
      >
        {rows.map(({ name, value, isActive }) => (
          <React.Fragment key={name}>
            <dt css={{ fontWeight: isActive ? euiTheme.font.weight.bold : undefined }}>{name}</dt>
            <dd
              css={{
                margin: 0,
                textAlign: 'end',
                fontWeight: isActive ? euiTheme.font.weight.bold : undefined,
              }}
            >
              {value}
            </dd>
          </React.Fragment>
        ))}
      </dl>
      {layout.isLargestDropoff && (
        <div
          data-test-subj="funnelChartTooltipLargestDropoff"
          css={{
            marginBlockStart: euiTheme.size.xs,
            fontWeight: euiTheme.font.weight.semiBold,
            color: euiTheme.colors.textDanger,
          }}
        >
          {i18n.translate('xpack.digitalExperience.funnelChart.tooltip.largestDropoff', {
            defaultMessage: 'The largest drop-off',
          })}
        </div>
      )}
    </div>
  );
};

/**
 * One step of the funnel. Above it, or before it when the steps go down, are its number, name and
 * count, and its share of the first step. Its bar is as thick as its count, with the share of the
 * previous step on it. What it lost since the previous step is drawn as a hatched ghost of the bar
 * that was there, on the free side of this one, with the share that is written on it. The step that
 * lost the most is the one that stands out. The bar and what it lost are buttons that tell
 * the chart what was clicked.
 */
export const FunnelStepView = ({
  layout,
  text,
  color,
  orientation,
  highlight,
  isInteractive,
  onHighlight,
  onElementClick,
}: FunnelStepViewProps) => {
  const { euiTheme } = useEuiTheme();
  const countFontSize = useEuiFontSize('m');
  const textFontSize = useEuiFontSize('s');
  const smallFontSize = useEuiFontSize('xs');
  const isVertical = orientation === 'vertical';
  // The name and the count of a step are above its bar when the steps go right: the tooltip opens
  // beside the bar then, and not over them. When the steps go down they are beside it.
  const tooltipPosition = isVertical ? 'top' : 'right';
  const {
    index,
    step,
    header,
    bar,
    hasBarLabel,
    lost,
    dropoffLabel,
    isDropoffLabelInside,
    isLargestDropoff,
  } = layout;
  const labelId = useGeneratedHtmlId({ prefix: 'funnelStep', suffix: String(index) });

  const isDimmed = isStepDimmed(highlight, index);
  const isDropoffHighlighted = highlight?.part === 'dropoff' && highlight.index === index;
  const opacity = isDimmed ? DIMMED_OPACITY : 1;

  // The pointer is on the step wherever it is in its column, but for what it lost. Leaving what it
  // lost clears the highlight: the bar, or the column, sets it again if that is where the pointer goes.
  const hoverStep = {
    onMouseEnter: () => onHighlight({ index, part: 'step' }),
    onMouseLeave: () => onHighlight(null),
  };
  const hoverDropoff = {
    onMouseEnter: () => onHighlight({ index, part: 'dropoff' }),
    onMouseLeave: () => onHighlight(null),
  };

  const elementCss = css({
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    height: '100%',
    padding: 0,
    border: 'none',
    borderRadius: euiTheme.border.radius.small,
    cursor: isInteractive ? 'pointer' : 'default',
    '&:focus-visible': {
      outline: `${euiTheme.focus.width} solid ${euiTheme.focus.color}`,
      outlineOffset: euiTheme.size.xxs,
    },
  });
  const barCss = css(elementCss, {
    background: color,
    // The bar is the color of a series, bright in both themes, so what is on it is dark in both.
    color: euiTheme.colors.textInk,
    fontSize: textFontSize.fontSize,
    fontWeight: euiTheme.font.weight.bold,
    opacity: isDropoffHighlighted ? DIMMED_OPACITY : 1,
  });
  // What was lost is the ghost of the bar that was there: hatched, with a dashed edge, so it reads as
  // missing and not as another value. The biggest loss is hatched closer, and its edge is solid.
  const hatch = (alpha: number) =>
    `repeating-linear-gradient(135deg, ${transparentize(euiTheme.colors.danger, alpha)} 0 3px, transparent 3px 8px)`;
  // The ghost is the bar and what it lost, so a hole where the bar is keeps its hatching from showing
  // through the bar when that fades.
  const holeClipPath = lost
    ? (() => {
        const [x0, y0] = [bar.x - lost.x, bar.y - lost.y];
        const [x1, y1] = [x0 + bar.width, y0 + bar.height];
        return `polygon(evenodd, 0 0, ${lost.width}px 0, ${lost.width}px ${lost.height}px, 0 ${lost.height}px, 0 0, ${x0}px ${y0}px, ${x1}px ${y0}px, ${x1}px ${y1}px, ${x0}px ${y1}px, ${x0}px ${y0}px)`;
      })()
    : undefined;
  // The ghost is drawn on a layer of its own, and the button that it is the face of is not clipped,
  // so that the ring that shows where the keyboard is has room around it.
  const lostLayerCss = css({
    position: 'absolute',
    inset: 0,
    boxSizing: 'border-box',
    pointerEvents: 'none',
    borderRadius: euiTheme.border.radius.small,
    clipPath: holeClipPath,
    background: hatch(isDropoffHighlighted ? 0.6 : isLargestDropoff ? 0.45 : 0.28),
    border: `${isLargestDropoff ? 2 : 1}px ${isLargestDropoff ? 'solid' : 'dashed'} ${transparentize(
      euiTheme.colors.danger,
      isDropoffHighlighted || isLargestDropoff ? 0.9 : 0.55
    )}`,
  });

  const renderElement = (
    part: FunnelPart,
    label: string,
    elementCssValue: typeof barCss,
    children?: React.ReactNode
  ) => {
    const partLabelId = `${labelId}-${part}`;
    const dataTestSubj = `funnelChart${part === 'step' ? 'Step' : 'Dropoff'}-${index}`;
    // The name is the text of a node that the element points at, not an attribute: clicks are reported
    // with all the attributes of what was clicked and of its parents, and a step is named after a page.
    const name = (
      <EuiScreenReaderOnly>
        <span id={partLabelId}>{label}</span>
      </EuiScreenReaderOnly>
    );

    return isInteractive ? (
      <button
        type="button"
        aria-labelledby={partLabelId}
        css={elementCssValue}
        data-test-subj={dataTestSubj}
        onClick={() => onElementClick(index, part)}
        // The keyboard is on the step as the pointer is, so it fades what is after it the same way.
        onFocus={() => onHighlight({ index, part })}
        onBlur={() => onHighlight(null)}
        {...getEbtProps({
          action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SELECT_FUNNEL_STEP,
          element:
            part === 'step'
              ? DIGITAL_EXPERIENCE_EBT_ELEMENTS.FUNNEL_STEP
              : DIGITAL_EXPERIENCE_EBT_ELEMENTS.FUNNEL_DROPOFF,
        })}
      >
        {name}
        {children}
      </button>
    ) : (
      <div
        role="img"
        aria-labelledby={partLabelId}
        css={elementCssValue}
        data-test-subj={dataTestSubj}
      >
        {name}
        {children}
      </div>
    );
  };

  return (
    <div
      data-test-subj={`funnelChartNode-${index}`}
      style={toStyle(layout.node)}
      // The flow between two steps is drawn under the steps: only what is drawn here takes the pointer.
      css={{ pointerEvents: 'none' }}
    >
      <div
        style={{ ...toStyle(header), opacity, pointerEvents: 'auto' }}
        css={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: isVertical ? 'center' : 'flex-start',
          gap: euiTheme.size.xxs,
          padding: euiTheme.size.s,
          textAlign: 'start',
        }}
        {...hoverStep}
      >
        <span css={{ display: 'flex', alignItems: 'flex-start', gap: euiTheme.size.s }}>
          <span
            aria-hidden="true"
            data-test-subj={`funnelChartNumber-${index}`}
            css={{
              display: 'inline-flex',
              flex: 'none',
              alignItems: 'center',
              justifyContent: 'center',
              width: euiTheme.size.l,
              height: euiTheme.size.l,
              borderRadius: '50%',
              background: euiTheme.colors.backgroundBaseSubdued,
              color: euiTheme.colors.textSubdued,
              fontSize: smallFontSize.fontSize,
              fontWeight: euiTheme.font.weight.bold,
            }}
          >
            {index + 1}
          </span>
          <span
            title={step.label}
            css={{
              fontSize: textFontSize.fontSize,
              lineHeight: textFontSize.lineHeight,
              // Two lines for every name of a column, so that the counts line up whatever the names are.
              minHeight: isVertical ? undefined : `calc(${textFontSize.lineHeight} * 2)`,
              color: euiTheme.colors.textParagraph,
              display: '-webkit-box',
              WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
              overflowWrap: 'anywhere',
            }}
          >
            {step.label}
          </span>
        </span>
        <strong
          data-test-subj={`funnelChartCount-${index}`}
          css={{
            // The count is what the eye goes to first.
            fontSize: euiTheme.size.l,
            lineHeight: countFontSize.lineHeight,
            fontWeight: euiTheme.font.weight.bold,
            color: euiTheme.colors.textHeading,
          }}
        >
          {text.value}
        </strong>
        {index > 0 && (
          <span
            data-test-subj={`funnelChartOfFirst-${index}`}
            css={{
              fontSize: smallFontSize.fontSize,
              lineHeight: smallFontSize.lineHeight,
              color: euiTheme.colors.textSubdued,
            }}
          >
            {i18n.translate('xpack.digitalExperience.funnelChart.ofFirstStep', {
              defaultMessage: '{share} of first step',
              values: { share: text.ofFirst },
            })}
          </span>
        )}
      </div>

      {lost && (
        <div style={{ ...toStyle(lost), opacity, pointerEvents: 'auto' }} {...hoverDropoff}>
          <EuiToolTip
            display="block"
            position={tooltipPosition}
            anchorProps={{ style: { display: 'block', width: '100%', height: '100%' } }}
            content={<TooltipContent layout={layout} text={text} part="dropoff" />}
          >
            {renderElement(
              'dropoff',
              dropoffAriaLabel(layout, text),
              elementCss,
              <span aria-hidden="true" css={lostLayerCss} />
            )}
          </EuiToolTip>
        </div>
      )}

      <div style={{ ...toStyle(bar), opacity, pointerEvents: 'auto' }} {...hoverStep}>
        <EuiToolTip
          display="block"
          position={tooltipPosition}
          anchorProps={{ style: { display: 'block', width: '100%', height: '100%' } }}
          content={<TooltipContent layout={layout} text={text} part="step" />}
        >
          {renderElement(
            'step',
            stepAriaLabel(layout, text),
            barCss,
            hasBarLabel && (
              <span aria-hidden="true" data-test-subj={`funnelChartConversion-${index}`}>
                {text.ofPrevious}
              </span>
            )
          )}
        </EuiToolTip>
      </div>

      {dropoffLabel && (
        <div
          aria-hidden="true"
          data-test-subj={`funnelChartDropoffLabel-${index}`}
          data-inside={isDropoffLabelInside}
          style={{ ...toStyle(dropoffLabel), opacity }}
          css={{
            display: 'flex',
            flexDirection: isDropoffLabelInside || isVertical ? 'row' : 'column',
            alignItems: isDropoffLabelInside || isVertical ? 'center' : 'flex-start',
            justifyContent: isDropoffLabelInside
              ? 'center'
              : isVertical
                ? 'flex-start'
                : 'flex-start',
            gap: euiTheme.size.xxs,
            fontSize: smallFontSize.fontSize,
            lineHeight: smallFontSize.lineHeight,
            color: euiTheme.colors.textDanger,
            fontWeight: euiTheme.font.weight.bold,
            overflow: 'hidden',
            // On the ghost, so what is under it is the pointer's.
            pointerEvents: 'none',
          }}
        >
          <span
            css={
              isDropoffLabelInside
                ? {
                    // On the hatching, so that it can be read.
                    background: transparentize(euiTheme.colors.emptyShade, 0.85),
                    borderRadius: euiTheme.border.radius.small,
                    paddingInline: euiTheme.size.xs,
                  }
                : undefined
            }
          >
            {i18n.translate('xpack.digitalExperience.funnelChart.dropoffRatioLabel', {
              defaultMessage: '↓ {dropoffRatio}',
              values: { dropoffRatio: text.dropoffRatio },
            })}
          </span>
          {!isDropoffLabelInside && (
            <span css={{ fontWeight: euiTheme.font.weight.regular }}>
              {isLargestDropoff
                ? i18n.translate('xpack.digitalExperience.funnelChart.largestDropoffLabel', {
                    defaultMessage: 'largest drop-off',
                  })
                : i18n.translate('xpack.digitalExperience.funnelChart.dropoffLabel', {
                    defaultMessage: 'drop-off',
                  })}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
