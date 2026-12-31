/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, memo, useContext, useEffect, useRef } from 'react';
import { css, keyframes } from '@emotion/react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiLoadingSpinner,
  EuiPanel,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  type IconType,
} from '@elastic/eui';
import { TimeAwareMarkdown } from '@kbn/agentic-investigations-common';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { HypothesisStatus } from '../../../common/hypotheses/hypotheses';
import type { InvestigationProposalSummary } from '../../../common/investigations/investigation';
import type { InvestigationSubjectType } from '../../../common/subjects/subject';
import { getSubjectDisplayType, getSubjectTitle } from '../../subjects/attachments/subject_title';
import {
  useAlertsListLink,
  useSubjectLink,
  type SubjectLink,
} from '../../subjects/attachments/subject_link';
import type { SubjectRowData } from '../../subjects/attachments/subject_title';
import { useSlackEmojiTitle } from '../../subjects/attachments/use_slack_emoji_title';
import { useSubjectFlyout } from '../../subjects/attachments/use_subject_flyout';
import { subjectTriggerLabel } from '../../subjects/attachments/translations';
import { HYPOTHESIS_STATUS_LABELS } from '../attachments/translations';
import {
  ACTIONS_REVEAL_BATCH,
  COLLAPSED_ACTIONS_LIMIT,
  type HypothesisStatusCounts,
  type HypothesisTreeNodeData,
  type HypothesisTreeNodeKind,
} from './build_hypothesis_graph';
import { getHypothesisTreeNodeWidth, isHeaderOnlyTrigger } from './layout_hypothesis_graph';
import { ProposalStatusBadge } from './proposal_status_badge';
import {
  HYPOTHESES_LABEL,
  NODE_LABELS,
  OPEN_SLACK_THREAD_LABEL,
  PROPOSAL_CONFIDENCE_LABELS,
  RECOMMENDED_LABEL,
  SHOW_LESS_LABEL,
  VIEW_ALERT_LABEL,
  actionsCountLabel,
  getHypothesisStatusLabel,
  hypothesesCountLabel,
  hypothesisStatusSummaryLabel,
  moreHypothesesLabel,
  moreSubjectsLabel,
  showMoreActionsLabel,
  showMoreHypothesesLabel,
  triggerAlertsLabel,
  viewAlertsLabel,
  withConfidenceLabel,
} from './translations';

/** Stable empty list, so the alerts-list link hook sees no change on a non-trigger node. */
const NO_SUBJECTS: readonly SubjectRowData[] = [];

export type HypothesisTreeFlowNodeData = HypothesisTreeNodeData & {
  isSelected: boolean;
  isDimmed: boolean;
  /** An agent is working on the investigation, so an open hypothesis is still being checked. */
  isRunning: boolean;
  /** Which proposed action is open in the detail panel, when the actions node is selected. */
  selectedActionIndex: number | null;
};

export type HypothesisTreeFlowNode = Node<HypothesisTreeFlowNodeData, 'hypothesisTree'>;

interface HypothesisTreeActionsContextValue {
  onSelectAction: (index: number) => void;
  /** Opens or closes a node's details, as a click on it does; used for keyboard activation. */
  onSelectNode: (nodeId: string) => void;
  /** Reveals the next batch of proposed actions. */
  onShowMoreActions: () => void;
  /** Folds the proposed actions back to the first few. */
  onShowFewerActions: () => void;
  /** Hides the hypothesis row, or shows it again. */
  onToggleHypotheses: () => void;
  /** Shows the hypotheses a long row leaves out. */
  onExpandHypotheses: () => void;
  /**
   * Whether the node should take focus because the "+N more" chip just used is gone; the request
   * lapses after a short while.
   */
  isHypothesesFocusTarget: (nodeId: string) => boolean;
  /** Called once the focus target has taken focus. */
  onHypothesesFocusTargetFocused: () => void;
}

/** Lets the nodes and action cards reach the canvas without going through node data. */
export const HypothesisTreeActionsContext = createContext<HypothesisTreeActionsContextValue>({
  onSelectAction: () => {},
  onSelectNode: () => {},
  onShowMoreActions: () => {},
  onShowFewerActions: () => {},
  onToggleHypotheses: () => {},
  onExpandHypotheses: () => {},
  isHypothesesFocusTarget: () => false,
  onHypothesesFocusTargetFocused: () => {},
});

