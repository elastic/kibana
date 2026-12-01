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
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiLoadingSpinner,
  EuiMarkdownFormat,
  EuiPanel,
  EuiText,
  EuiTitle,
  useEuiTheme,
  type IconType,
} from '@elastic/eui';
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
import { useSubjectFlyout } from '../../subjects/attachments/use_subject_flyout';
import { SUBJECT_TYPE_LABELS } from '../../subjects/attachments/translations';
import { HYPOTHESIS_STATUS_LABELS, confidenceLabel } from '../attachments/translations';
import {
  HYPOTHESIS_TREE_NODE_IDS,
  type HypothesisTreeNodeData,
  type HypothesisTreeNodeKind,
} from './build_hypothesis_graph';
import {
  HYPOTHESIS_TREE_ESTIMATED_NODE_HEIGHT,
  HYPOTHESIS_TREE_NODE_WIDTH,
} from './layout_hypothesis_graph';
import { ProposalStatusBadge } from './proposal_status_badge';
import {
  NODE_LABELS,
  OPEN_SLACK_THREAD_LABEL,
  PROPOSAL_CONFIDENCE_LABELS,
  SHOW_ALL_LABEL,
  SHOW_FEWER_HYPOTHESES_LABEL,
  SHOW_FEWER_LABEL,
  VIEW_ALERT_LABEL,
  actionsCountLabel,
  getHypothesisStatusLabel,
  hypothesesCountLabel,
  hypothesisStatusCountLabel,
  moreActionsLabel,
  moreHypothesesLabel,
  moreSubjectsLabel,
  viewAlertsLabel,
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
  /** Unfolds the proposed actions, or folds them again. */
  onToggleActions: () => void;
  /** Expands the hypothesis row, or folds it again. */
  onToggleHypotheses: () => void;
  /** Whether the node should take focus because the hypotheses toggle just used is gone. */
  isHypothesesFocusTarget: (nodeId: string) => boolean;
  /** Called once the focus target has taken focus. */
  onHypothesesFocusTargetFocused: () => void;
}

/** Lets the nodes and action cards reach the canvas without going through node data. */
export const HypothesisTreeActionsContext = createContext<HypothesisTreeActionsContextValue>({
  onSelectAction: () => {},
  onSelectNode: () => {},
  onToggleActions: () => {},
  onToggleHypotheses: () => {},
  isHypothesesFocusTarget: () => false,
  onHypothesesFocusTargetFocused: () => {},
});

/** How long a node that should take focus waits for React Flow to measure and show it. */
const FOCUS_TIMEOUT_MS = 2000;

/** Focuses the node's element when it appears because a hypotheses toggle was just used. */
const useHypothesesToggleFocus = <T extends HTMLElement>(nodeId: string): React.RefObject<T> => {
  const ref = useRef<T>(null);
  const { isHypothesesFocusTarget, onHypothesesFocusTargetFocused } = useContext(
    HypothesisTreeActionsContext
  );
  useEffect(() => {
    const deadline = performance.now() + FOCUS_TIMEOUT_MS;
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
      } else if (performance.now() < deadline) {
        frame = requestAnimationFrame(focus);
      }
    };
    focus();
    return () => cancelAnimationFrame(frame);
  }, [isHypothesesFocusTarget, nodeId, onHypothesesFocusTargetFocused]);
  return ref;
};

/** Height of the coloured band that carries a node's role label. */
const OUTER_HEADER_HEIGHT = 40;
const OUTER_PADDING = 4;
const INNER_PADDING = 16;
const BODY_LINE_HEIGHT = 20;
const DIMMED_OPACITY = 0.45;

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

interface RoleColors {
  background: string;
  border: string;
  strongBorder: string;
  label: string;
}

