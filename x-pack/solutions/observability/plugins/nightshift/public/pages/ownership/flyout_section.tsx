/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiAccordion,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import React, { useEffect, useRef, useState } from 'react';

/**
 * The pieces every section of a team, service or entry flyout is made of, so they all look alike
 * and read the same in a medium main flyout and a small child one: a collapsible heading with a
 * count, and compact one-line rows instead of tables.
 */

/** Lets a flex child shrink below its content, so text inside it can end in an ellipsis. */
export const shrinkable = css`
  min-inline-size: 0;
`;

/** One line, cut with an ellipsis; the full text is on hover. */
export const oneLine = css`
  display: block;
  min-inline-size: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

/**
 * Scrolls an element into view and focuses it once, when `active` (a Review link's `focus=` param
 * names its section). The element needs `tabIndex={-1}` to take focus.
 */
export const useFocusSection = <T extends HTMLElement>(active: boolean) => {
  const ref = useRef<T>(null);
  useEffect(() => {
    const element = ref.current;
    if (active && element) {
      element.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
      element.focus({ preventScroll: true });
    }
  }, [active]);
  return ref;
};

const headingRow = css`
  display: inline-flex;
  align-items: center;
  gap: 8px;
`;

/** A small chevron made of two borders: right when closed, down when open. */
const chevron = (open: boolean) => css`
  display: inline-block;
  inline-size: 6px;
  block-size: 6px;
  border-inline-end: 1.5px solid currentColor;
  border-block-end: 1.5px solid currentColor;
  transform: rotate(${open ? 45 : -45}deg);
  transition: transform 150ms ease;
  margin-inline: 2px 0;
