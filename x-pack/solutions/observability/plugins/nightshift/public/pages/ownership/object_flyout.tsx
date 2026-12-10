/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButtonIcon,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiNotificationBadge,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  type EuiFlyoutMenuAction,
} from '@elastic/eui';
import { FlyoutTemplate, type FlyoutFooterMenuPanel } from '@kbn/flyout-template';
import { i18n } from '@kbn/i18n';
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useHistory } from 'react-router-dom';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { SERVICES_PATH, TEAMS_PATH } from '../../common/ownership_urls';
import { useKibana } from '../../hooks/use_kibana';
import type { ApiTarget } from './api_flyout';
import { EvidenceTab, type EvidenceItem } from '../../components/ui/evidence_tab';
import { FlyoutSection, oneLine, shrinkable } from './flyout_section';
import { FlyoutMenuActionsContext } from './flyout_stack';
import { KIND_ICONS, useKindColors } from '../knowledge/wiki/kind_style';
import { HeaderSources, HeaderUpdated } from './header_badges';
import { ObjectFlyoutContext, type ObjectRef } from './object_navigation';
import { OpenEvidenceContext } from './signal_badges';
import type { EditTab } from './record_edit_tabs';
import { AgentActionPopover } from '../../components/ui/agent_action_menu';
import type { AgentHandlers } from '../../components/ui/agent_action_menu';

export { HeaderBadge, HeaderSources, HeaderUpdated } from './header_badges';
import type { KnowledgeFilter } from './knowledge_card';
export {
  ObjectFlyoutContext,
  RelatedLink,
  formatRef,
  objectPath,
  parseRef,
  useOpenObject,
  type ObjectKind,
  type ObjectRef,
} from './object_navigation';

/**
 * The one layout every object opens in (a team, a service, and team and service entries in the
 * wiki), on the shared flyout template: a header (the name, its type, the state and confidence,
 * and the decision on it), tabs (Overview, Services, Evidence, Suggestions), and a footer with
 * "Help me update" and an Actions menu. Opening another object from inside opens it as a child
 * flyout (see flyout_stack.tsx), so EUI's own Back returns to this one.
 */

export const EVIDENCE_HASH = '#evidence';
export const SERVICES_HASH = '#services';
export const SUGGESTIONS_HASH = '#suggestions';

export type ObjectTab = 'overview' | 'services' | 'suggestions' | 'evidence';

const TAB_HASH: Record<ObjectTab, string> = {
  overview: '',
  services: SERVICES_HASH,
  suggestions: SUGGESTIONS_HASH,
  evidence: EVIDENCE_HASH,
};

/**
 * Which tab the flyout shows. The tab is in the URL's hash (#services, #evidence), and a page
 * opened with it starts there; `startOn` picks one when the hash names none (a Review link).
 * Another object mounts its own flyout, so it starts on Overview.
 */
export const useObjectTabs = (startOn?: ObjectTab) => {
  const { hash } = useLocation();
  const history = useHistory();
  const [tab, setTabState] = useState<ObjectTab>(
    hash === EVIDENCE_HASH
      ? 'evidence'
      : hash === SERVICES_HASH
        ? 'services'
        : hash === SUGGESTIONS_HASH
          ? 'suggestions'
          : (startOn ?? 'overview')
  );
  const setTab = (next: ObjectTab) => {
    setTabState(next);
    history.replace({ ...history.location, hash: TAB_HASH[next] });
  };
  return { tab, setTab };
};

export interface ObjectHeaderProps {
  /** "Team", "Service". */
  typeLabel: string;
  /** Which kind it is, for the icon (and its colour) beside the type label. */
  typeKind?: 'team' | 'service';
  name: string;
  /** The record's state. */
  badge?: React.ReactNode;
  /** How far to trust the record (teams and services). */
  confidence?: React.ReactNode;
  /** The decision on a suggested or known record: a tick, and a cross, beside the state. */
  confirm?: React.ReactNode;
  /** When the record last changed (ISO), for "Updated". */
  updatedAt?: string;
  /** Ids of the sources that reported it, shown as logos. */
  sources?: string[];
  /** The team or service the sources are about: each source badge then opens the wiki on it. */
  about?: { filter: KnowledgeFilter; name: string };
  /** The wiki link with its entry count: a {@link HeaderWikiLink}. */
  wiki?: React.ReactNode;
  /** Opens the record's API or its YAML ("Manage with the API", "View as code"). */
  onEdit?: (tab: Exclude<EditTab, 'form'>) => void;
  /** Renames the record: a pencil beside the name edits it in place. */
  onRename?: (name: string) => Promise<unknown>;
  onDismiss?: () => void;
  /** Which record this is: with it the Actions menu offers its API and its YAML. */
  api?: ApiTarget;
}