const useRoleColors = (kind: HypothesisTreeNodeKind): RoleColors => {
  const { colors } = useEuiTheme().euiTheme;
  switch (kind) {
    case 'trigger':
      return {
        background: colors.backgroundBaseDanger,
        border: colors.borderBaseDanger,
        strongBorder: colors.borderStrongDanger,
        label: colors.textDanger,
      };
    case 'hypothesis':
      return {
        background: colors.backgroundBaseHighlighted,
        border: colors.borderBaseSubdued,
        strongBorder: colors.borderStrongText,
        label: colors.textSubdued,
      };
    case 'hypotheses':
    case 'moreHypotheses':
      return {
        background: colors.backgroundBasePlain,
        border: colors.borderBaseSubdued,
        strongBorder: colors.borderStrongText,
        label: colors.textSubdued,
      };
    case 'conclusion':
      return {
        background: colors.backgroundBaseSuccess,
        border: colors.borderBaseSuccess,
        strongBorder: colors.borderStrongSuccess,
        label: colors.textSuccess,
      };
    case 'actions':
      return {
        background: colors.backgroundBasePrimary,
        border: colors.borderBasePrimary,
        strongBorder: colors.borderStrongPrimary,
        label: colors.textPrimary,
      };
    default: {
      const exhaustive: never = kind;
      throw new Error(`Unhandled hypothesis tree node: ${exhaustive}`);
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

const NodeShell = ({
  kind,
  label,
  isSelected,
  isDimmed,
  revealIndex,
  footer,
  onActivate,
  focusRef,
  children,
}: {
  kind: HypothesisTreeNodeKind;
  label: string;
  /**
   * Makes the node a button that opens its details from the keyboard (Enter or Space). Mouse
   * clicks reach the canvas through React Flow's `onNodeClick` instead.
   */
  onActivate?: () => void;
  focusRef?: React.Ref<HTMLDivElement>;
  /** Rendered on the outer band below the header, for nodes without an inner card. */
  footer?: React.ReactNode;
  isSelected: boolean;
  isDimmed: boolean;
  /** Fades the node in on mount, staggered by its position in the row. */
  revealIndex?: number;
  children?: React.ReactNode;
}): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const roleColors = useRoleColors(kind);
  const buttonProps = onActivate
    ? {
        role: 'button',
        tabIndex: 0,
        'aria-pressed': isSelected,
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
        width: ${HYPOTHESIS_TREE_NODE_WIDTH[kind]}px;
        padding: 0 ${OUTER_PADDING}px ${children ? OUTER_PADDING : 0}px;
        background: ${roleColors.background};
        border: ${euiTheme.border.width.thin} solid
          ${isSelected ? roleColors.strongBorder : roleColors.border};
        border-radius: ${euiTheme.border.radius.medium};
        box-shadow: ${isSelected ? `0 0 0 2px ${roleColors.strongBorder}` : 'none'};
        cursor: pointer;
        opacity: ${isDimmed ? DIMMED_OPACITY : 1};
        transition:
          opacity ${euiTheme.animation.normal} ease,
          border-color ${euiTheme.animation.fast} ease;

        &:hover {
          border-color: ${roleColors.strongBorder};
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
      <EuiFlexGroup
        alignItems="center"
        justifyContent="spaceBetween"
        gutterSize="s"
        responsive={false}
        css={css`
          height: ${OUTER_HEADER_HEIGHT}px;
          padding: 0 ${euiTheme.size.xs} 0 ${euiTheme.size.s};
        `}
      >
        <EuiFlexItem grow={false}>
          <EuiText
            size="s"
            css={css`
              color: ${roleColors.label};
              line-height: 18px;
            `}
          >
            {label}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
      {footer && (
        <div
          css={css`
            padding: 0 ${euiTheme.size.s} ${euiTheme.size.m};
          `}
        >
          {footer}
        </div>
      )}
      {children && (
        <div
          css={css`
            box-sizing: border-box;
            margin-top: ${euiTheme.size.xs};
            padding: ${INNER_PADDING}px;
            background: ${euiTheme.colors.backgroundBasePlain};
            border: ${euiTheme.border.thin};
            border-color: ${euiTheme.colors.borderBaseSubdued};
            border-radius: ${euiTheme.size.s};
          `}
        >
          {children}
        </div>
      )}
      <Handle
        type="source"
        position={Position.Bottom}
        isConnectable={false}
        css={hiddenHandleCss}
      />
    </div>
  );
};

const BodyText = ({
  children,
  lines,
  bold = false,
}: {
  children: React.ReactNode;
  lines: number;
  bold?: boolean;
}): React.ReactElement => (
  <EuiText
    size="s"
    css={css`
      line-height: ${BODY_LINE_HEIGHT}px;
      min-height: ${lines * BODY_LINE_HEIGHT}px;
      ${bold && 'font-weight: 700;'}
      ${clampLines(lines)}
    `}
  >
    {children}
  </EuiText>
);

const ClampedMarkdown = ({
  text,
  lines,
  color,
}: {
  text: string;
  lines: number;
  color?: 'subdued';
}): React.ReactElement => (
  <div
    css={css`
      min-height: ${lines * BODY_LINE_HEIGHT}px;
      ${clampLines(lines)}
    `}
  >
    <EuiMarkdownFormat textSize="s" color={color}>
      {text}
    </EuiMarkdownFormat>
  </div>
);

const TRIGGER_ICONS: Record<InvestigationSubjectType, IconType> = {
  alert: 'warning',
  significant_event: 'sparkles',
  manual: 'question',
  slack_thread: 'logoSlack',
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

  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="m"
      data-test-subj={`investigationHypothesisTreeAction-${index}`}
      aria-label={title}
      onClick={(event: React.MouseEvent) => {
        // The node's own click would select the stack as a whole rather than this action.
        event.stopPropagation();
        onSelectAction(index);
      }}
      css={css`
        position: relative;
        width: 100%;
        text-align: left;
        border-color: ${
          isSelected ? euiTheme.colors.borderStrongPrimary : euiTheme.colors.borderBaseSubdued
        };
        box-shadow: ${isSelected ? `0 0 0 1px ${euiTheme.colors.borderStrongPrimary}` : 'none'};

        &:hover {
          border-color: ${euiTheme.colors.borderStrongPrimary};
        }
      `}
    >
      <BodyText lines={3} bold>
        {title}
      </BodyText>
      <EuiFlexGroup
        alignItems="center"
        justifyContent="spaceBetween"
        gutterSize="s"
        responsive={false}
        wrap
        css={css`
          margin-top: ${euiTheme.size.s};
        `}
      >
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            {PROPOSAL_CONFIDENCE_LABELS[confidence]}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <ProposalStatusBadge proposalId={id} />
        </EuiFlexItem>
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
        <MoreActionsCard
          hiddenCount={proposals.length - shownCount}
          isExpanded={shownCount === proposals.length}
        />
      </EuiFlexItem>
    )}
  </EuiFlexGroup>
);

const STATUS_COUNT_BADGES: ReadonlyArray<{
  status: HypothesisStatus;
  color: string;
  iconType?: IconType;
}> = [
  { status: 'confirmed', color: 'success', iconType: 'check' },
  { status: 'dismissed', color: 'default', iconType: 'cross' },
  { status: 'investigating', color: 'hollow' },
];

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
const TriggerLink = ({
  link,
  subject,
  alertCount,
}: {
  link: SubjectLink;
  subject?: SubjectRowData;
  alertCount: number;
}) => {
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
          {isSlack
            ? OPEN_SLACK_THREAD_LABEL
            : alertCount > 1
              ? viewAlertsLabel(alertCount)
              : VIEW_ALERT_LABEL}
        </EuiLink>
      </EuiText>
      {flyout && <FlyoutClickBoundary>{flyout}</FlyoutClickBoundary>}
    </>
  );
};