/** Focuses the node's element when it appears because the "+N more" chip was just used. */
const useHypothesesToggleFocus = <T extends HTMLElement>(nodeId: string): React.RefObject<T> => {
  const ref = useRef<T>(null);
  const { isHypothesesFocusTarget, onHypothesesFocusTargetFocused } = useContext(
    HypothesisTreeActionsContext
  );
  useEffect(() => {
    let frame = 0;
    // React Flow hides a new node until it is measured, and a hidden element cannot take focus.
    const focus = () => {
      const element = ref.current;
      if (!element || !isHypothesesFocusTarget(nodeId)) {
        return;
      }
      // React Flow pans to the toggled fold itself, so focusing must not scroll the canvas too.
      element.focus({ preventScroll: true });
      if (document.activeElement === element) {
        onHypothesesFocusTargetFocused();
      } else {
        frame = requestAnimationFrame(focus);
      }
    };
    focus();
    return () => cancelAnimationFrame(frame);
  }, [isHypothesesFocusTarget, nodeId, onHypothesesFocusTargetFocused]);
  return ref;
};

const OUTER_PADDING = 8;
const OUTER_RADIUS = 20;
const HEADER_PADDING = 8;
/** The header's trailing slot; every header is at least this tall, with or without one. */
const HEADER_TRAILING_SIZE = 24;
const HEADER_LINE_HEIGHT = 18;
const HEADER_SUBTITLE_LINE_HEIGHT = 16;
/** Gap between the header band and the content under it. */
const HEADER_CONTENT_GAP = 4;
const INNER_PADDING = 16;
const INNER_RADIUS = 12;
const BODY_LINE_HEIGHT = 20;
const META_LINE_HEIGHT = 16;
const HYPOTHESIS_TITLE_LINES = 2;
const CONCLUSION_LINES = 5;
const ACTION_TITLE_LINES = 3;
const DIMMED_OPACITY = 0.35;

// Opacity only: React Flow measures the handles when a node mounts, so a transform here would
// shift where the edges end and leave their arrowheads under the node.
const nodeReveal = keyframes`
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
`;

/** The colours of a node's tinted shell, its header, and its hover and selection outline. */
type ShellTone = 'danger' | 'text' | 'neutral' | 'success' | 'primary';

interface ShellColors {
  background: string;
  border: string;
  strongBorder: string;
  label: string;
}

const useShellColors = (tone: ShellTone): ShellColors => {
  const { colors } = useEuiTheme().euiTheme;
  switch (tone) {
    case 'danger':
      return {
        background: colors.backgroundBaseDanger,
        border: colors.borderBaseDanger,
        strongBorder: colors.borderStrongDanger,
        label: colors.textDanger,
      };
    case 'text':
      return {
        background: colors.backgroundBaseHighlighted,
        border: colors.borderBaseSubdued,
        strongBorder: colors.borderStrongText,
        label: colors.textParagraph,
      };
    case 'neutral':
      return {
        background: colors.backgroundBaseHighlighted,
        border: colors.borderBasePlain,
        strongBorder: colors.borderStrongText,
        label: colors.textSubdued,
      };
    case 'success':
      return {
        background: colors.backgroundBaseSuccess,
        border: colors.borderBaseSuccess,
        strongBorder: colors.borderStrongSuccess,
        label: colors.textSuccess,
      };
    case 'primary':
      return {
        background: colors.backgroundBasePrimary,
        border: colors.borderBasePrimary,
        strongBorder: colors.borderStrongPrimary,
        label: colors.textPrimary,
      };
    default: {
      const exhaustive: never = tone;
      throw new Error(`Unhandled hypothesis tree tone: ${exhaustive}`);
    }
  }
};

const clampLines = (lines: number) => css`
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: ${lines};
  line-clamp: ${lines};
  overflow: hidden;
  word-break: break-word;
`;

const hiddenHandleCss = css`
  opacity: 0;
  pointer-events: none;
`;

interface NodeHeader {
  /** Leading glyph, such as a `LeadingIcon` or a spinner. */
  icon: React.ReactElement;
  label: string;
  /** Bold paragraph text, for the chips that summarize part of the tree. */
  isTitle?: boolean;
  /** A line under the label, still beside the icon. */
  subtitle?: React.ReactNode;
  /** Sits at the end of the header band, such as a toggle for the node. */
  trailing?: React.ReactNode;
}

