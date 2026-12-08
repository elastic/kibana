/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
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
  EuiText,
  EuiTitle,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { i18n } from '@kbn/i18n';
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useLocation, useHistory } from 'react-router-dom';
import { servicePath, teamPath } from '../../common/ownership_urls';
import { useKibana } from '../../hooks/use_kibana';
import { ApiFlyout, type ApiTarget } from './api_flyout';
import type { EvidenceRow } from './evidence_rows';
import { EvidenceSection } from './evidence_section';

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
export const RelatedLink = ({ to, children }: { to: ObjectRef; children?: React.ReactNode }) => {
  const open = useOpenObject();
  return (
    <EuiLink onClick={() => open(to)} data-test-subj={`nightshiftRelated-${formatRef(to)}`}>
      {children ?? to.id}
    </EuiLink>
  );
};

export type FlyoutLevel = 'main' | 'child';

export const EVIDENCE_HASH = '#evidence';

const MORE = i18n.translate('xpack.nightshift.objectFlyout.more', { defaultMessage: 'More' });

/**
 * The Evidence section's open state, shared with the header's "Evidence · N" link: the link opens
 * it, scrolls to it, moves focus to its heading and sets #evidence; a page opened with #evidence
 * starts with it open. Only the main flyout follows the hash.
 */
export const useEvidenceToggle = (level: FlyoutLevel) => {
  const { hash } = useLocation();
  const history = useHistory();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [isOpen, setIsOpen] = useState(level === 'main' && hash === EVIDENCE_HASH);
  const [focusPending, setFocusPending] = useState(false);
  useEffect(() => {
    if (focusPending && isOpen) {
      headingRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
      headingRef.current?.focus();
      setFocusPending(false);
    }
  }, [focusPending, isOpen]);
  const reveal = () => {
    setIsOpen(true);
    setFocusPending(true);
    if (level === 'main') {
      history.replace({ ...history.location, hash: EVIDENCE_HASH });
    }
  };
  return { isOpen, setIsOpen, reveal, headingRef };
};

export interface ObjectHeaderProps {
  /** "Team", "Service". */
  typeLabel: string;
  name: string;
  badge?: React.ReactNode;
  evidenceCount: number;
  /** "Confirmed by elastic in the UI · today · seen in PagerDuty and Rootly". */
  evidenceSummary?: string;
  onEvidence: () => void;
  /** Confirm for a suggested record: the one decision, first. */
  confirm?: React.ReactNode;
  onEdit?: () => void;
  onDismiss?: () => void;
  api: ApiTarget;
  level: FlyoutLevel;
  onOpenAsMain?: () => void;
  testSubject: string;
}

/** Name, state badge and "Evidence · N" on one line; then Confirm, Edit and More. Nothing else. */
export const ObjectHeader = ({
  typeLabel,
  name,
  badge,
  evidenceCount,
  evidenceSummary,
  onEvidence,
  confirm,
  onEdit,
  onDismiss,
  api,
  level,
  onOpenAsMain,
  testSubject,
  titleId,
}: ObjectHeaderProps & { titleId: string }) => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isApiOpen, setIsApiOpen] = useState(false);
  const evidenceLink = (
    <EuiButtonEmpty
      size="xs"
      iconType="inspect"
      onClick={onEvidence}
      isDisabled={evidenceCount === 0}
      data-test-subj={`${testSubject}EvidenceLink`}
    >
      {i18n.translate('xpack.nightshift.objectFlyout.evidenceLink', {
        defaultMessage: 'Evidence · {count}',
        values: { count: evidenceCount },
      })}
    </EuiButtonEmpty>
  );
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
    <div data-test-subj={`${testSubject}Header`} data-flyout-level={level}>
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
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiTitle size="s">
            <h2 id={titleId}>{name}</h2>
          </EuiTitle>
        </EuiFlexItem>
        {badge ? <EuiFlexItem grow={false}>{badge}</EuiFlexItem> : null}
        <EuiFlexItem grow={false}>
          {evidenceSummary ? (
            <EuiToolTip content={evidenceSummary}>{evidenceLink}</EuiToolTip>
          ) : (
            evidenceLink
          )}
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center">
        {confirm ? <EuiFlexItem grow={false}>{confirm}</EuiFlexItem> : null}
        {onEdit ? (
          <EuiFlexItem grow={false}>
            <EuiButton
              size="s"
              iconType="pencil"
              onClick={onEdit}
              data-test-subj={`${testSubject}Edit`}
            >
              {i18n.translate('xpack.nightshift.objectFlyout.edit', { defaultMessage: 'Edit' })}
            </EuiButton>
          </EuiFlexItem>
        ) : null}
        <EuiFlexItem grow={false}>
          <EuiPopover
            isOpen={isMenuOpen}
            closePopover={() => setIsMenuOpen(false)}
            panelPaddingSize="none"
            anchorPosition="downLeft"
            aria-label={MORE}
            button={
              <EuiToolTip content={MORE} disableScreenReaderOutput>
                <EuiButtonIcon
                  display="base"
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
        alignItems="flexStart"
        responsive={false}
        data-test-subj={`nightshiftKeyFact-${key}`}
      >
        <EuiFlexItem grow={false} css={{ minInlineSize: 100 }}>
          <EuiText size="s" color="subdued">
            {label}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem>{value}</EuiFlexItem>
      </EuiFlexGroup>
    ))}
  </div>
);