/** How far each card of the collapsed stack sits behind the one in front. */
const STACK_OFFSET = 4;

/** The card at the end of a folded hypothesis row that expands it. */
const MoreHypothesesCard = ({
  hiddenCount,
  hiddenCounts,
  isDimmed,
  isRunning,
}: {
  hiddenCount: number;
  hiddenCounts: Record<HypothesisStatus, number>;
  isDimmed: boolean;
  isRunning: boolean;
}): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { colors } = euiTheme;
  const foldCardCss = useFoldCardCss();
  const { onToggleHypotheses } = useContext(HypothesisTreeActionsContext);
  const focusRef = useHypothesesToggleFocus<HTMLDivElement>(
    HYPOTHESIS_TREE_NODE_IDS.moreHypotheses
  );
  const stackOffset = STACK_OFFSET * 2;
  const hiddenSummary = STATUS_COUNT_BADGES.filter(({ status }) => hiddenCounts[status] > 0)
    .map(({ status }) => hypothesisStatusCountLabel(status, hiddenCounts[status], isRunning))
    .join(' · ');
  const stackShadow = [1, 2]
    .flatMap((depth) => [
      `${depth * STACK_OFFSET}px ${depth * STACK_OFFSET}px 0 -1px ${colors.backgroundBasePlain}`,
      `${depth * STACK_OFFSET}px ${depth * STACK_OFFSET}px 0 0 ${colors.borderBasePlain}`,
    ])
    .join(', ');

  return (
    <div
      ref={focusRef}
      data-test-subj="investigationHypothesisTreeNode-moreHypotheses"
      role="button"
      tabIndex={0}
      aria-expanded={false}
      onKeyDown={onToggleKeyDown(onToggleHypotheses)}
      css={[
        foldCardCss,
        css`
          width: ${HYPOTHESIS_TREE_NODE_WIDTH.moreHypotheses - stackOffset}px;
          height: ${HYPOTHESIS_TREE_ESTIMATED_NODE_HEIGHT.moreHypotheses - stackOffset}px;
          padding: ${euiTheme.size.base};
          box-shadow: ${stackShadow};
          opacity: ${isDimmed ? DIMMED_OPACITY : 1};
        `,
      ]}
    >
      <Handle type="target" position={Position.Top} isConnectable={false} css={hiddenHandleCss} />
      <EuiTitle size="s">
        <span>{moreHypothesesLabel(hiddenCount)}</span>
      </EuiTitle>
      <EuiText size="xs" color="subdued">
        {hiddenSummary}
      </EuiText>
      <FoldToggleLabel isExpanded={false} direction="horizontal" />
    </div>
  );
};