`;

export const FlyoutSection = ({
  title,
  count,
  extraAction,
  titleAdornment,
  initialIsOpen = true,
  isOpen,
  onToggle,
  headingRef,
  testSubject,
  children,
}: {
  title: string;
  /** Shown as "Title (N)". */
  count?: number;
  /** A small text link beside the heading, e.g. "Accept all suggested (4)". */
  extraAction?: React.ReactNode;
  /** Right after the heading text, e.g. a small (i). */
  titleAdornment?: React.ReactNode;
  initialIsOpen?: boolean;
  /** Controlled open state, for a section something else opens (Evidence). */
  isOpen?: boolean;
  onToggle?: (isOpen: boolean) => void;
  headingRef?: React.Ref<HTMLHeadingElement>;
  testSubject?: string;
  children: React.ReactNode;
}) => {
  const id = useGeneratedHtmlId({ prefix: 'nightshiftFlyoutSection' });
  const [ownOpen, setOwnOpen] = useState(initialIsOpen);
  const open = isOpen ?? ownOpen;
  return (
    <EuiAccordion
      id={id}
      initialIsOpen={initialIsOpen}
      {...(isOpen !== undefined
        ? { forceState: isOpen ? ('open' as const) : ('closed' as const) }
        : {})}
      onToggle={(next) => {
        setOwnOpen(next);
        onToggle?.(next);
      }}
      // The chevron is drawn in CSS, not with EuiAccordion's icon: in the app that icon could stay
      // in EUI's loading state, a grey square before the heading.
      arrowDisplay="none"
      buttonContent={
        <span css={headingRow}>
          <span css={chevron(open)} aria-hidden data-test-subj="nightshiftSectionChevron" />
          <EuiTitle size="xxs">
            <h3 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>
              {title}
              {count === undefined ? null : (
                // The count is quieter than the title it belongs to.
                <span css={{ fontWeight: 'normal', opacity: 0.7 }}>{` (${count})`}</span>
              )}
            </h3>
          </EuiTitle>
          {titleAdornment}
        </span>
      }
      extraAction={extraAction}
      paddingSize="none"
      css={shrinkable}
      data-test-subj={testSubject}
    >
      <EuiSpacer size="s" />
      {children}
    </EuiAccordion>
  );
};

/**
 * A section with nothing in it: one quiet sentence, then, when there is something to do, one
 * small inline action on the next line (no dotted link text).
 */
export const SectionEmpty = ({
  text,
  action,
  testSubject,
}: {
  text: string;
  action?: {
    label: string;
    href?: string;
    onClick?: React.MouseEventHandler;
    iconType?: string;
    testSubject?: string;
  };
  testSubject?: string;
}) => (
  <div data-test-subj={testSubject}>
    <EuiText size="s" color="subdued">
      {text}
    </EuiText>
    {action ? (
      <EuiButtonEmpty
        size="xs"
        flush="left"
        iconType={action.iconType ?? 'plusCircle'}
        href={action.href}
        onClick={action.onClick}
        data-test-subj={action.testSubject}
      >
        {action.label}
      </EuiButtonEmpty>
    ) : null}
  </div>
);

/** "View all N": a small button at the right end, under a section's rows. */
export const SectionViewAll = ({
  label,
  href,
  onClick,
  testSubject,
}: {
  label: string;
  href?: string;
  onClick?: React.MouseEventHandler;
  testSubject?: string;
}) => (
  <div css={{ display: 'flex', justifyContent: 'flex-end' }}>
    <EuiButtonEmpty
      size="xs"
      iconType="chevronSingleRight"
      iconSide="right"
      href={href}
      onClick={onClick}
      data-test-subj={testSubject}
    >
      {label}
    </EuiButtonEmpty>
  </div>
);

/**
 * One line of a list: a leading icon, the name (cut with an ellipsis, beside its freshness dot),
 * then whatever trails it (badge, source logo, time, buttons). It fits any width.
 */
export const ItemRow = ({
  icon,
  name,
  besideName,
  trailing,
  testSubject,
  state,
}: {
  icon?: React.ReactNode;
  name: React.ReactNode;
  besideName?: React.ReactNode;
  trailing?: React.ReactNode[];
  testSubject: string;
  state?: string;
}) => (
  <EuiFlexGroup
    gutterSize="s"
    alignItems="center"
    responsive={false}
    wrap={false}
    css={css`
      min-block-size: 28px;
    `}
    data-test-subj={testSubject}
    data-state={state}
  >
    {icon ? <EuiFlexItem grow={false}>{icon}</EuiFlexItem> : null}
    <EuiFlexItem css={shrinkable}>
      <EuiFlexGroup
        gutterSize="xs"
        alignItems="center"
        responsive={false}
        wrap={false}
        css={shrinkable}
      >
        <EuiFlexItem grow={false} css={shrinkable}>
          {name}
        </EuiFlexItem>
        {besideName ? <EuiFlexItem grow={false}>{besideName}</EuiFlexItem> : null}
      </EuiFlexGroup>
    </EuiFlexItem>
    {(trailing ?? []).filter(Boolean).map((node, index) => (
      <EuiFlexItem grow={false} key={index}>
        {node}
      </EuiFlexItem>
    ))}
  </EuiFlexGroup>
);

/** Add and Dismiss on a suggested row, as two small icon buttons. */
export const RowDecisions = ({
  name,
  label,
  onAdd,
  onDismiss,
  verb = 'add',
  showConfirm = true,
}: {
  name: string;
  /** What the buttons are named after, when it differs from the test id `name`. */
  label?: string;
  onAdd: () => void;
  onDismiss: () => void;
  /** "Accept" for a suggestion's row; "Add" (the default) for a value to add. */
  verb?: 'add' | 'accept' | 'confirm';
  /** Off for a row that is already confirmed: it can only be rejected. */
  showConfirm?: boolean;
}) => {
  const add =
    verb === 'confirm'
      ? i18n.translate('xpack.nightshift.flyoutSection.confirm', {
          defaultMessage: 'Confirm {name}',
          values: { name: label ?? name },
        })
      : verb === 'accept'
        ? i18n.translate('xpack.nightshift.flyoutSection.accept', {
            defaultMessage: 'Accept {name}',
            values: { name: label ?? name },
          })
        : i18n.translate('xpack.nightshift.flyoutSection.add', {
            defaultMessage: 'Add {name}',
            values: { name: label ?? name },
          });
  // The tooltip is the verb alone; the accessible name says what it acts on.
  const addTip =
    verb === 'confirm'
      ? i18n.translate('xpack.nightshift.flyoutSection.confirmTip', { defaultMessage: 'Confirm' })
      : verb === 'accept'
        ? i18n.translate('xpack.nightshift.flyoutSection.acceptTip', { defaultMessage: 'Accept' })
        : add;
  const dismiss =
    verb === 'confirm'
      ? i18n.translate('xpack.nightshift.flyoutSection.reject', {
          defaultMessage: 'Reject {name}',
          values: { name: label ?? name },
        })
      : i18n.translate('xpack.nightshift.flyoutSection.dismiss', {
          defaultMessage: 'Dismiss {name}',
          values: { name: label ?? name },
        });
  return (
    <EuiFlexGroup gutterSize="none" justifyContent="flexEnd" responsive={false} wrap={false}>
      {showConfirm ? (
        <EuiFlexItem grow={false}>
          <EuiToolTip content={addTip} disableScreenReaderOutput>
            <EuiButtonIcon
              size="xs"
              iconType="check"
              color="success"
              aria-label={add}
              onClick={onAdd}
              data-test-subj={`nightshiftSuggestionAdd-${name}`}
            />
          </EuiToolTip>
        </EuiFlexItem>
      ) : null}
      <EuiFlexItem grow={false}>
        <EuiToolTip
          content={
            verb === 'confirm'
              ? i18n.translate('xpack.nightshift.flyoutSection.rejectTip', {
                  defaultMessage: 'Reject',
                })
              : verb === 'accept'
                ? i18n.translate('xpack.nightshift.flyoutSection.dismissTip', {
                    defaultMessage: 'Dismiss',
                  })
                : dismiss
          }
          disableScreenReaderOutput
        >
          <EuiButtonIcon
            size="xs"
            iconType="cross"
            color="text"
            aria-label={dismiss}
            onClick={onDismiss}
            data-test-subj={`nightshiftSuggestionDismiss-${name}`}
          />
        </EuiToolTip>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
