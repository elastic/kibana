/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiLink,
  EuiPopover,
  EuiSpacer,
  EuiTab,
  EuiTabs,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { i18n } from '@kbn/i18n';
import React, { createContext, useCallback, useContext, useState } from 'react';
import { useLocation, useHistory } from 'react-router-dom';
import { servicePath, teamPath } from '../../common/ownership_urls';
import { useKibana } from '../../hooks/use_kibana';
import { ApiFlyout, type ApiTarget } from './api_flyout';
import { EvidenceTab, type EvidenceItem } from '../../components/ui/evidence_tab';
import { useWindowWidth } from '../knowledge/wiki/use_element_width';
import { useAskNightshiftMessage } from '../knowledge/wiki/use_ask_nightshift';
import { missingLine } from './ask_missing';
import { FlyoutSection, oneLine, shrinkable } from './flyout_section';

/**
 * The one layout every object opens in (a team, a service, and team and service entries in the
 * wiki): a header, key facts, To confirm, Related, Knowledge and Evidence, in that order. Opening a
 * related object from inside opens it beside, as a child flyout, through EUI's flyout sessions.
 */

export type ObjectKind = 'team' | 'service' | 'entry';
export interface ObjectRef {
  kind: ObjectKind;
  id: string;
}

const KINDS: readonly ObjectKind[] = ['team', 'service', 'entry'];

/** `service:aws-infra` → { kind: 'service', id: 'aws-infra' }. Entry ids keep their own colons. */
export const parseRef = (value: string | null | undefined): ObjectRef | undefined => {
  const at = value?.indexOf(':') ?? -1;
  if (!value || at <= 0) {
    return undefined;
  }
  const kind = value.slice(0, at) as ObjectKind;
  const id = value.slice(at + 1);
  return KINDS.includes(kind) && id ? { kind, id } : undefined;
};

export const formatRef = ({ kind, id }: ObjectRef): string => `${kind}:${id}`;

/** Where an object lives on its own, for links from outside any flyout. */
export const objectPath = ({ kind, id }: ObjectRef): string => {
  if (kind === 'team') {
    return teamPath(id);
  }
  if (kind === 'service') {
    return servicePath(id);
  }
  const at = id.indexOf(':');
  const store = id.slice(0, at);
  const key = id.slice(at + 1);
  const param = store === 'memory' ? 'memory' : store === 'tree' ? 'tree' : 'page';
  return `/knowledge/wiki?${param}=${encodeURIComponent(key)}`;
};

interface ObjectNavigation {
  /** Opens a related object beside the current one (a child; it replaces any child). */
  open: (ref: ObjectRef) => void;
  /** Makes an object the main flyout, on its Evidence tab when asked. */
  openAsMain?: (ref: ObjectRef, options?: { evidence?: boolean }) => void;
  /** One EUI history group for the main and its child. */
  historyKey?: symbol;
}

/** Set by whatever hosts the flyouts; without it a related object opens on its own page. */
export const ObjectFlyoutContext = createContext<ObjectNavigation | undefined>(undefined);

export const useOpenObject = (): ((ref: ObjectRef) => void) => {
  const navigation = useContext(ObjectFlyoutContext);
  const { application } = useKibana().services;
  return useCallback(
    (ref: ObjectRef) =>
      navigation
        ? navigation.open(ref)
        : application.navigateToUrl(
            application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: objectPath(ref) })
          ),
    [navigation, application]
  );
};

/** A related object's name: it opens beside the flyout it is in. */
export const RelatedLink = ({
  to,
  children,
  truncate = false,
}: {
  to: ObjectRef;
  children?: React.ReactNode;
  /** One line with an ellipsis, the full name on hover. */
  truncate?: boolean;
}) => {
  const open = useOpenObject();
  return (
    <EuiLink
      onClick={() => open(to)}
      title={
        truncate && typeof (children ?? to.id) === 'string' ? String(children ?? to.id) : undefined
      }
      css={truncate ? oneLine : undefined}
      data-test-subj={`nightshiftRelated-${formatRef(to)}`}
    >
      {children ?? to.id}
    </EuiLink>
  );
};