/** The chip's button that folds an expanded hypothesis row again. */
const ShowFewerHypothesesButton = (): React.ReactElement => {
  const { onToggleHypotheses } = useContext(HypothesisTreeActionsContext);
  return (
    <EuiButtonEmpty
      size="xs"
      flush="left"
      iconType="chevronSingleLeft"
      aria-expanded={true}
      aria-label={SHOW_FEWER_HYPOTHESES_LABEL}
      onClick={onToggleHypotheses}
      data-test-subj="investigationHypothesisTreeShowFewerHypotheses"
    >
      {SHOW_FEWER_LABEL}
    </EuiButtonEmpty>
  );
};

/** Enter or Space on a fold card toggles it, as a click does. */
const onToggleKeyDown =
  (onToggle: () => void) =>
  (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return;
    }
    event.preventDefault();
    onToggle();
  };

/** The dashed card that stands for folded-away items. */
const useFoldCardCss = () => {
  const { euiTheme } = useEuiTheme();
  const { colors, border } = euiTheme;
  return css`
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    background: ${colors.backgroundBasePlain};
    border: ${border.width.thick} dashed ${colors.borderBaseProminent};
    border-radius: ${border.radius.medium};
    cursor: pointer;
    transition:
      opacity ${euiTheme.animation.normal} ease,
      border-color ${euiTheme.animation.fast} ease;

    &:hover {
      border-color: ${colors.borderStrongPrimary};
    }

    &:focus-visible {
      outline: ${euiTheme.focus.width} solid ${euiTheme.focus.color};
      outline-offset: ${euiTheme.focus.width};
    }

    @media (prefers-reduced-motion: reduce) {
      transition: none;
    }
  `;
};