const NodeShell = ({
  kind,
  tone,
  width,
  header: { icon, label, isTitle = false, subtitle, trailing },
  isSelected,
  isDimmed,
  revealIndex,
  onActivate,
  focusRef,
  ariaLabel,
  isExpanded,
  inner,
  children,
}: {
  kind: HypothesisTreeNodeKind;
  tone: ShellTone;
  /** Fixed card width; `undefined` makes the node a chip that hugs its content. */
  width: number | undefined;
  header: NodeHeader;
  /** Names the node for assistive technology when the visible label is not enough. */
  ariaLabel?: string;
  /** Makes the node a disclosure toggle rather than a selectable button. */
  isExpanded?: boolean;
  /**
   * Makes the node a button that opens its details from the keyboard (Enter or Space). Mouse
   * clicks reach the canvas through React Flow's `onNodeClick` instead.
   */
  onActivate?: () => void;
  focusRef?: React.Ref<HTMLDivElement>;
  /** Content drawn on a white inner card under the header. */
  inner?: React.ReactNode;
  isSelected: boolean;
  isDimmed: boolean;
  /** Fades the node in on mount, staggered by its position in the row. */
  revealIndex?: number;
  /** Content drawn straight on the tinted shell, such as cards of its own. */
  children?: React.ReactNode;
}): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const colors = useShellColors(tone);
  const buttonProps = onActivate
    ? {
        role: 'button',
        tabIndex: 0,
        'aria-label': ariaLabel,
        ...(isExpanded === undefined
          ? { 'aria-pressed': isSelected }
          : { 'aria-expanded': isExpanded }),
        onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
          // Keys pressed on a link inside the node keep their own meaning.
          if (
            event.target !== event.currentTarget ||
            (event.key !== 'Enter' && event.key !== ' ')
          ) {
            return;
          }
          event.preventDefault();
          onActivate();
        },
      }
    : {};

  return (
    <div
      ref={focusRef}
      data-test-subj={`investigationHypothesisTreeNode-${kind}`}
      {...buttonProps}
      css={css`
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        gap: ${HEADER_CONTENT_GAP}px;
        width: ${width === undefined ? 'fit-content' : `${width}px`};
        padding: ${OUTER_PADDING}px;
        background: ${colors.background};
        border: ${euiTheme.border.width.thin} solid
          ${isSelected ? colors.strongBorder : colors.border};
        border-radius: ${OUTER_RADIUS}px;
        box-shadow: ${isSelected ? `0 0 0 2px ${colors.strongBorder}` : 'none'};
        cursor: pointer;
        opacity: ${isDimmed ? DIMMED_OPACITY : 1};
        transition:
          opacity ${euiTheme.animation.normal} ease,
          border-color ${euiTheme.animation.fast} ease,
          box-shadow ${euiTheme.animation.fast} ease;

        &:hover {
          border-color: ${colors.strongBorder};
        }

        &:focus-visible {
          outline: ${euiTheme.focus.width} solid ${euiTheme.focus.color};
          outline-offset: ${euiTheme.focus.width};
        }

        ${
          revealIndex !== undefined &&
          css`
            /* Fill backwards only: keeping the last frame's opacity would override the dimming. */
            animation: ${nodeReveal} ${euiTheme.animation.slow} ease-out backwards;
            animation-delay: ${revealIndex * 60}ms;
          `
        }

        @media (prefers-reduced-motion: reduce) {
          animation: none;
          transition: none;
        }
      `}
    >
      <Handle type="target" position={Position.Top} isConnectable={false} css={hiddenHandleCss} />
      <div
        css={css`
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: ${euiTheme.size.base};
          min-height: ${HEADER_TRAILING_SIZE}px;
          padding: ${HEADER_PADDING}px;
        `}
      >
        <div
          css={css`
            display: flex;
            align-items: center;
            gap: ${euiTheme.size.s};
            min-width: 0;
            color: ${colors.label};
          `}
        >
          {icon}
          <div
            css={css`
              display: flex;
              flex-direction: column;
              gap: 2px;
              min-width: 0;
            `}
          >
            <EuiText
              size="s"
              css={css`
                line-height: ${HEADER_LINE_HEIGHT}px;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
                ${
                  isTitle &&
                  css`
                    color: ${euiTheme.colors.textParagraph};
                    font-weight: ${euiTheme.font.weight.bold};
                  `
                }
              `}
            >
              {label}
            </EuiText>
            {subtitle && (
              <EuiText
                size="xs"
                css={css`
                  line-height: ${HEADER_SUBTITLE_LINE_HEIGHT}px;
                  white-space: nowrap;
                `}
              >
                {subtitle}
              </EuiText>
            )}
          </div>
        </div>
        {trailing}
      </div>
      {inner !== undefined && (
        <div
          css={css`
            box-sizing: border-box;
            padding: ${INNER_PADDING}px;
            background: ${euiTheme.colors.backgroundBasePlain};
            border: ${euiTheme.border.thin};
            border-color: ${euiTheme.colors.borderBaseSubdued};
            border-radius: ${INNER_RADIUS}px;
          `}
        >
          {inner}
        </div>
      )}
      {children}
      <Handle
        type="source"
        position={Position.Bottom}
        isConnectable={false}
        css={hiddenHandleCss}
      />
    </div>
  );
};