/** One item of a flyout's Actions menu. */
export interface ObjectAction {
  key: string;
  name: string;
  icon: string;
  onClick: () => void;
  isDisabled?: boolean;
}

/** A piece of the header under the name: a title and what it is about the object. */
export interface ObjectMeta {
  key: string;
  /** A {@link HeaderBadge}, {@link HeaderSources}, {@link HeaderUpdated}, or a decision. */
  content: React.ReactNode;
  testSubject?: string;
}

export interface ObjectTabSpec {
  id: string;
  label: string;
  /** A count in a badge after the label. */
  count?: number;
}

/**
 * An icon button in EUI's flyout menu bar, beside the close button ("Show relationships", Edit),
 * with its label as the tooltip and the accessible name.
 */
export interface ObjectHeaderAction {
  key: string;
  label: string;
  iconType: string;
  onClick: () => void;
  isDisabled?: boolean;
  testSubject: string;
}

/** A footer button other than the Actions menu. */
export interface ObjectFooterAction {
  label: string;
  onClick: () => void;
  iconType?: 'sparkles';
  isDisabled?: boolean;
  isLoading?: boolean;
  testSubject: string;
}

/**
 * A sparkles action that opens the agent: Talk to Nightshift, or Copy instructions to a local
 * harness. It is its own footer button; when the footer's one secondary slot is taken (Cancel,
 * Dismiss) it moves into the Actions menu instead.
 */
export interface ObjectAgentAction {
  label: string;
  testSubject: string;
  /** Absent when Agent Builder is not available: Talk shows disabled. */
  onTalk?: () => void;
  onCopy: () => void;
}

export interface ObjectFlyoutLayoutProps {
  onClose: () => void;
  /** The flyout's own test subject; the header, tabs, body and footer are named after it. */
  testSubject: string;
  /** "Team", "Service", a wiki entry's kind. */
  typeLabel: string;
  /** Where the type label links to (a team's or service's list page), with a new-window icon. */
  typePath?: string;
  /** A small icon before the type label (the wiki entry's kind). */
  typeIcon?: React.ReactNode;
  name: string;
  /** State, confidence, who confirmed it: after the type, in the header. */
  meta?: ObjectMeta[];
  /** Tabs in the header; leave out for a body with none (loading, an edit form). */
  tabs?: ObjectTabSpec[];
  selectedTab?: string;
  onTabChange?: (id: string) => void;
  /** The body, or the selected tab's content. */
  children?: React.ReactNode;
  /** The footer's secondary button, such as Cancel while writing a report. */
  secondaryAction?: ObjectFooterAction;
  /** "Help me update" or "Onboard this team": the Actions menu's sparkles item. */
  agentAction?: ObjectAgentAction;
  /** The footer's primary button, when the Actions menu is not what the footer offers. */
  primaryAction?: ObjectFooterAction;
  /** Icon buttons in the menu bar, before "Copy link" and the close button. */
  menuActions?: ObjectHeaderAction[];
  /** Renames the object in place, from a pencil beside its name. */
  onRename?: (name: string) => Promise<unknown>;
  /** The Actions menu: Edit, Manage with the API, Dismiss and so on. */
  actions?: ObjectAction[];
}

const TALK_LABEL = i18n.translate('xpack.nightshift.agentAction.talk', {
  defaultMessage: 'Talk to Nightshift',
});
const COPY_LABEL = i18n.translate('xpack.nightshift.agentAction.copy', {
  defaultMessage: 'Copy instructions to local harness',
});
const AGENT_UNAVAILABLE = i18n.translate('xpack.nightshift.agentAction.unavailable', {
  defaultMessage: 'Agent Builder is not available here',
});