/** "Show all" or "Show fewer", with a chevron pointing where the folded items go. */
const FoldToggleLabel = ({
  isExpanded,
  direction,
}: {
  isExpanded: boolean;
  /** A row unfolds sideways, a list downwards. */
  direction: 'horizontal' | 'vertical';
}): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { colors, border } = euiTheme;
  const showAllIcon = direction === 'horizontal' ? 'chevronSingleRight' : 'chevronSingleDown';
  const showFewerIcon = direction === 'horizontal' ? 'chevronSingleLeft' : 'chevronSingleUp';
  return (
    <EuiText
      size="s"
      css={css`
        margin-top: ${direction === 'horizontal' ? euiTheme.size.m : euiTheme.size.xs};
        padding: ${euiTheme.size.xs} ${euiTheme.size.s};
        border-radius: ${border.radius.small};
        background: ${colors.backgroundBasePrimary};
        color: ${colors.textPrimary};
        font-weight: ${euiTheme.font.weight.semiBold};
      `}
    >
      <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false} component="span">
        <span>{isExpanded ? SHOW_FEWER_LABEL : SHOW_ALL_LABEL}</span>
        <EuiIcon type={isExpanded ? showFewerIcon : showAllIcon} size="s" aria-hidden={true} />
      </EuiFlexGroup>
    </EuiText>
  );
};

/** The card at the end of a long list of proposed actions that unfolds it, or folds it again. */
const MoreActionsCard = ({
  hiddenCount,
  isExpanded,
}: {
  hiddenCount: number;
  isExpanded: boolean;
}): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const foldCardCss = useFoldCardCss();
  const { onToggleActions } = useContext(HypothesisTreeActionsContext);

  return (
    <div
      data-test-subj="investigationHypothesisTreeMoreActions"
      role="button"
      tabIndex={0}
      aria-expanded={isExpanded}
      onKeyDown={onToggleKeyDown(onToggleActions)}
      onClick={(event: React.MouseEvent) => {
        // The node's own click would select the first action instead.
        event.stopPropagation();
        onToggleActions();
      }}
      css={[
        foldCardCss,
        css`
          width: 100%;
          padding: ${euiTheme.size.m};
        `,
      ]}
    >
      {!isExpanded && (
        <EuiText size="s">
          <strong>{moreActionsLabel(hiddenCount)}</strong>
        </EuiText>
      )}
      <FoldToggleLabel isExpanded={isExpanded} direction="vertical" />
    </div>
  );
};