/** A header's leading glyph, in the header's colour; brand logos keep their own. */
const LeadingIcon = ({ type }: { type: IconType }): React.ReactElement => (
  <EuiIcon
    type={type}
    size="m"
    color={type === 'logoSlack' ? undefined : 'inherit'}
    aria-hidden={true}
    css={css`
      flex-shrink: 0;
    `}
  />
);

/** Display-only icon in a node's header; the whole node handles the click. */
const HeaderIcon = ({ type }: { type: IconType }): React.ReactElement => (
  <EuiIcon
    type={type}
    size="m"
    color="subdued"
    aria-hidden={true}
    css={css`
      flex-shrink: 0;
      margin: ${(HEADER_TRAILING_SIZE - 16) / 2}px;
    `}
  />
);

const BodyText = ({
  children,
  lines,
  isFixedHeight = false,
}: {
  children: React.ReactNode;
  lines: number;
  /** Takes up every line even when the text is shorter, so cards in a row match. */
  isFixedHeight?: boolean;
}): React.ReactElement => (
  <EuiText
    size="s"
    css={css`
      line-height: ${BODY_LINE_HEIGHT}px;
      ${isFixedHeight && `height: ${lines * BODY_LINE_HEIGHT}px;`}
      ${clampLines(lines)}
    `}
  >
    {children}
  </EuiText>
);

const ClampedMarkdown = ({ text, lines }: { text: string; lines: number }): React.ReactElement => (
  <div css={clampLines(lines)}>
    <TimeAwareMarkdown textSize="s">{text}</TimeAwareMarkdown>
  </div>
);

const TRIGGER_ICONS: Record<InvestigationSubjectType, IconType> = {
  alert: 'warning',
  significant_event: 'sparkles',
  manual: 'question',
  slack_thread: 'logoSlack',
};

/** Alerts and events are what went wrong; a question or a Slack thread is someone asking. */
const TRIGGER_TONES: Record<InvestigationSubjectType, ShellTone> = {
  alert: 'danger',
  significant_event: 'danger',
  manual: 'text',
  slack_thread: 'text',
};

export const HypothesisStatusBadge = ({
  status,
  isRunning,
}: {
  status: HypothesisStatus;
  isRunning: boolean;
}): React.ReactElement => {
  if (status === 'investigating' && !isRunning) {
    return (
      <EuiBadge
        color="hollow"
        iconType="question"
        data-test-subj="investigationHypothesisTreeStatus-unresolved"
      >
        {getHypothesisStatusLabel(status, isRunning)}
      </EuiBadge>
    );
  }
  switch (status) {
    case 'confirmed':
      return (
        <EuiBadge color="success" iconType="checkCircle">
          {HYPOTHESIS_STATUS_LABELS.confirmed}
        </EuiBadge>
      );
    case 'dismissed':
      return (
        <EuiBadge color="default" iconType="cross">
          {HYPOTHESIS_STATUS_LABELS.dismissed}
        </EuiBadge>
      );
    case 'investigating':
      return (
        <EuiBadge color="hollow">
          <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false} component="span">
            <EuiLoadingSpinner size="s" />
            <span>{HYPOTHESIS_STATUS_LABELS.investigating}</span>
          </EuiFlexGroup>
        </EuiBadge>
      );
    default: {
      const exhaustive: never = status;
      throw new Error(`Unhandled hypothesis status: ${exhaustive}`);
    }
  }
};

