/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { isEqual } from 'lodash';
import { FormattedMessage, FormattedTime } from '@kbn/i18n-react';
import { css } from '@emotion/react';
import type { IconType } from '@elastic/eui';
import {
  EuiButtonIcon,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiIcon,
  EuiIconTip,
  EuiPanel,
  EuiPopover,
  EuiText,
  EuiToolTip,
  euiTextTruncate,
  useEuiTheme,
} from '@elastic/eui';
import type {
  InvestigationSubject,
  InvestigationSubjectType,
  SubjectVia,
} from '../../../common/subjects/subject';
import type { InvestigationAttachmentContentProps } from '../../investigation_attachments';
import { getSubjectDisplayType, getSubjectTitle, type SubjectRowData } from './subject_title';
import { useAlertsListLink, useSubjectLink, useViaLink } from './subject_link';
import { useSubjectFlyout } from './use_subject_flyout';
import {
  AUTOMATION_LABEL,
  COLLAPSE_LABEL,
  EXPAND_LABEL,
  MORE_OPTIONS,
  OPEN_IN_FLYOUT,
  OPEN_IN_NEW_TAB,
  OPEN_NEW_TAB,
  OPENS_IN_NEW_TAB,
  VIEW_AUTOMATION,
  alertsCountLabel,
  subjectAutomatedTriggerLabel,
  subjectTriggerLabel,
} from './translations';

const SUBJECT_ICONS: Record<InvestigationSubjectType, IconType> = {
  alert: 'warning',
  significant_event: 'sparkles',
  manual: 'question',
  slack_thread: 'logoSlack',
};

type SubjectIconTone = 'danger' | 'neutral' | 'logo';

const SUBJECT_ICON_TONES: Record<InvestigationSubjectType, SubjectIconTone> = {
  alert: 'danger',
  significant_event: 'danger',
  manual: 'neutral',
  slack_thread: 'logo',
};

const SubjectIcon = ({ iconType, tone }: { iconType: IconType; tone: SubjectIconTone }) => {
  const { euiTheme } = useEuiTheme();
  const { background, color, boxShadow } = {
    danger: {
      background: euiTheme.colors.backgroundLightDanger,
      color: euiTheme.colors.textDanger,
      boxShadow: 'none',
    },
    neutral: {
      background: euiTheme.colors.backgroundLightText,
      color: euiTheme.colors.textSubdued,
      boxShadow: 'none',
    },
    // Logo icons sit on plain white; shadow replaces the outline so the mark stays clear.
    logo: {
      background: euiTheme.colors.backgroundBasePlain,
      color: undefined,
      boxShadow: euiTheme.shadows.xs.down,
    },
  }[tone];
  return (
    <span
      css={css`
        display: flex;
        align-items: center;
        justify-content: center;
        box-sizing: border-box;
        inline-size: ${euiTheme.size.xl};
        block-size: ${euiTheme.size.xl};
        border-radius: 50%;
        background: ${background};
        box-shadow: ${boxShadow};
      `}
    >
      <EuiIcon type={iconType} size="m" color={color} aria-hidden={true} />
    </span>
  );
};

interface SubjectOpenAction {
  label: string;
  iconType: IconType;
  /** Receives the persistent ⋯ button so flyouts can restore focus on close. */
  onClick: (opener?: HTMLElement | null) => void;
}

/**
 * ⋯ menu on an automated trigger: open the subject, and jump to the automation that started it.
 */