const HypothesisTreeNodeComponent = ({
  id,
  data,
}: NodeProps<HypothesisTreeFlowNode>): React.ReactElement => {
  const { isSelected, isDimmed } = data;
  const { onSelectNode } = useContext(HypothesisTreeActionsContext);
  const focusRef = useHypothesesToggleFocus<HTMLDivElement>(id);
  const triggerSubjects = data.kind === 'trigger' ? data.subjects : NO_SUBJECTS;
  const triggerAlertCount = triggerSubjects.filter(({ type }) => type === 'alert').length;
  // Several alerts have no single page: the link opens the alerts list filtered to them.
  const singleSubjectLink = useSubjectLink(triggerAlertCount > 1 ? undefined : triggerSubjects[0]);
  const alertsListLink = useAlertsListLink(triggerAlertCount > 1 ? triggerSubjects : NO_SUBJECTS);
  const triggerLink = triggerAlertCount > 1 ? alertsListLink : singleSubjectLink;
  const shellProps = { isSelected, isDimmed };
  // The chip only summarizes the row below it, and the actions node's cards are buttons themselves.
  const selectableProps = { ...shellProps, onActivate: () => onSelectNode(id) };

  switch (data.kind) {
    case 'trigger': {
      const [first, ...rest] = data.subjects;
      return (
        <NodeShell kind="trigger" label={NODE_LABELS.trigger} {...selectableProps}>
          <EuiFlexGroup alignItems="flexStart" gutterSize="s" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiIcon
                type={first ? TRIGGER_ICONS[getSubjectDisplayType(first)] : 'magnifyExclamation'}
                size="m"
                aria-hidden={true}
              />
            </EuiFlexItem>
            <EuiFlexItem>
              <BodyText lines={2} bold>
                {first ? getSubjectTitle(first) : data.title}
              </BodyText>
              {first && (
                <EuiText size="xs" color="subdued">
                  {SUBJECT_TYPE_LABELS[getSubjectDisplayType(first)]}
                  {rest.length > 0 && ` · ${moreSubjectsLabel(rest.length)}`}
                </EuiText>
              )}
              <TriggerLink
                link={triggerLink}
                subject={triggerAlertCount > 1 ? undefined : triggerSubjects[0]}
                alertCount={triggerAlertCount}
              />
            </EuiFlexItem>
          </EuiFlexGroup>
        </NodeShell>
      );
    }

    case 'hypotheses':
      return (
        <NodeShell
          kind="hypotheses"
          label={hypothesesCountLabel(data.total)}
          {...shellProps}
          footer={
            <>
              <EuiFlexGroup gutterSize="xs" responsive={false} wrap>
                {STATUS_COUNT_BADGES.filter(({ status }) => data.counts[status] > 0).map(
                  ({ status, color, iconType }) => (
                    <EuiFlexItem grow={false} key={status}>
                      <EuiBadge color={color} iconType={iconType}>
                        {hypothesisStatusCountLabel(status, data.counts[status], data.isRunning)}
                      </EuiBadge>
                    </EuiFlexItem>
                  )
                )}
              </EuiFlexGroup>
              {data.isRowExpanded && <ShowFewerHypothesesButton />}
            </>
          }
        />
      );

    case 'hypothesis':
      return (
        <NodeShell
          kind="hypothesis"
          label={NODE_LABELS.hypothesis}
          {...selectableProps}
          focusRef={focusRef}
          revealIndex={data.rowIndex}
        >
          <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
            <EuiFlexGroup
              alignItems="center"
              justifyContent="spaceBetween"
              gutterSize="s"
              responsive={false}
            >
              <EuiFlexItem grow={false}>
                <HypothesisStatusBadge status={data.hypothesis.status} isRunning={data.isRunning} />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiText size="xs" color="subdued">
                  {confidenceLabel(data.hypothesis.confidence)}
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
            <BodyText lines={2} bold>
              {data.hypothesis.candidate}
            </BodyText>
            <ClampedMarkdown text={data.hypothesis.reason ?? ''} lines={3} color="subdued" />
          </EuiFlexGroup>
        </NodeShell>
      );

    case 'moreHypotheses':
      return (
        <MoreHypothesesCard
          hiddenCount={data.hiddenCount}
          hiddenCounts={data.hiddenCounts}
          isDimmed={isDimmed}
          isRunning={data.isRunning}
        />
      );

    case 'conclusion':
      return (
        <NodeShell kind="conclusion" label={NODE_LABELS.conclusion} {...selectableProps}>
          <ClampedMarkdown text={data.conclusion} lines={4} />
        </NodeShell>
      );

    case 'actions':
      return (
        <NodeShell
          kind="actions"
          label={actionsCountLabel(data.proposals.length)}
          {...shellProps}
          footer={
            <ActionsList
              proposals={data.proposals}
              shownCount={data.shownCount}
              isCollapsible={data.isCollapsible}
              selectedIndex={data.selectedActionIndex}
            />
          }
        />
      );

    default: {
      const exhaustive: never = data;
      throw new Error(`Unhandled hypothesis tree node: ${JSON.stringify(exhaustive)}`);
    }
  }
};

export const HypothesisTreeNode = memo(HypothesisTreeNodeComponent);