/** A hypothesis card's header icon: its status, or a spinner while it is still being checked. */
const getHypothesisIcon = (status: HypothesisStatus, isRunning: boolean): React.ReactElement => {
  switch (status) {
    case 'confirmed':
      return <LeadingIcon type="checkCircle" />;
    case 'dismissed':
      return <LeadingIcon type="trash" />;
    case 'investigating':
      return isRunning ? <EuiLoadingSpinner size="m" /> : <LeadingIcon type="question" />;
    default: {
      const exhaustive: never = status;
      throw new Error(`Unhandled hypothesis status: ${exhaustive}`);
    }
  }
};

const ActionCard = ({
  proposal: { id, title, confidence },
  index,
  isSelected,
}: {
  proposal: InvestigationProposalSummary;
  index: number;
  isSelected: boolean;
}): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { onSelectAction } = useContext(HypothesisTreeActionsContext);
  const selectedBorder = euiTheme.colors.borderStrongPrimary;

  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="none"
      data-test-subj={`investigationHypothesisTreeAction-${index}`}
      onClick={(event: React.MouseEvent) => {
        // The node's own click would select the stack as a whole rather than this action.
        event.stopPropagation();
        onSelectAction(index);
      }}
      css={css`
        width: 100%;
        padding: ${INNER_PADDING}px;
        text-align: left;
        border-radius: ${INNER_RADIUS}px;
        border-color: ${isSelected ? selectedBorder : euiTheme.colors.borderBaseSubdued};
        box-shadow: ${isSelected ? `0 0 0 1px ${selectedBorder}` : 'none'};

        &:hover {
          border-color: ${isSelected ? selectedBorder : euiTheme.components.forms.borderHovered};
        }
      `}
    >
      <EuiFlexGroup direction="column" alignItems="flexStart" gutterSize="s" responsive={false}>
        <ProposalStatusBadge proposalId={id} />
        <BodyText lines={ACTION_TITLE_LINES}>{title}</BodyText>
        <EuiText
          size="xs"
          color="subdued"
          css={css`
            line-height: ${META_LINE_HEIGHT}px;
          `}
        >
          {index === 0 && (
            <>
              <span
                css={css`
                  color: ${euiTheme.colors.textPrimary};
                `}
              >
                {RECOMMENDED_LABEL}
              </span>
              {' · '}
            </>
          )}
          {PROPOSAL_CONFIDENCE_LABELS[confidence]}
        </EuiText>
      </EuiFlexGroup>
    </EuiPanel>
  );
};

const ActionsList = ({
  proposals,
  shownCount,
  isCollapsible,
  selectedIndex,
}: {
  proposals: InvestigationProposalSummary[];
  shownCount: number;
  isCollapsible: boolean;
  selectedIndex: number | null;
}): React.ReactElement => (
  <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
    {proposals.slice(0, shownCount).map((proposal, index) => (
      <EuiFlexItem key={proposal.id} grow={false}>
        <ActionCard proposal={proposal} index={index} isSelected={selectedIndex === index} />
      </EuiFlexItem>
    ))}
    {isCollapsible && (
      <EuiFlexItem grow={false}>
        <ActionsFoldButtons shownCount={shownCount} hiddenCount={proposals.length - shownCount} />
      </EuiFlexItem>
    )}
  </EuiFlexGroup>
);

/**
 * A click inside a flyout bubbles through its portal to the node, which would select it; this keeps
 * the click inside the flyout.
 */
const FlyoutClickBoundary = ({ children }: { children: React.ReactNode }) => (
  <div role="presentation" onClick={(event) => event.stopPropagation()}>
    {children}
  </div>
);

/**
 * The trigger's link. A single alert whose source has a registered flyout opens it here, so the
 * user stays on the investigation; every other trigger keeps following its link.
 */