/** The order every object's sections are shown in. */
export const OBJECT_SECTIONS = [
  'keyFacts',
  'toConfirm',
  'related',
  'knowledge',
  'evidence',
] as const;
export type ObjectSection = (typeof OBJECT_SECTIONS)[number];

const Section = ({ name, children }: { name: ObjectSection; children: React.ReactNode }) => (
  <div data-test-subj="nightshiftObjectSection" data-section={name}>
    {children}
    <EuiSpacer size="l" />
  </div>
);

export interface ObjectFlyoutProps {
  level: FlyoutLevel;
  onClose: () => void;
  testSubject: string;
  header: ObjectHeaderProps;
  /** Shown instead of the sections: loading, not found, or an edit form. */
  replaceBody?: React.ReactNode;
  keyFacts?: KeyFact[];
  toConfirm?: React.ReactNode;
  related?: React.ReactNode;
  knowledge?: React.ReactNode;
  evidence: EvidenceRow[];
  evidenceState: ReturnType<typeof useEvidenceToggle>;
}

/**
 * The flyout itself. The main one starts an EUI flyout session (medium, pushes the page on wide
 * screens); a child inherits it and opens beside it (small: EUI does not allow two medium flyouts
 * side by side). Both can be resized.
 */
export const ObjectFlyout = ({
  level,
  onClose,
  testSubject,
  header,
  replaceBody,
  keyFacts,
  toConfirm,
  related,
  knowledge,
  evidence,
  evidenceState,
}: ObjectFlyoutProps) => {
  const titleId = useGeneratedHtmlId();
  return (
    <EuiFlyout
      session={level === 'main' ? 'start' : 'inherit'}
      size={level === 'main' ? 'm' : 's'}
      type={level === 'main' ? 'push' : 'overlay'}
      pushMinBreakpoint="xl"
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
        <ObjectHeader {...header} level={level} titleId={titleId} />
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {replaceBody ?? (
          <>
            {keyFacts && keyFacts.length > 0 ? (
              <Section name="keyFacts">
                <KeyFacts facts={keyFacts} />
              </Section>
            ) : null}
            {toConfirm ? <Section name="toConfirm">{toConfirm}</Section> : null}
            {related ? <Section name="related">{related}</Section> : null}
            {knowledge ? <Section name="knowledge">{knowledge}</Section> : null}
            <Section name="evidence">
              <EvidenceSection
                rows={evidence}
                isOpen={evidenceState.isOpen}
                onToggle={evidenceState.setIsOpen}
                headingRef={evidenceState.headingRef}
              />
            </Section>
          </>
        )}
      </EuiFlyoutBody>
    </EuiFlyout>
  );
};