const ACTIONS_LABEL = i18n.translate('xpack.nightshift.objectFlyout.actions', {
  defaultMessage: 'Actions',
});

/**
 * The header's type line ("Team", with its icon) sits inside the title slot, the only place above
 * the name the template offers. It is hidden from assistive tech, so the flyout's name is the
 * object's name alone, and hidden in the compact header (the region after the title is
 * aria-hidden then), so the one-line title is the name alone.
 */
const typeLineCss = {
  display: 'block',
  fontWeight: 'normal',
  'div:has(+ [data-test-subj="flyoutHeaderCollapsibleRegion"][aria-hidden="true"]) &': {
    display: 'none',
  },
} as const;

/** The items every object shares after its state and confidence: its sources, then Updated. */
export const recencyMeta = ({
  updatedAt,
  sources,
  about,
  onSelectSource,
}: {
  updatedAt?: string;
  sources?: string[];
  about?: { filter: KnowledgeFilter; name: string };
  onSelectSource?: (sourceId: string) => void;
}): ObjectMeta[] => [
  ...(sources && sources.length > 0
    ? [
        {
          key: 'sources',
          content: <HeaderSources sources={sources} about={about} onSelect={onSelectSource} />,
        },
      ]
    : []),
  ...(updatedAt ? [{ key: 'updated', content: <HeaderUpdated value={updatedAt} /> }] : []),
];

const RENAME_SAVE = i18n.translate('xpack.nightshift.objectFlyout.renameSave', {
  defaultMessage: 'Save',
});
const RENAME_CANCEL = i18n.translate('xpack.nightshift.objectFlyout.renameCancel', {
  defaultMessage: 'Cancel',
});

/**
 * The name in the header, and, when it can be renamed, a pencil after it that turns it into an
 * input in place: Enter or the tick saves, Escape or the cross cancels.
 */
const NameEdit = ({
  name,
  onRename,
  testSubject,
}: {
  name: string;
  onRename?: (name: string) => Promise<unknown>;
  testSubject: string;
}) => {
  const [draft, setDraft] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);
  const renameLabel = i18n.translate('xpack.nightshift.objectFlyout.rename', {
    defaultMessage: 'Edit name',
  });
  const save = async () => {
    const next = draft?.trim();
    if (!onRename || !next || isSaving) {
      return;
    }
    if (next === name) {
      setDraft(undefined);
      return;
    }
    setIsSaving(true);
    try {
      await onRename(next);
      setDraft(undefined);
    } catch {
      // The write's toast says what failed; the input stays to try again.
    } finally {
      setIsSaving(false);
    }
  };
  if (onRename && draft !== undefined) {
    return (
      <EuiFlexGroup
        gutterSize="xs"
        alignItems="center"
        responsive={false}
        wrap={false}
        data-test-subj={`${testSubject}NameEditor`}
      >
        <EuiFlexItem css={shrinkable}>
          <EuiFieldText
            compressed
            fullWidth
            autoFocus
            value={draft}
            isInvalid={draft.trim().length === 0}
            aria-label={renameLabel}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                void save();
              } else if (event.key === 'Escape') {
                event.stopPropagation();
                setDraft(undefined);
              }
            }}
            data-test-subj={`${testSubject}NameInput`}
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonIcon
            iconType="check"
            color="success"
            display="base"
            size="s"
            isLoading={isSaving}
            aria-label={RENAME_SAVE}
            onClick={() => void save()}
            data-test-subj={`${testSubject}NameSave`}
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonIcon
            iconType="cross"
            color="text"
            display="base"
            size="s"
            aria-label={RENAME_CANCEL}
            onClick={() => setDraft(undefined)}
            data-test-subj={`${testSubject}NameCancel`}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
    );
  }
  return (
    <span css={{ overflowWrap: 'anywhere', display: 'block' }}>
      <span data-test-subj={`${testSubject}Name`}>{name}</span>
      {onRename ? (
        <EuiToolTip content={renameLabel} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="pencil"
            size="xs"
            display="empty"
            color="text"
            aria-label={renameLabel}
            onClick={() => setDraft(name)}
            css={{ marginInlineStart: 4, verticalAlign: 'middle' }}
            data-test-subj={`${testSubject}Rename`}
          />
        </EuiToolTip>
      ) : null}
    </span>
  );
};