const TriggerLink = ({ link, subject }: { link: SubjectLink; subject?: SubjectRowData }) => {
  const { href, onClick: onLinkClick, isExternal: isSlack } = link;
  const { onClick: onTriggerLinkClick, flyout } = useSubjectFlyout(subject, href, {
    onlyRegistered: true,
    onLinkClick,
  });
  if (!href) {
    return null;
  }
  return (
    <>
      <EuiText size="xs">
        <EuiLink
          href={href}
          external={isSlack}
          target={isSlack ? '_blank' : undefined}
          data-test-subj="investigationHypothesisTreeTriggerLink"
          // Following the link should not also select the node.
          onClick={(event: React.MouseEvent) => {
            event.stopPropagation();
            onTriggerLinkClick?.(event);
          }}
        >
          {isSlack ? OPEN_SLACK_THREAD_LABEL : VIEW_ALERT_LABEL}
        </EuiLink>
      </EuiText>
      {flyout && <FlyoutClickBoundary>{flyout}</FlyoutClickBoundary>}
    </>
  );
};

/** The link of a trigger card whose alerts share it with other subjects: the alerts list, filtered. */
const AlertsListLink = ({
  link: { href, onClick },
  alertCount,
}: {
  link: SubjectLink;
  alertCount: number;
}): React.ReactElement | null => {
  if (!href) {
    return null;
  }
  return (
    <EuiText size="xs">
      <EuiLink
        href={href}
        data-test-subj="investigationHypothesisTreeTriggerLink"
        // Following the link should not also select the node.
        onClick={(event: React.MouseEvent<HTMLAnchorElement>) => {
          event.stopPropagation();
          onClick?.(event);
        }}
      >
        {viewAlertsLabel(alertCount)}
      </EuiLink>
    </EuiText>
  );
};

/** The header button of a trigger for several alerts, which opens the alerts list filtered to them. */
const AlertsListButton = ({
  link: { href, onClick },
  alertCount,
}: {
  link: SubjectLink;
  alertCount: number;
}): React.ReactElement | null => {
  if (!href) {
    return null;
  }
  const label = viewAlertsLabel(alertCount);
  return (
    <EuiToolTip content={label} disableScreenReaderOutput>
      <EuiButtonIcon
        size="s"
        color="text"
        iconType="external"
        href={href}
        aria-label={label}
        data-test-subj="investigationHypothesisTreeTriggerLink"
        // Following the link should not also select the node.
        onClick={(event: React.MouseEvent<HTMLAnchorElement>) => {
          event.stopPropagation();
          onClick?.(event);
        }}
      />
    </EuiToolTip>
  );
};

const STATUS_SUMMARY_ORDER: readonly HypothesisStatus[] = [
  'confirmed',
  'investigating',
  'dismissed',
];

const getStatusSummaryLabels = (counts: HypothesisStatusCounts, isRunning: boolean): string[] =>
  STATUS_SUMMARY_ORDER.filter((status) => counts[status] > 0).map((status) =>
    hypothesisStatusSummaryLabel(status, counts[status], isRunning)
  );

/** "1 confirmed · 4 dismissed", in the status colours, under the chip of a hidden row. */
const HypothesesStatusSummary = ({
  counts,
  isRunning,
}: {
  counts: HypothesisStatusCounts;
  isRunning: boolean;
}): React.ReactElement => {
  const { colors } = useEuiTheme().euiTheme;
  const statusColors: Record<HypothesisStatus, string> = {
    confirmed: colors.textSuccess,
    investigating: colors.textSubdued,
    dismissed: colors.textDisabled,
  };
  return (
    <span data-test-subj="investigationHypothesisTreeStatusSummary">
      {STATUS_SUMMARY_ORDER.filter((status) => counts[status] > 0).map((status, index) => (
        <span key={status}>
          {index > 0 && (
            <span
              css={css`
                color: ${colors.textDisabled};
              `}
            >
              {' · '}
            </span>
          )}
          <span
            css={css`
              color: ${statusColors[status]};
            `}
          >
            {hypothesisStatusSummaryLabel(status, counts[status], isRunning)}
          </span>
        </span>
      ))}
    </span>
  );
};

/**
 * The buttons under a long list of proposed actions: one reveals the next batch while some are
 * hidden, the other folds the list once more than the first few are shown.
 */