const SubjectOverflowMenu: React.FC<{
  via: SubjectVia;
  openAction?: SubjectOpenAction;
}> = ({ via, openAction }) => {
  const { euiTheme } = useEuiTheme();
  const [isOpen, setIsOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const { href: automationHref, onClick: onAutomationClick } = useViaLink(via.locator);
  const automationName = via.label.trim() || AUTOMATION_LABEL;

  const close = () => setIsOpen(false);

  const items = [
    ...(openAction
      ? [
          <EuiContextMenuItem
            key="open"
            icon={<EuiIcon type={openAction.iconType} size="m" aria-hidden={true} />}
            onClick={() => {
              close();
              openAction.onClick(menuButtonRef.current);
            }}
            data-test-subj="investigationSubjectOpenAction"
          >
            {openAction.label}
          </EuiContextMenuItem>,
        ]
      : []),
    <EuiContextMenuItem
      key="view-automation"
      icon={<EuiIcon type="workflow" size="m" aria-hidden={true} />}
      layoutAlign="top"
      disabled={automationHref === undefined && onAutomationClick === undefined}
      onClick={(event) => {
        close();
        if (onAutomationClick) {
          onAutomationClick(event);
        }
      }}
      href={automationHref}
      data-test-subj="investigationSubjectViewAutomation"
    >
      <span
        css={css`
          display: flex;
          flex-direction: column;
          gap: 2px;
          min-inline-size: 0;
          max-inline-size: 100%;
          overflow: hidden;
        `}
      >
        <span>{VIEW_AUTOMATION}</span>
        <EuiText
          size="xs"
          color="subdued"
          component="span"
          css={css`
            display: block;
            min-inline-size: 0;
            max-inline-size: 240px;
            ${euiTextTruncate()}
          `}
        >
          {automationName}
        </EuiText>
      </span>
    </EuiContextMenuItem>,
  ];

  const menuButton = (
    <EuiToolTip content={MORE_OPTIONS} disableScreenReaderOutput>
      <EuiButtonIcon
        buttonRef={menuButtonRef}
        size="xs"
        color="text"
        iconType="boxesVertical"
        aria-label={MORE_OPTIONS}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        isSelected={isOpen}
        onClick={(event: React.MouseEvent<HTMLButtonElement>) => {
          event.preventDefault();
          event.stopPropagation();
          setIsOpen((open) => !open);
        }}
        onKeyDown={(event: React.KeyboardEvent<HTMLButtonElement>) => {
          event.stopPropagation();
        }}
        data-test-subj="investigationSubjectMore"
        css={css`
          flex-shrink: 0;
          &:not(:hover):not(:focus-visible):not(:disabled) .euiIcon,
          &:not(:hover):not(:focus-visible):not(:disabled) .euiIcon [fill]:not([fill='none']) {
            fill: ${euiTheme.colors.textSubdued} !important;
            color: ${euiTheme.colors.textSubdued} !important;
          }
        `}
      />
    </EuiToolTip>
  );

  return (
    <span
      onClick={(event) => {
        // stopPropagation only — preventDefault here would cancel Ctrl/Cmd-click on
        // “View automation” after the menu item's own navigation.
        event.stopPropagation();
      }}
      onKeyDown={(event) => event.stopPropagation()}
      css={css`
        display: inline-flex;
      `}
    >
      <EuiPopover
        button={menuButton}
        isOpen={isOpen}
        closePopover={close}
        panelPaddingSize="none"
        anchorPosition="downRight"
        ownFocus
        aria-label={MORE_OPTIONS}
        panelStyle={{ minWidth: 220 }}
      >
        <EuiContextMenuPanel items={items} />
      </EuiPopover>
    </span>
  );
};

interface CompactRowProps {
  iconType: IconType;
  tone: SubjectIconTone;
  title: string;
  description: React.ReactNode;
  /** Makes the row a link; an external link opens in a new tab. */
  href?: string;
  isExternal?: boolean;
  /** Opens `href` inside Kibana instead of loading the page again, or opens the flyout. */
  onLinkClick?: (event: React.MouseEvent) => void;
  opensFlyout?: boolean;
  /**
   * Expands the truncated title in place (questions). Same maximize glyph as the flyout
   * affordance; toggles wrap instead of opening another surface.
   */
  onExpandTitle?: () => void;
  isTitleExpanded?: boolean;
  /** Makes the row a button that shows or hides more rows. */
  onToggle?: () => void;
  isExpanded?: boolean;
  /** Indents a row shown under a summary row, so its icon lines up with the summary's title. */
  isNested?: boolean;
  /**
   * Replaces the trailing maximize/external hint with a ⋯ menu (automated triggers). Primary
   * open moves into the menu; the row itself stays non-interactive for navigation.
   */
  overflowMenu?: React.ReactNode;
  'data-test-subj': string;
}

/**
 * One line of what a subject is, under it one subdued line of its kind; the whole row is the
 * link (or toggle) when it has one.
 */
const CompactRow = ({
  iconType,
  tone,
  title,
  description,
  href,
  isExternal = false,
  onLinkClick,
  opensFlyout = false,
  onExpandTitle,
  isTitleExpanded = false,
  onToggle,
  isExpanded,
  isNested = false,
  overflowMenu,
  'data-test-subj': dataTestSubj,
}: CompactRowProps) => {
  const { euiTheme } = useEuiTheme();
  const titleRef = useRef<HTMLSpanElement>(null);
  const [isTitleTruncated, setIsTitleTruncated] = useState(false);
  const canExpandTitle = onExpandTitle !== undefined;
  // Icon only when the title is actually ellipsized (or expanded, so it can collapse).
  const showTitleExpand = canExpandTitle && (isTitleExpanded || isTitleTruncated);
  const hasOverflowMenu = overflowMenu !== undefined;
  // Automated triggers open through the ⋯ menu, so the row itself is not the link.
  const isInteractive =
    !hasOverflowMenu &&
    (href !== undefined || onToggle !== undefined || opensFlyout || showTitleExpand);
  const hasTrailingIcon =
    onToggle !== undefined || opensFlyout || isExternal || showTitleExpand || hasOverflowMenu;
  // Expand / flyout / external trailing hints appear on row hover.
  const isTrailingHoverOnly = onToggle === undefined && !hasOverflowMenu;
  const toggleIcon = isExpanded ? 'chevronSingleUp' : 'chevronSingleDown';
  const expandLabel = isTitleExpanded ? COLLAPSE_LABEL : EXPAND_LABEL;

  useLayoutEffect(() => {
    if (!canExpandTitle) {
      setIsTitleTruncated(false);
      return;
    }
    if (isTitleExpanded) {
      return;
    }
    const box = titleRef.current;
    if (!box) {
      return;
    }

    const updateTruncation = () => {
      const available = box.clientWidth;
      if (available <= 0) {
        return;
      }
      // Measure an unconstrained nowrap copy on document.body so ellipsis/overflow on the
      // visible node cannot clip the result (scrollWidth / in-tree probes are unreliable).
      const style = window.getComputedStyle(box);
      const probe = document.createElement('span');
      probe.setAttribute('data-title-overflow-probe', 'true');
      probe.textContent = title;
      probe.style.cssText = [
        'position: absolute',
        'left: -99999px',
        'top: 0',
        'visibility: hidden',
        'pointer-events: none',
        'white-space: nowrap',
        `font-family: ${style.fontFamily}`,
        `font-size: ${style.fontSize}`,
        `font-weight: ${style.fontWeight}`,
        `font-style: ${style.fontStyle}`,
        `letter-spacing: ${style.letterSpacing}`,
      ].join(';');
      document.body.appendChild(probe);
      const fullWidth = probe.offsetWidth;
      document.body.removeChild(probe);
      setIsTitleTruncated(fullWidth > available + 1);
    };

    updateTruncation();
    const fontsReady = document.fonts?.ready.then(updateTruncation);
    if (typeof ResizeObserver === 'undefined') {
      return () => {
        fontsReady?.catch(() => undefined);
      };
    }
    const observer = new ResizeObserver(updateTruncation);
    observer.observe(box);
    return () => {
      observer.disconnect();
      fontsReady?.catch(() => undefined);
    };
    // `showTitleExpand` remounts the row between <div> and <button>, replacing the title node —
    // re-observe that new node so resize still updates truncation after expand/collapse.
  }, [canExpandTitle, isTitleExpanded, showTitleExpand, title]);

  const rowStyles = css`
    display: grid;
    grid-template-columns: ${euiTheme.size.xl} minmax(0, 1fr) ${hasTrailingIcon ? 'auto' : ''};
    column-gap: ${euiTheme.size.m};
    align-items: ${isTitleExpanded ? 'start' : 'center'};
    box-sizing: border-box;
    inline-size: 100%;
    margin: 0;
    padding: ${euiTheme.size.m} ${euiTheme.size.base};
    ${
      isNested &&
      `padding-inline-start: calc(${euiTheme.size.base} + ${euiTheme.size.xl} + ${euiTheme.size.m});`
    }
    border: none;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: start;
    text-decoration: none;
    ${isTrailingHoverOnly && `--subject-trailing-opacity: 0;`}
    ${
      isInteractive &&
      css`
        cursor: pointer;
        &:hover,
        &:focus-visible {
          background: ${euiTheme.colors.backgroundBaseInteractiveHover};
          text-decoration: none;
          --subject-trailing-opacity: 1;
        }
        &:focus-visible {
          outline: ${euiTheme.focus.width} solid ${euiTheme.focus.color};
          outline-offset: -${euiTheme.focus.width};
        }
      `
    }
  `;
  // Nudge side icons down so they sit with the first title line, not flush to the row top.
  // Trailing maximize is smaller than the type circle, so it needs a larger offset to match.
  const expandedLeadingOffset = css`
    padding-block-start: 2px;
  `;
  const expandedTrailingOffset = css`
    padding-block-start: calc(2px + (${euiTheme.size.xl} - ${euiTheme.size.base}) / 2);
  `;
  const trailingStyles = css`
    display: inline-flex;
    opacity: var(--subject-trailing-opacity, 1);
    transition: opacity ${euiTheme.animation.fast} ease-in;
    ${isTitleExpanded && expandedTrailingOffset}
  `;
  const textStyles = css`
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
  `;
  const titleStyles = css`
    display: block;
    inline-size: 100%;
    min-inline-size: 0;
    font-weight: ${euiTheme.font.weight.medium};
    ${isTitleExpanded ? 'white-space: normal; overflow-wrap: anywhere;' : euiTextTruncate()}
  `;

  const content = (
    <>
      <span css={isTitleExpanded ? expandedLeadingOffset : undefined}>
        <SubjectIcon iconType={iconType} tone={tone} />
      </span>
      <span css={textStyles}>
        <EuiText
          size="s"
          component="div"
          css={css`
            display: block;
            min-inline-size: 0;
          `}
        >
          <span
            ref={titleRef}
            title={isTitleExpanded ? undefined : title}
            css={titleStyles}
            data-test-subj="investigationSubjectTitle"
          >
            {title}
          </span>
        </EuiText>
        <EuiText
          size="xs"
          color="subdued"
          component="span"
          css={css(euiTextTruncate())}
          data-test-subj="investigationSubjectTrigger"
        >
          {description}
        </EuiText>
      </span>
      {hasOverflowMenu && overflowMenu}
      {!hasOverflowMenu && onToggle !== undefined && (
        <EuiIcon type={toggleIcon} size="m" color="subdued" aria-hidden />
      )}
      {!hasOverflowMenu && onToggle === undefined && opensFlyout && (
        <span css={trailingStyles}>
          <EuiIconTip
            type="maximize"
            size="m"
            color="subdued"
            content={OPEN_IN_FLYOUT}
            aria-label={OPEN_IN_FLYOUT}
            iconProps={{ tabIndex: -1 }}
          />
        </span>
      )}
      {!hasOverflowMenu && onToggle === undefined && !opensFlyout && showTitleExpand && (
        <span css={trailingStyles}>
          <EuiIconTip
            type={isTitleExpanded ? 'minimize' : 'maximize'}
            size="m"
            color="subdued"
            content={expandLabel}
            aria-label={expandLabel}
            iconProps={{ tabIndex: -1, 'data-test-subj': 'investigationSubjectExpand' }}
          />
        </span>
      )}
      {!hasOverflowMenu &&
        onToggle === undefined &&
        !opensFlyout &&
        !showTitleExpand &&
        isExternal && (
          <span css={trailingStyles}>
            <EuiIconTip
              type="external"
              size="m"
              color="subdued"
              content={OPEN_NEW_TAB}
              aria-label={OPENS_IN_NEW_TAB}
              iconProps={{ tabIndex: -1, 'data-test-subj': 'investigationSubjectExternal' }}
            />
          </span>
        )}
    </>
  );

  const rowProps = { css: rowStyles, 'data-test-subj': dataTestSubj, 'data-subject-row': '' };

  if (hasOverflowMenu) {
    return <div {...rowProps}>{content}</div>;
  }
  if (href !== undefined) {
    return (
      <a
        href={href}
        onClick={onLinkClick}
        {...rowProps}
        {...(isExternal && { target: '_blank', rel: 'noopener noreferrer' })}
      >
        {content}
      </a>
    );
  }
  if (onToggle !== undefined) {
    return (
      <button type="button" onClick={onToggle} aria-expanded={isExpanded} {...rowProps}>
        {content}
      </button>
    );
  }
  if (opensFlyout) {
    return (
      <button type="button" onClick={onLinkClick} {...rowProps}>
        {content}
      </button>
    );
  }
  if (showTitleExpand) {
    return (
      <button type="button" onClick={onExpandTitle} aria-expanded={isTitleExpanded} {...rowProps}>
        {content}
      </button>
    );
  }
  return <div {...rowProps}>{content}</div>;
};

/**
 * The subdued line under a row's title. Alerts listed under an "N alerts" row usually share the
 * rule name, so they also show when each alert started. Automations mark the line "(automated)".
 */
const getSubjectDescription = (
  subject: SubjectRowData,
  isNested: boolean,
  automated: boolean
): React.ReactNode => {
  const { type, snapshot } = subject;
  const displayType = getSubjectDisplayType(subject);
  const start =
    type === 'alert' && isNested && snapshot?.start ? new Date(snapshot.start) : undefined;
  if (start === undefined || Number.isNaN(start.getTime())) {
    return automated ? subjectAutomatedTriggerLabel(displayType) : subjectTriggerLabel(displayType);
  }
  if (automated) {
    return (
      <FormattedMessage
        id="xpack.agenticInvestigations.subjects.nestedAutomatedAlertTriggerLabel"
        defaultMessage="Trigger (automated) · Alert · {start}"
        values={{
          start: (
            <FormattedTime
              value={start}
              month="short"
              day="numeric"
              hour="2-digit"
              minute="2-digit"
              second="2-digit"
              hourCycle="h23"
            />
          ),
        }}
      />
    );
  }
  return (
    <FormattedMessage
      id="xpack.agenticInvestigations.subjects.nestedAlertTriggerLabel"
      defaultMessage="Trigger · Alert · {start}"
      values={{
        start: (
          <FormattedTime
            value={start}
            month="short"
            day="numeric"
            hour="2-digit"
            minute="2-digit"
            second="2-digit"
            hourCycle="h23"
          />
        ),
      }}
    />
  );
};

/**
 * One compact row per subject: an icon for its type, what it is called, and "Trigger · <type>".
 * An automation that started it is marked on the kind line and reached from a ⋯ menu.
 */
export const SubjectRow: React.FC<{
  subject: SubjectRowData;
  isNested?: boolean;
  /** Whether the row exposes the automation in its ⋯ menu. By default only top-level rows do. */
  showVia?: boolean;
}> = ({ subject, isNested = false, showVia = !isNested }) => {
  const { href, onClick: onLinkClick, isExternal } = useSubjectLink(subject);
  const {
    onClick: onRowClick,
    open: openFlyout,
    flyout,
    canOpenFlyout,
  } = useSubjectFlyout(subject, href, { onLinkClick });
  const displayType = getSubjectDisplayType(subject);
  const { via } = subject;
  const [isTitleExpanded, setIsTitleExpanded] = useState(false);
  const automated = showVia && via !== undefined;
  // Questions have no flyout or link — expand the truncated title in place instead.
  const canExpandTitle =
    subject.type === 'manual' && !canOpenFlyout && href === undefined && !automated;

  const openAction = useMemo((): SubjectOpenAction | undefined => {
    if (!automated) {
      return undefined;
    }
    if (canOpenFlyout) {
      return {
        label: OPEN_IN_FLYOUT,
        iconType: 'maximize',
        onClick: openFlyout,
      };
    }
    if (href !== undefined) {
      return {
        label: OPEN_IN_NEW_TAB,
        iconType: 'external',
        onClick: () => {
          window.open(href, '_blank', 'noopener,noreferrer');
        },
      };
    }
    return undefined;
  }, [automated, canOpenFlyout, href, openFlyout]);

  return (
    <>
      <CompactRow
        iconType={SUBJECT_ICONS[displayType]}
        tone={SUBJECT_ICON_TONES[displayType]}
        title={getSubjectTitle(subject)}
        description={getSubjectDescription(subject, isNested, automated)}
        href={automated ? undefined : href}
        isExternal={isExternal}
        onLinkClick={onRowClick}
        opensFlyout={!automated && canOpenFlyout}
        onExpandTitle={
          canExpandTitle ? () => setIsTitleExpanded((expanded) => !expanded) : undefined
        }
        isTitleExpanded={canExpandTitle ? isTitleExpanded : undefined}
        isNested={isNested}
        overflowMenu={
          automated && via ? <SubjectOverflowMenu via={via} openAction={openAction} /> : undefined
        }
        data-test-subj={`investigationSubject-${subject.type}`}
      />
      {flyout}
    </>
  );
};

const subjectKey = ({ type, id }: SubjectRowData): string => `${type}:${id}`;

/**
 * The alerts an investigation is about, as one "N alerts" row that opens the alerts list filtered
 * to them. Without that list (alerting v2 not available) the row lists the alerts inline instead.
 */
const AlertsSubjectRows: React.FC<{ alerts: SubjectRowData[] }> = ({ alerts }) => {
  const { href } = useAlertsListLink(alerts);
  const [isExpanded, setIsExpanded] = useState(false);
  // Alerts added by different starts can come through different things (or none), so the row
  // names what they came through only when they all share it; otherwise each nested alert does.
  const sharedVia = useMemo(() => {
    const [{ via }, ...rest] = alerts;
    return rest.every((alert) => isEqual(alert.via, via)) ? via : undefined;
  }, [alerts]);
  const automated = sharedVia !== undefined;

  const openAction = useMemo((): SubjectOpenAction | undefined => {
    if (!automated) {
      return undefined;
    }
    if (href !== undefined) {
      return {
        label: OPEN_IN_NEW_TAB,
        iconType: 'external',
        onClick: () => {
          window.open(href, '_blank', 'noopener,noreferrer');
        },
      };
    }
    return {
      label: isExpanded ? COLLAPSE_LABEL : EXPAND_LABEL,
      iconType: isExpanded ? 'minimize' : 'maximize',
      onClick: () => setIsExpanded((expanded) => !expanded),
    };
  }, [automated, href, isExpanded]);

  return (
    <>
      <CompactRow
        iconType={SUBJECT_ICONS.alert}
        tone={SUBJECT_ICON_TONES.alert}
        title={alertsCountLabel(alerts.length)}
        description={
          automated ? subjectAutomatedTriggerLabel('alert') : subjectTriggerLabel('alert')
        }
        href={automated ? undefined : href}
        isExternal={!automated && href !== undefined}
        onToggle={
          !automated && href === undefined
            ? () => setIsExpanded((expanded) => !expanded)
            : undefined
        }
        isExpanded={!automated && href === undefined ? isExpanded : undefined}
        overflowMenu={
          automated && sharedVia ? (
            <SubjectOverflowMenu via={sharedVia} openAction={openAction} />
          ) : undefined
        }
        data-test-subj="investigationSubject-alerts"
      />
      {href === undefined &&
        isExpanded &&
        alerts.map((alert) => (
          <SubjectRow
            key={subjectKey(alert)}
            subject={alert}
            isNested
            showVia={sharedVia === undefined}
          />
        ))}
    </>
  );
};

/**
 * An investigation's subjects in one bordered list. Several alerts collapse into one "N alerts"
 * row, which opens the alerts list filtered to them. A subject that came through an automation
 * marks "Trigger (automated)" and exposes View automation from a ⋯ menu.
 */
export const SubjectList: React.FC<{ subjects: SubjectRowData[] }> = ({
  subjects: allSubjects,
}) => {
  const { euiTheme } = useEuiTheme();
  const subjects = useMemo(
    () =>
      allSubjects.filter(
        ({ type, trigger_type: triggerType }) => type !== 'slack_thread' || triggerType
      ),
    [allSubjects]
  );
  const alerts = useMemo(() => subjects.filter(({ type }) => type === 'alert'), [subjects]);

  const rows = useMemo(() => {
    const firstAlert = alerts.length > 1 ? alerts[0] : undefined;
    return subjects.flatMap((subject) => {
      if (firstAlert === undefined || subject.type !== 'alert') {
        return [<SubjectRow key={subjectKey(subject)} subject={subject} />];
      }
      if (subject !== firstAlert) {
        return [];
      }
      return [<AlertsSubjectRows key="alerts" alerts={alerts} />];
    });
  }, [subjects, alerts]);

  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="none"
      css={css`
        overflow: hidden;
        /* Hairline between stacked cells (and nested alerts under an expanded “N alerts” row). */
        & [data-subject-row] + [data-subject-row] {
          border-block-start: ${euiTheme.border.width.thin} solid
            ${euiTheme.colors.borderBaseSubdued};
        }
      `}
      data-test-subj="investigationSubjectList"
    >
      {rows}
    </EuiPanel>
  );
};

/** An investigation subject, the same compact row inline in the chat and in the details flyout. */
export const SubjectView: React.FC<InvestigationAttachmentContentProps<InvestigationSubject>> = ({
  document: { subjectType, subjectId, summary, via, snapshot, slack },
}) => <SubjectRow subject={{ type: subjectType, id: subjectId, summary, via, snapshot, slack }} />;