/**
 * Hands the layout's menu actions to the frame's menu bar, or, for a flyout outside a stack,
 * returns them for its own menu. What a button does is read when it is clicked, so new closures
 * on every render do not re-render the menu.
 */
const useMenuActions = (actions: ObjectHeaderAction[]): EuiFlyoutMenuAction[] => {
  const setMenuActions = useContext(FlyoutMenuActionsContext);
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const signature = actions
    .map(({ key, label, iconType, isDisabled }) => `${key}:${label}:${iconType}:${isDisabled}`)
    .join('|');
  const menuActions = useMemo<EuiFlyoutMenuAction[]>(
    () =>
      actionsRef.current.map(({ key, label, iconType, isDisabled, testSubject }) => ({
        iconType,
        'aria-label': label,
        toolTipContent: label,
        isDisabled,
        'data-test-subj': testSubject,
        onClick: () => actionsRef.current.find((action) => action.key === key)?.onClick(),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [signature]
  );
  useEffect(() => {
    setMenuActions?.(menuActions);
  }, [setMenuActions, menuActions]);
  useEffect(() => () => setMenuActions?.([]), [setMenuActions]);
  return setMenuActions ? [] : menuActions;
};

/**
 * The shared flyout template, filled in for an object. Template parts have to be direct children
 * of the template, so this is the one place that writes them, for teams, services and wiki
 * entries alike. The flyout around it comes from the stack (a frame), which keeps its title and
 * size fixed while this loads and changes.
 *
 * The header: the type (icon and label, small and muted), the name (wrapping, never cut), and one
 * row of meta items (State, Confidence, Updated, Sources). Its actions are icon buttons in EUI's
 * menu bar beside the close button, never in the header body.
 */
export const ObjectFlyoutLayout = ({
  onClose,
  testSubject,
  typeLabel,
  typePath,
  typeIcon,
  name,
  meta = [],
  tabs,
  selectedTab,
  onTabChange,
  children,
  secondaryAction,
  agentAction,
  primaryAction,
  actions = [],
  menuActions = [],
  onRename,
}: ObjectFlyoutLayoutProps) => {
  const { euiTheme } = useEuiTheme();
  const { application } = useKibana().services;
  const typeHref = typePath
    ? application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: typePath })
    : undefined;
  const ownMenuActions = useMenuActions(menuActions);
  // Fixed at mount: EUI re-registers a flyout whose menu title changes.
  const [standaloneTitle] = useState(name);
  const tabList = useMemo(
    () =>
      tabs?.map(({ id, label, count }) => ({
        id,
        label,
        'data-test-subj': `${testSubject}Tab-${id}`,
        append:
          count !== undefined ? (
            <EuiNotificationBadge
              size="s"
              color="subdued"
              data-test-subj={`${testSubject}TabCount-${id}`}
            >
              {count}
            </EuiNotificationBadge>
          ) : undefined,
      })),
    [tabs, testSubject]
  );
  // The menu keeps its panels (and the focus in them) while the flyout re-renders: what the items
  // do is read when one is picked.
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const signature = actions
    .map(({ key, name: label, icon, isDisabled }) => `${key}:${label}:${icon}:${isDisabled}`)
    .join('|');
  const agentRef = useRef(agentAction);
  agentRef.current = agentAction;
  const agentSignature = agentAction
    ? `${agentAction.label}:${agentAction.testSubject}:${Boolean(agentAction.onTalk)}:${!secondaryAction}`
    : '';
  const standaloneAgent = Boolean(agentAction) && !secondaryAction;
  const [agentAnchor, setAgentAnchor] = useState<HTMLElement | undefined>();
  const panels = useMemo<FlyoutFooterMenuPanel[]>(
    () =>
      actionsRef.current.length === 0 && !(agentRef.current && !standaloneAgent)
        ? []
        : [
            {
              id: 0,
              items: [
                ...(agentRef.current && !standaloneAgent
                  ? [
                      {
                        name: agentRef.current.label,
                        icon: 'sparkles',
                        panel: 1,
                        'data-test-subj': agentRef.current.testSubject,
                      },
                    ]
                  : []),
                ...actionsRef.current.map(({ key, name: label, icon, isDisabled }) => ({
                  name: label,
                  icon,
                  disabled: isDisabled,
                  'data-test-subj': `${testSubject}Action-${key}`,
                  onClick: () => actionsRef.current.find((action) => action.key === key)?.onClick(),
                })),
              ],
            },
            ...(agentRef.current && !standaloneAgent
              ? [
                  {
                    id: 1,
                    title: agentRef.current.label,
                    items: [
                      {
                        name: TALK_LABEL,
                        icon: 'productAgent',
                        disabled: !agentRef.current.onTalk,
                        toolTipContent: agentRef.current.onTalk ? undefined : AGENT_UNAVAILABLE,
                        'data-test-subj': 'nightshiftAgentAction-talk',
                        onClick: () => agentRef.current?.onTalk?.(),
                      },
                      {
                        name: COPY_LABEL,
                        icon: 'copy',
                        'data-test-subj': 'nightshiftAgentAction-copy',
                        onClick: () => agentRef.current?.onCopy(),
                      },
                    ],
                  },
                ]
              : []),
          ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [signature, agentSignature, testSubject]
  );
  const content = tabList && selectedTab ? selectedTab : undefined;

  return (
    <>
      <FlyoutTemplate
        onClose={onClose}
        data-test-subj={testSubject}
        tabs={tabList}
        tabBarProps={{ 'data-test-subj': `${testSubject}Tabs` }}
        selectedTabId={selectedTab}
        onTabChange={onTabChange}
        {...(ownMenuActions.length > 0
          ? { flyoutMenuProps: { title: standaloneTitle, trailingActions: ownMenuActions } }
          : {})}
      >
        <FlyoutTemplate.Header
          data-test-subj={`${testSubject}Header`}
          title={
            <>
              <EuiText
                size="xs"
                color="subdued"
                component="span"
                aria-hidden={typeHref ? undefined : true}
                css={[typeLineCss, { marginBlockEnd: euiTheme.size.s }]}
                data-test-subj={`${testSubject}TypeLine`}
              >
                <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
                  {typeIcon ? (
                    <EuiFlexItem grow={false} css={{ lineHeight: 0 }}>
                      {typeIcon}
                    </EuiFlexItem>
                  ) : null}
                  <EuiFlexItem data-test-subj={`${testSubject}TypeLabel`} css={oneLine}>
                    {typeHref ? (
                      <EuiLink
                        href={typeHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        color="subdued"
                        data-test-subj={`${testSubject}TypeLink`}
                      >
                        {typeLabel} <EuiIcon type="external" size="s" aria-hidden />
                      </EuiLink>
                    ) : (
                      typeLabel
                    )}
                  </EuiFlexItem>
                </EuiFlexGroup>
              </EuiText>
              {/* The whole name, wrapping onto more lines rather than cut short. */}
              <NameEdit name={name} onRename={onRename} testSubject={testSubject} />
            </>
          }
          titleText={name}
          description={
            meta.length > 0 ? (
              <EuiFlexGroup
                gutterSize="s"
                alignItems="center"
                responsive={false}
                wrap
                // Room below the name and above the tabs; rows close together when it wraps.
                css={{
                  rowGap: euiTheme.size.xs,
                  paddingBlockStart: euiTheme.size.s,
                  paddingBlockEnd: euiTheme.size.xs,
                }}
                data-test-subj={`${testSubject}MetaRow`}
              >
                {meta.map(({ key, content: value, testSubject: metaTestSubject }) => (
                  <EuiFlexItem
                    key={key}
                    grow={false}
                    data-test-subj={metaTestSubject ?? `${testSubject}Meta-${key}`}
                  >
                    {value}
                  </EuiFlexItem>
                ))}
              </EuiFlexGroup>
            ) : undefined
          }
        />
        <FlyoutTemplate.Body data-test-subj={`${testSubject}Body`}>
          {content ? (
            <FlyoutTemplate.Body.TabPanel tabId={content}>{children}</FlyoutTemplate.Body.TabPanel>
          ) : (
            children
          )}
        </FlyoutTemplate.Body>
        <FlyoutTemplate.Footer data-test-subj={`${testSubject}Footer`}>
          {standaloneAgent && agentAction ? (
            <FlyoutTemplate.Footer.SecondaryAction
              variant="ai"
              iconType="sparkles"
              label={agentAction.label}
              onClick={(event) => setAgentAnchor(event.currentTarget)}
              data-test-subj={agentAction.testSubject}
            />
          ) : null}
          {secondaryAction ? (
            <FlyoutTemplate.Footer.SecondaryAction
              label={secondaryAction.label}
              onClick={secondaryAction.onClick}
              isDisabled={secondaryAction.isDisabled}
              data-test-subj={secondaryAction.testSubject}
            />
          ) : null}
          {primaryAction ? (
            <FlyoutTemplate.Footer.PrimaryAction
              label={primaryAction.label}
              onClick={primaryAction.onClick}
              isDisabled={primaryAction.isDisabled}
              isLoading={primaryAction.isLoading}
              iconType={primaryAction.iconType}
              data-test-subj={primaryAction.testSubject}
            />
          ) : null}
          {panels.length > 0 ? (
            <FlyoutTemplate.Footer.PrimaryActionMenu
              label={ACTIONS_LABEL}
              panels={panels}
              data-test-subj={`${testSubject}Actions`}
            />
          ) : null}
        </FlyoutTemplate.Footer>
      </FlyoutTemplate>
      {agentAnchor && agentAction ? (
        <AgentActionPopover
          anchor={agentAnchor}
          onClose={() => setAgentAnchor(undefined)}
          onTalk={agentAction.onTalk}
          onCopy={agentAction.onCopy}
        />
      ) : null}
    </>
  );
};

/**
 * The decision beside the state in a header: a small tick that confirms at once (and goes when it
 * is confirmed), and, for a suggested record, a cross that dismisses it.
 */
export const HeaderDecision = ({
  noun,
  onConfirm,
  onDismiss,
  confirmTestSubject,
  dismissTestSubject,
}: {
  noun: 'team' | 'service';
  onConfirm: () => void;
  /** Only for a suggested record. */
  onDismiss?: () => void;
  confirmTestSubject: string;
  dismissTestSubject: string;
}) => {
  const confirmLabel =
    noun === 'team'
      ? i18n.translate('xpack.nightshift.objectFlyout.confirmTeam', {
          defaultMessage: 'Confirm this team',
        })
      : i18n.translate('xpack.nightshift.objectFlyout.confirmService', {
          defaultMessage: 'Confirm this service',
        });
  const dismissLabel = i18n.translate('xpack.nightshift.objectFlyout.dismissInline', {
    defaultMessage: 'Dismiss',
  });
  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
      <EuiFlexItem grow={false}>
        <EuiToolTip content={confirmLabel} disableScreenReaderOutput>
          <EuiButtonIcon
            size="xs"
            display="empty"
            color="success"
            iconType="check"
            aria-label={confirmLabel}
            onClick={onConfirm}
            data-test-subj={confirmTestSubject}
          />
        </EuiToolTip>
      </EuiFlexItem>
      {onDismiss ? (
        <EuiFlexItem grow={false}>
          <EuiToolTip content={dismissLabel} disableScreenReaderOutput>
            <EuiButtonIcon
              size="xs"
              display="empty"
              color="text"
              iconType="cross"
              aria-label={dismissLabel}
              onClick={onDismiss}
              data-test-subj={dismissTestSubject}
            />
          </EuiToolTip>
        </EuiFlexItem>
      ) : null}
    </EuiFlexGroup>
  );
};

/** Opens a field's suggestion inside the flyout; a no-op where nothing hosts the flyouts. */
export const useOpenSuggestion = (target: ObjectRef) => {
  const navigation = useContext(ObjectFlyoutContext);
  return useCallback(
    (suggestion: { key: string }) => navigation?.openSuggestion?.(target, suggestion.key),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [navigation, target.kind, target.id]
  );
};

const DETAILS = i18n.translate('xpack.nightshift.objectFlyout.details', {
  defaultMessage: 'Details',
});

/**
 * "Details": every field of the object as a row (see FieldRow), whether or not it has a value.
 */
export const DetailsSection = ({
  children,
  extraAction,
}: {
  children: React.ReactNode;
  /** A small action beside the heading, such as "Help me populate details". */
  extraAction?: React.ReactNode;
}) => (
  <FlyoutSection title={DETAILS} extraAction={extraAction} testSubject="nightshiftObjectDetails">
    {children}
  </FlyoutSection>
);

/** The order of an object's sections on its Overview tab. */
export const OBJECT_SECTIONS = ['details', 'about', 'related', 'investigations'] as const;
export type ObjectSection = (typeof OBJECT_SECTIONS)[number];

const Section = ({ name, children }: { name: ObjectSection; children: React.ReactNode }) => (
  <div data-test-subj="nightshiftObjectSection" data-section={name} css={shrinkable}>
    {children}
    <EuiSpacer size="m" />
  </div>
);

export interface ObjectFlyoutProps {
  onClose: () => void;
  testSubject: string;
  header: ObjectHeaderProps;
  /** Shown instead of the sections: loading, not found, or an edit form. */
  replaceBody?: React.ReactNode;
  /** A {@link DetailsSection}. */
  details?: React.ReactNode;
  /** An {@link AboutSection}: what the wiki stores on the object, just under Details. */
  about?: React.ReactNode;
  /** Each section below is a {@link FlyoutSection}, so they all look alike. */
  related?: React.ReactNode;
  investigations?: React.ReactNode;
  /** A team's services: its own tab, "Services (N)", between Overview and Evidence. */
  servicesTab?: { count: number; content: React.ReactNode };
  /** Wiki entries about the object: its own tab after Evidence. */
  /** Everything suggested about the object: its own tab, between Services and Evidence. */
  suggestionsTab?: { count: number; content: React.ReactNode };
  evidence: EvidenceItem[];
  evidenceViewAll?: React.ComponentProps<typeof EvidenceTab>['viewAll'];
  evidenceEmptyReason?: string;
  tabs: ReturnType<typeof useObjectTabs>;
  /** "Help me update": a sparkles item in the Actions menu, with Talk and Copy. */
  onHelpUpdate?: AgentHandlers;
  /** "Onboard this team": in place of "Help me update". */
  onOnboard?: AgentHandlers;
}

/**
 * A team or a service in the shared flyout template. It has the tabs Overview, Services (a team's),
 * Evidence and Suggestions (last). Whether it is the main flyout or a child of another is the stack's
 * business, not this component's.
 */
export const ObjectFlyout = ({
  onClose,
  testSubject,
  header,
  replaceBody,
  details,
  about,
  related,
  investigations,
  servicesTab,
  suggestionsTab,
  evidence,
  evidenceViewAll,
  evidenceEmptyReason,
  tabs,
  onHelpUpdate,
  onOnboard,
}: ObjectFlyoutProps) => {
  const kindColors = useKindColors();
  const overview = (
    <>
      {details ? <Section name="details">{details}</Section> : null}
      {about ? <Section name="about">{about}</Section> : null}
      {related ? <Section name="related">{related}</Section> : null}
      {investigations ? <Section name="investigations">{investigations}</Section> : null}
    </>
  );
  const [evidenceSource, setEvidenceSource] = useState('');
  const openEvidence = (sourceId: string) => {
    setEvidenceSource(sourceId);
    tabs.setTab('evidence');
  };
  const tab =
    (tabs.tab === 'services' && !servicesTab) || (tabs.tab === 'suggestions' && !suggestionsTab)
      ? 'overview'
      : tabs.tab;
  const tabSpecs: ObjectTabSpec[] = [
    {
      id: 'overview',
      label: i18n.translate('xpack.nightshift.objectFlyout.overviewTab', {
        defaultMessage: 'Overview',
      }),
    },
    ...(servicesTab
      ? [
          {
            id: 'services',
            label: i18n.translate('xpack.nightshift.objectFlyout.servicesTab', {
              defaultMessage: 'Services',
            }),
            count: servicesTab.count,
          },
        ]
      : []),
    {
      id: 'evidence',
      label: i18n.translate('xpack.nightshift.objectFlyout.evidenceTab', {
        defaultMessage: 'Evidence',
      }),
      count: evidence.length,
    },
    ...(suggestionsTab
      ? [
          {
            id: 'suggestions',
            label: i18n.translate('xpack.nightshift.objectFlyout.suggestionsTab', {
              defaultMessage: 'Suggestions',
            }),
            count: suggestionsTab.count,
          },
        ]
      : []),
  ];
  // One row of badges under the name: the state (and the decision on it), confidence, sources,
  // then when it last changed.
  const meta: ObjectMeta[] = [
    ...(header.badge || header.confirm
      ? [
          {
            key: 'state',
            testSubject: `${testSubject}State`,
            content: (
              <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
                {header.badge ? <EuiFlexItem grow={false}>{header.badge}</EuiFlexItem> : null}
                {header.confirm ? <EuiFlexItem grow={false}>{header.confirm}</EuiFlexItem> : null}
              </EuiFlexGroup>
            ),
          },
        ]
      : []),
    ...(header.confidence ? [{ key: 'confidence', content: header.confidence }] : []),
    ...recencyMeta({
      updatedAt: header.updatedAt,
      sources: header.sources,
      about: header.about,
      onSelectSource: replaceBody ? undefined : openEvidence,
    }),
    ...(header.wiki
      ? [{ key: 'wiki', testSubject: `${testSubject}Wiki`, content: header.wiki }]
      : []),
  ];
  const { onEdit, onDismiss, api } = header;
  const actions: ObjectAction[] = replaceBody
    ? []
    : [
        ...(onEdit && api
          ? [
              {
                key: 'api',
                name: i18n.translate('xpack.nightshift.objectFlyout.manageWithApi', {
                  defaultMessage: 'Manage with the API',
                }),
                icon: 'code',
                onClick: () => onEdit('api'),
              },
              {
                key: 'code',
                name: i18n.translate('xpack.nightshift.objectFlyout.asCode', {
                  defaultMessage: 'View as code',
                }),
                icon: 'document',
                onClick: () => onEdit('code'),
              },
            ]
          : []),
        ...(onDismiss
          ? [
              {
                key: 'dismiss',
                name: i18n.translate('xpack.nightshift.objectFlyout.dismiss', {
                  defaultMessage: 'Dismiss',
                }),
                icon: 'cross',
                onClick: onDismiss,
              },
            ]
          : []),
      ];

  return (
    <ObjectFlyoutLayout
      onClose={onClose}
      testSubject={testSubject}
      typeLabel={header.typeLabel}
      typePath={
        header.typeKind === 'team'
          ? TEAMS_PATH
          : header.typeKind === 'service'
            ? SERVICES_PATH
            : undefined
      }
      typeIcon={
        header.typeKind ? (
          <EuiIcon
            type={KIND_ICONS[header.typeKind]}
            color={kindColors[header.typeKind]}
            aria-hidden
          />
        ) : undefined
      }
      name={header.name}
      meta={meta}
      tabs={replaceBody ? undefined : tabSpecs}
      selectedTab={tab}
      onTabChange={(id) => tabs.setTab(id as ObjectTab)}
      agentAction={
        onOnboard && !replaceBody
          ? {
              label: i18n.translate('xpack.nightshift.objectFlyout.onboardTeam', {
                defaultMessage: 'Onboard this team',
              }),
              ...onOnboard,
              testSubject: 'nightshiftObjectOnboard',
            }
          : onHelpUpdate && !replaceBody
            ? {
                label: i18n.translate('xpack.nightshift.objectFlyout.helpUpdate', {
                  defaultMessage: 'Help me update',
                }),
                ...onHelpUpdate,
                testSubject: 'nightshiftObjectHelpUpdate',
              }
            : undefined
      }
      actions={actions}
      onRename={replaceBody ? undefined : header.onRename}
    >
      <OpenEvidenceContext.Provider value={replaceBody ? undefined : openEvidence}>
        {replaceBody ??
          (tab === 'evidence' ? (
            <EvidenceTab
              items={evidence}
              source={evidenceSource}
              onSourceChange={setEvidenceSource}
              viewAll={evidenceViewAll}
              emptyReason={evidenceEmptyReason}
            />
          ) : tab === 'services' && servicesTab ? (
            servicesTab.content
          ) : tab === 'suggestions' && suggestionsTab ? (
            suggestionsTab.content
          ) : (
            overview
          ))}
      </OpenEvidenceContext.Provider>
    </ObjectFlyoutLayout>
  );
};