const ActionsFoldButtons = ({
  shownCount,
  hiddenCount,
}: {
  shownCount: number;
  hiddenCount: number;
}): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { onShowMoreActions, onShowFewerActions } = useContext(HypothesisTreeActionsContext);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const fewerButtonRef = useRef<HTMLButtonElement>(null);
  // The button just used can disappear, so focus moves to the other one rather than being lost.
  const pendingFocusRef = useRef<React.RefObject<HTMLButtonElement> | null>(null);
  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (pending?.current) {
      pending.current.focus();
      pendingFocusRef.current = null;
    }
  }, [shownCount, hiddenCount]);

  return (
    <EuiFlexGroup
      justifyContent="center"
      gutterSize="s"
      responsive={false}
      css={css`
        padding-top: ${euiTheme.size.s};
      `}
    >
      {hiddenCount > 0 && (
        <EuiButtonEmpty
          buttonRef={moreButtonRef}
          size="s"
          color="primary"
          iconType="chevronSingleDown"
          iconSide="left"
          aria-expanded={false}
          onClick={(event: React.MouseEvent) => {
            // The node's own click would select the first action instead.
            event.stopPropagation();
            pendingFocusRef.current = hiddenCount <= ACTIONS_REVEAL_BATCH ? fewerButtonRef : null;
            onShowMoreActions();
          }}
          data-test-subj="investigationHypothesisTreeMoreActions"
        >
          {showMoreActionsLabel(Math.min(hiddenCount, ACTIONS_REVEAL_BATCH))}
        </EuiButtonEmpty>
      )}
      {shownCount > COLLAPSED_ACTIONS_LIMIT && (
        <EuiButtonEmpty
          buttonRef={fewerButtonRef}
          size="s"
          color="primary"
          iconType="chevronSingleUp"
          iconSide="left"
          onClick={(event: React.MouseEvent) => {
            event.stopPropagation();
            pendingFocusRef.current = moreButtonRef;
            onShowFewerActions();
          }}
          data-test-subj="investigationHypothesisTreeFewerActions"
        >
          {SHOW_LESS_LABEL}
        </EuiButtonEmpty>
      )}
    </EuiFlexGroup>
  );
};