export type FlyoutLevel = 'main' | 'child';

/**
 * The main flyout pushes the page aside only on a window this wide, so the list beside it keeps
 * about 480px (a medium flyout is half the window, plus the side navigation); narrower, it
 * overlays. A child always overlays, beside its parent.
 */
export const FLYOUT_PUSH_MIN_WIDTH = 1600;

export const flyoutType = (level: FlyoutLevel, windowWidth: number): 'push' | 'overlay' =>
  level === 'main' && windowWidth >= FLYOUT_PUSH_MIN_WIDTH ? 'push' : 'overlay';

export const EVIDENCE_HASH = '#evidence';

const MORE = i18n.translate('xpack.nightshift.objectFlyout.more', { defaultMessage: 'More' });

export type ObjectTab = 'overview' | 'evidence';

/**
 * Which tab a main flyout shows. The Evidence tab sets #evidence in the URL, and a page opened
 * with it starts there. Another object mounts its own flyout, so it starts on Overview.
 */
export const useObjectTabs = (level: FlyoutLevel) => {
  const { hash } = useLocation();
  const history = useHistory();
  const [tab, setTabState] = useState<ObjectTab>(
    level === 'main' && hash === EVIDENCE_HASH ? 'evidence' : 'overview'
  );
  const setTab = (next: ObjectTab) => {
    setTabState(next);
    if (level === 'main') {
      history.replace({ ...history.location, hash: next === 'evidence' ? EVIDENCE_HASH : '' });
    }
  };
  return { tab, setTab };
};

export interface ObjectHeaderProps {
  /** "Team", "Service". */
  typeLabel: string;
  name: string;
  badge?: React.ReactNode;
  /** Confirm for a suggested record: the one decision, first. */
  confirm?: React.ReactNode;
  onEdit?: () => void;
  onDismiss?: () => void;
  api: ApiTarget;
  level: FlyoutLevel;
  onOpenAsMain?: () => void;
  testSubject: string;
}

/**
 * The name, then one row: the state badge, and Confirm, Edit and More. Evidence is a tab with its
 * own count, so the header has no link to it. A child (a quick look, no tabs) has a plain
 * "Evidence" link instead, which opens it as the main flyout on that tab.
 */