const HypothesisTreeNodeComponent = ({
  id,
  data,
}: NodeProps<HypothesisTreeFlowNode>): React.ReactElement => {
  const { isSelected, isDimmed, isRunning } = data;
  const { onSelectNode, onToggleHypotheses, onExpandHypotheses } = useContext(
    HypothesisTreeActionsContext
  );
  const focusRef = useHypothesesToggleFocus<HTMLDivElement>(id);
  const triggerSubjects = data.kind === 'trigger' ? data.subjects : NO_SUBJECTS;
  const triggerAlertCount = triggerSubjects.filter(({ type }) => type === 'alert').length;
  const isAlertsTrigger = isHeaderOnlyTrigger(data);
  // Several alerts have no single page: the link opens the alerts list filtered to them.
  const hasSeveralAlerts = triggerAlertCount > 1;
  const singleSubjectLink = useSubjectLink(hasSeveralAlerts ? undefined : triggerSubjects[0]);
  const alertsListLink = useAlertsListLink(hasSeveralAlerts ? triggerSubjects : NO_SUBJECTS);
  const [firstTriggerSubject] = triggerSubjects;
  const firstTriggerTitle = useSlackEmojiTitle(
    firstTriggerSubject ? getSubjectTitle(firstTriggerSubject) : '',
    firstTriggerSubject
  );
  const shellProps = { width: getHypothesisTreeNodeWidth(data), isSelected, isDimmed };
  // The chips toggle the row, and the actions node's cards are buttons themselves.
  const selectableProps = { ...shellProps, onActivate: () => onSelectNode(id) };

  switch (data.kind) {
    case 'trigger': {
      if (isAlertsTrigger) {
        return (
          <NodeShell
            kind="trigger"
            tone="danger"
            header={{
              icon: <LeadingIcon type="warning" />,
              label: triggerAlertsLabel(triggerAlertCount),
              trailing: <AlertsListButton link={alertsListLink} alertCount={triggerAlertCount} />,
            }}
            {...selectableProps}
          />
        );
      }
      const [first, ...rest] = data.subjects;
      const type = first ? getSubjectDisplayType(first) : undefined;
      return (
        <NodeShell
          kind="trigger"
          tone={type ? TRIGGER_TONES[type] : 'danger'}
          header={{
            icon: <LeadingIcon type={type ? TRIGGER_ICONS[type] : 'magnifyExclamation'} />,
            label: type ? subjectTriggerLabel(type) : NODE_LABELS.trigger,
          }}
          {...selectableProps}
          inner={
            <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
              <BodyText lines={2}>{first ? firstTriggerTitle : data.title}</BodyText>
              {rest.length > 0 && (
                <EuiText size="xs" color="subdued">
                  {moreSubjectsLabel(rest.length)}
                </EuiText>
              )}
              {hasSeveralAlerts ? (
                <AlertsListLink link={alertsListLink} alertCount={triggerAlertCount} />
              ) : (
                <TriggerLink link={singleSubjectLink} subject={triggerSubjects[0]} />
              )}
            </EuiFlexGroup>
          }
        />
      );
    }

    case 'hypotheses': {
      const hasHypotheses = data.total > 0;
      return (
        <NodeShell
          kind="hypotheses"
          tone="neutral"
          header={{
            icon: <LeadingIcon type="branch" />,
            label: HYPOTHESES_LABEL,
            isTitle: true,
            subtitle:
              hasHypotheses && !data.isRowShown ? (
                <HypothesesStatusSummary counts={data.counts} isRunning={isRunning} />
              ) : undefined,
            trailing: hasHypotheses ? (
              <HeaderIcon type={data.isRowShown ? 'minimize' : 'maximize'} />
            ) : undefined,
          }}
          {...shellProps}
          {...(hasHypotheses && {
            // The label replaces the visible text, so a hidden row's counts are repeated in it.
            ariaLabel: [
              hypothesesCountLabel(data.total),
              ...(data.isRowShown ? [] : getStatusSummaryLabels(data.counts, isRunning)),
            ].join(', '),
            isExpanded: data.isRowShown,
            onActivate: onToggleHypotheses,
          })}
        />
      );
    }

    case 'hypothesis': {
      const { status, confidence, candidate } = data.hypothesis;
      return (
        <NodeShell
          kind="hypothesis"
          tone={status === 'confirmed' ? 'success' : 'neutral'}
          header={{
            icon: getHypothesisIcon(status, isRunning),
            label: withConfidenceLabel(getHypothesisStatusLabel(status, isRunning), confidence),
          }}
          {...selectableProps}
          focusRef={focusRef}
          revealIndex={data.rowIndex}
          inner={
            <BodyText lines={HYPOTHESIS_TITLE_LINES} isFixedHeight>
              {candidate}
            </BodyText>
          }
        />
      );
    }

    case 'moreHypotheses':
      return (
        <NodeShell
          kind="moreHypotheses"
          tone="neutral"
          header={{
            icon: <LeadingIcon type="branch" />,
            label: moreHypothesesLabel(data.hiddenCount),
            isTitle: true,
            trailing: <HeaderIcon type="maximize" />,
          }}
          {...shellProps}
          ariaLabel={showMoreHypothesesLabel(data.hiddenCount)}
          isExpanded={false}
          onActivate={onExpandHypotheses}
        />
      );

    case 'conclusion':
      return (
        <NodeShell
          kind="conclusion"
          tone="success"
          header={{
            icon: <LeadingIcon type="checkCircle" />,
            label:
              data.confidence === undefined
                ? NODE_LABELS.conclusion
                : withConfidenceLabel(NODE_LABELS.conclusion, data.confidence),
          }}
          {...selectableProps}
          inner={<ClampedMarkdown text={data.conclusion} lines={CONCLUSION_LINES} />}
        />
      );

    case 'actions':
      return (
        <NodeShell
          kind="actions"
          tone="primary"
          header={{
            icon: <LeadingIcon type="play" />,
            label: actionsCountLabel(data.proposals.length),
          }}
          {...shellProps}
        >
          <ActionsList
            proposals={data.proposals}
            shownCount={data.shownCount}
            isCollapsible={data.isCollapsible}
            selectedIndex={data.selectedActionIndex}
          />
        </NodeShell>
      );

    default: {
      const exhaustive: never = data;
      throw new Error(`Unhandled hypothesis tree node: ${JSON.stringify(exhaustive)}`);
    }
  }
};

export const HypothesisTreeNode = memo(HypothesisTreeNodeComponent);