export const ObjectHeader = ({
  typeLabel,
  name,
  badge,
  onEvidence,
  confirm,
  onEdit,
  onDismiss,
  api,
  level,
  onOpenAsMain,
  testSubject,
  titleId,
  flyoutType: shownAs,
  quickLook = false,
}: ObjectHeaderProps & {
  titleId: string;
  flyoutType?: 'push' | 'overlay';
  /** A child's header: the name, the badge, "Evidence" and "Open as main"; no actions. */
  quickLook?: boolean;
  /** A child's "Evidence": opens it as the main flyout on its Evidence tab. */
  onEvidence?: () => void;
}) => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isApiOpen, setIsApiOpen] = useState(false);
  const evidenceLink =
    quickLook && onEvidence ? (
      <EuiText size="xs">
        <EuiLink onClick={onEvidence} data-test-subj={`${testSubject}EvidenceLink`}>
          {i18n.translate('xpack.nightshift.objectFlyout.childEvidence', {
            defaultMessage: 'Evidence',
          })}
        </EuiLink>
      </EuiText>
    ) : null;
  const menuItems = [
    <EuiContextMenuItem
      key="api"
      icon="code"
      onClick={() => {
        setIsMenuOpen(false);
        setIsApiOpen(true);
      }}
      data-test-subj={`${testSubject}ManageWithApi`}
    >
      {i18n.translate('xpack.nightshift.objectFlyout.manageWithApi', {
        defaultMessage: 'Manage with the API',
      })}
    </EuiContextMenuItem>,
    ...(onDismiss
      ? [
          <EuiContextMenuItem
            key="dismiss"
            icon="cross"
            onClick={() => {
              setIsMenuOpen(false);
              onDismiss();
            }}
            data-test-subj={`${testSubject}Dismiss`}
          >
            {i18n.translate('xpack.nightshift.objectFlyout.dismiss', {
              defaultMessage: 'Dismiss',
            })}
          </EuiContextMenuItem>,
        ]
      : []),
  ];
  return (
    <div
      data-test-subj={`${testSubject}Header`}
      data-flyout-level={level}
      data-flyout-type={shownAs}
    >
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued" data-test-subj={`${testSubject}TypeLabel`}>
            {typeLabel}
          </EuiText>
        </EuiFlexItem>
        {level === 'child' && onOpenAsMain ? (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              iconType="maximize"
              onClick={onOpenAsMain}
              data-test-subj={`${testSubject}OpenAsMain`}
            >
              {i18n.translate('xpack.nightshift.objectFlyout.openAsMain', {
                defaultMessage: 'Open as main',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>
      <EuiTitle size="s">
        <h2 id={titleId} title={name} css={oneLine} data-test-subj={`${testSubject}Name`}>
          {name}
        </h2>
      </EuiTitle>
      <EuiSpacer size="xs" />
      {/* The badge, the evidence link and the actions share one row; they wrap when narrow. */}
      <EuiFlexGroup
        gutterSize="s"
        alignItems="center"
        responsive={false}
        wrap
        data-test-subj={`${testSubject}BadgeRow`}
      >
        {badge ? <EuiFlexItem grow={false}>{badge}</EuiFlexItem> : null}
        {evidenceLink ? <EuiFlexItem grow={false}>{evidenceLink}</EuiFlexItem> : null}
        {quickLook ? null : (
          <EuiFlexItem grow={false} css={{ marginInlineStart: 'auto' }}>
            <EuiFlexGroup
              gutterSize="xs"
              alignItems="center"
              responsive={false}
              wrap={false}
              data-test-subj={`${testSubject}Actions`}
            >
              {confirm ? <EuiFlexItem grow={false}>{confirm}</EuiFlexItem> : null}
              {onEdit ? (
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty
                    size="s"
                    iconType="pencil"
                    onClick={onEdit}
                    data-test-subj={`${testSubject}Edit`}
                  >
                    {i18n.translate('xpack.nightshift.objectFlyout.edit', {
                      defaultMessage: 'Edit',
                    })}
                  </EuiButtonEmpty>
                </EuiFlexItem>
              ) : null}
              <EuiFlexItem grow={false}>
                <EuiPopover
                  isOpen={isMenuOpen}
                  closePopover={() => setIsMenuOpen(false)}
                  panelPaddingSize="none"
                  anchorPosition="downRight"
                  aria-label={MORE}
                  button={
                    <EuiToolTip content={MORE} disableScreenReaderOutput>
                      <EuiButtonIcon
                        size="s"
                        iconType="boxesVertical"
                        aria-label={MORE}
                        onClick={() => setIsMenuOpen((open) => !open)}
                        data-test-subj={`${testSubject}More`}
                      />
                    </EuiToolTip>
                  }
                >
                  <EuiContextMenuPanel items={menuItems} />
                </EuiPopover>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      {isApiOpen ? <ApiFlyout target={api} onClose={() => setIsApiOpen(false)} /> : null}
    </div>
  );
};

/** One labelled row of key facts. */
export interface KeyFact {
  key: string;
  label: string;
  value: React.ReactNode;
}

export const KeyFacts = ({ facts }: { facts: KeyFact[] }) => (
  <div>
    {facts.map(({ key, label, value }) => (
      <EuiFlexGroup
        key={key}
        gutterSize="s"
        alignItems="baseline"
        responsive={false}
        wrap={false}
        css={{ minBlockSize: 24 }}
        data-test-subj={`nightshiftKeyFact-${key}`}
      >
        <EuiFlexItem grow={false} css={{ inlineSize: 96, flexShrink: 0 }}>
          <EuiText size="s" color="subdued">
            {label}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem css={shrinkable}>{value}</EuiFlexItem>
      </EuiFlexGroup>
    ))}
  </div>
);

/** "Missing: owner, kind · Ask Nightshift to suggest", which opens the agent with an editable draft. */
const MissingLine = ({ missing, message }: { missing: string[]; message?: string }) => {
  const ask = useAskNightshiftMessage();
  if (missing.length === 0) {
    return null;
  }
  return (
    <>
      <EuiText size="xs" color="subdued" data-test-subj="nightshiftObjectMissing">
        {missingLine(missing)}
        {ask && message ? (
          <>
            {' · '}
            <EuiLink onClick={() => ask(message)} data-test-subj="nightshiftObjectAskMissing">
              {i18n.translate('xpack.nightshift.objectFlyout.askMissing', {
                defaultMessage: 'Ask Nightshift to suggest',
              })}
            </EuiLink>
          </>
        ) : null}
      </EuiText>
      <EuiSpacer size="xs" />
    </>
  );
};

const DETAILS = i18n.translate('xpack.nightshift.objectFlyout.details', {
  defaultMessage: 'Details',
});

/**
 * "Details": only the facts that have a value, and anything waiting to be confirmed about them.
 * With no facts at all, one line says so and offers Add (which opens Edit).
 */
export const DetailsSection = ({
  facts,
  toConfirm,
  emptyText,
  onAdd,
  missing = [],
  askMessage,
}: {
  facts: KeyFact[];
  toConfirm?: React.ReactNode;
  /** "No contact details yet". */
  emptyText?: string;
  onAdd?: () => void;
  /** What it lacks ("owner", "kind"); nothing shows when empty. */
  missing?: string[];
  /** The draft for "Ask Nightshift to suggest"; the button hides without Agent Builder. */
  askMessage?: string;
}) => (
  <FlyoutSection title={DETAILS} testSubject="nightshiftObjectDetails">
    <MissingLine missing={missing} message={askMessage} />
    {facts.length > 0 ? (
      <KeyFacts facts={facts} />
    ) : (
      <EuiText size="s" color="subdued" data-test-subj="nightshiftObjectDetailsEmpty">
        {emptyText}
        {onAdd ? (
          <>
            {' · '}
            <EuiLink onClick={onAdd} data-test-subj="nightshiftObjectDetailsAdd">
              {i18n.translate('xpack.nightshift.objectFlyout.addDetails', {
                defaultMessage: 'Add',
              })}
            </EuiLink>
          </>
        ) : null}
      </EuiText>
    )}
    {toConfirm ? (
      <>
        <EuiSpacer size="s" />
        {toConfirm}
      </>
    ) : null}
  </FlyoutSection>
);

/** The order of an object's sections on its Overview tab. */
export const OBJECT_SECTIONS = ['details', 'related', 'investigations', 'knowledge'] as const;
export type ObjectSection = (typeof OBJECT_SECTIONS)[number];

const Section = ({ name, children }: { name: ObjectSection; children: React.ReactNode }) => (
  <div data-test-subj="nightshiftObjectSection" data-section={name} css={shrinkable}>
    {children}
    <EuiSpacer size="m" />
  </div>
);

export interface ObjectFlyoutProps {
  level: FlyoutLevel;
  onClose: () => void;
  testSubject: string;
  header: ObjectHeaderProps;
  /** Shown instead of the sections: loading, not found, or an edit form. */
  replaceBody?: React.ReactNode;
  /** A {@link DetailsSection}. */
  details?: React.ReactNode;
  /** Each section below is a {@link FlyoutSection}, so they all look alike. */
  related?: React.ReactNode;
  investigations?: React.ReactNode;
  knowledge?: React.ReactNode;
  evidence: EvidenceItem[];
  evidenceViewAll?: React.ComponentProps<typeof EvidenceTab>['viewAll'];
  evidenceEmptyReason?: string;
  tabs: ReturnType<typeof useObjectTabs>;
}

/**
 * The flyout itself, through EUI's flyout system. The main one starts a session (medium; it pushes
 * the page only on a wide window, see {@link FLYOUT_PUSH_MIN_WIDTH}). A child inherits it: EUI
 * places it beside the main (to its left), sizes it small, keeps it under the main while it slides
 * in, and closes it with the main.
 *
 * The main has two tabs, Overview and Evidence. A child is a quick look: its key facts, what to
 * confirm, a few investigations and knowledge entries, and "View evidence", which opens it as main.
 */
export const ObjectFlyout = ({
  level,
  onClose,
  testSubject,
  header,
  replaceBody,
  details,
  related,
  investigations,
  knowledge,
  evidence,
  evidenceViewAll,
  evidenceEmptyReason,
  tabs,
}: ObjectFlyoutProps) => {
  const navigation = useContext(ObjectFlyoutContext);
  const titleId = useGeneratedHtmlId();
  const self: ObjectRef | undefined =
    header.api.id && (header.api.entity === 'team' || header.api.entity === 'service')
      ? { kind: header.api.entity, id: header.api.id }
      : undefined;
  const onViewEvidenceAsMain =
    navigation?.openAsMain && self
      ? () => navigation.openAsMain!(self, { evidence: true })
      : undefined;
  const { euiTheme } = useEuiTheme();
  const windowWidth = useWindowWidth();
  const type = flyoutType(level, windowWidth);
  const isChild = level === 'child';
  const overview = (
    <>
      {details ? <Section name="details">{details}</Section> : null}
      {/* A child is a quick look: no related list of its own. */}
      {related && !isChild ? <Section name="related">{related}</Section> : null}
      {investigations ? <Section name="investigations">{investigations}</Section> : null}
      {knowledge ? <Section name="knowledge">{knowledge}</Section> : null}
    </>
  );
  return (
    <EuiFlyout
      // EUI's flyout system: `start` makes this the main of a new session; `inherit` joins it as
      // the child, which EUI positions, sizes, stacks and animates relative to the main.
      session={level === 'main' ? 'start' : 'inherit'}
      historyKey={navigation?.historyKey}
      size={level === 'main' ? 'm' : 's'}
      // EUI forces a child to overlay; only the main can push.
      {...(level === 'main' ? { type, pushMinBreakpoint: 'xl' as const } : {})}
      resizable
      ownFocus={false}
      onClose={onClose}
      // EUI registers a managed flyout under this title and re-registers it when it changes, which
      // would close its child; the id never changes while the name loads, so the label uses it.
      aria-label={`${header.typeLabel} ${header.api.id ?? ''}`.trim()}
      aria-labelledby={titleId}
      data-test-subj={testSubject}
    >
      <EuiFlyoutHeader hasBorder>
        <ObjectHeader
          {...header}
          level={level}
          titleId={titleId}
          flyoutType={type}
          // A child has no Evidence tab to switch to: its link opens it as main, on Evidence.
          onEvidence={isChild ? onViewEvidenceAsMain : undefined}
          quickLook={isChild}
        />
        {isChild || replaceBody ? null : (
          <EuiTabs
            size="s"
            bottomBorder={false}
            css={{ marginBlockEnd: `calc(-1 * ${euiTheme.size.l})` }}
            data-test-subj={`${testSubject}Tabs`}
          >
            <EuiTab
              isSelected={tabs.tab === 'overview'}
              onClick={() => tabs.setTab('overview')}
              data-test-subj={`${testSubject}Tab-overview`}
            >
              {i18n.translate('xpack.nightshift.objectFlyout.overviewTab', {
                defaultMessage: 'Overview',
              })}
            </EuiTab>
            <EuiTab
              isSelected={tabs.tab === 'evidence'}
              onClick={() => tabs.setTab('evidence')}
              data-test-subj={`${testSubject}Tab-evidence`}
            >
              {i18n.translate('xpack.nightshift.objectFlyout.evidenceTab', {
                defaultMessage: 'Evidence ({count})',
                values: { count: evidence.length },
              })}
            </EuiTab>
          </EuiTabs>
        )}
      </EuiFlyoutHeader>
      <EuiFlyoutBody css={{ '.euiFlyoutBody__overflowContent': { minInlineSize: 0 } }}>
        {replaceBody ??
          (isChild ? (
            <div data-test-subj={`${testSubject}QuickLook`}>{overview}</div>
          ) : tabs.tab === 'evidence' ? (
            <EvidenceTab
              items={evidence}
              viewAll={evidenceViewAll}
              emptyReason={evidenceEmptyReason}
            />
          ) : (
            overview
          ))}
      </EuiFlyoutBody>
    </EuiFlyout>
  );
};
