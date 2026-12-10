/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiLink,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';
import { AgentActionMenu } from '../../components/ui/agent_action_menu';
import { shrinkable } from './flyout_section';
import type { SuggestionView } from './suggestions';
import { LastUpdatedTip } from './last_updated_tip';

const NOT_SET = i18n.translate('xpack.nightshift.fieldRow.notSet', { defaultMessage: 'Not set' });

const shortValue = (value: string) => (value.length > 40 ? `${value.slice(0, 39)}…` : value);

/** "Suggested: service", or "3 suggestions" when there are several: one short line. */
export const suggestionSummary = (suggestions: readonly SuggestionView[]): string =>
  suggestions.length === 1
    ? i18n.translate('xpack.nightshift.fieldRow.suggested', {
        defaultMessage: 'Suggested: {value}',
        values: { value: shortValue(suggestions[0].suggested) },
      })
    : i18n.translate('xpack.nightshift.fieldRow.suggestedMany', {
        defaultMessage: '{count} suggestions',
        values: { count: suggestions.length },
      });

/**
 * A field's pending suggestion, in its value cell: the suggested value as a small tag with a
 * sparkles icon (it opens the suggestion's detail), a tick to accept and a cross to dismiss, and
 * "+N more" when there are several (it opens the detail of the top one).
 */
export const InlineSuggestion = ({
  field,
  label,
  suggestions,
  onOpen,
  onAccept,
  onDismiss,
}: {
  field: string;
  /** The field's name, for the accessible names. */
  label: string;
  suggestions: readonly SuggestionView[];
  onOpen: (suggestion: SuggestionView) => void;
  /** Without these (read only) there are no tick and cross. */
  onAccept?: (suggestion: SuggestionView) => void;
  onDismiss?: (suggestion: SuggestionView) => void;
}) => {
  if (suggestions.length === 0) {
    return null;
  }
  const top = suggestions[0];
  const summary = suggestionSummary([top]);
  const accept = i18n.translate('xpack.nightshift.fieldRow.accept', {
    defaultMessage: 'Accept suggestion',
  });
  const dismiss = i18n.translate('xpack.nightshift.fieldRow.dismiss', {
    defaultMessage: 'Dismiss suggestion',
  });
  return (
    <EuiFlexGroup
      gutterSize="xs"
      alignItems="center"
      responsive={false}
      wrap={false}
      css={shrinkable}
      data-test-subj={`nightshiftFieldSuggestions-${field}`}
    >
      <EuiFlexItem grow={false} css={shrinkable}>
        <EuiToolTip content={summary} disableScreenReaderOutput>
          <EuiBadge
            color="hollow"
            iconType="sparkles"
            // One line in a narrow flyout: the text is cut with an ellipsis, never wrapped.
            css={{ maxInlineSize: '100%' }}
            onClick={() => onOpen(top)}
            onClickAriaLabel={i18n.translate('xpack.nightshift.fieldRow.suggestionFor', {
              defaultMessage: '{label}: {summary}. Show details',
              values: { label, summary },
            })}
            data-test-subj={`nightshiftFieldSuggestion-${field}`}
          >
            {shortValue(top.suggested)}
          </EuiBadge>
        </EuiToolTip>
      </EuiFlexItem>
      {onAccept ? (
        <EuiFlexItem grow={false}>
          <EuiToolTip content={accept} disableScreenReaderOutput>
            <EuiButtonIcon
              size="xs"
              display="empty"
              iconType="check"
              color="success"
              aria-label={accept}
              onClick={() => onAccept(top)}
              data-test-subj={`nightshiftFieldSuggestionAccept-${field}`}
            />
          </EuiToolTip>
        </EuiFlexItem>
      ) : null}
      {onDismiss ? (
        <EuiFlexItem grow={false}>
          <EuiToolTip content={dismiss} disableScreenReaderOutput>
            <EuiButtonIcon
              size="xs"
              display="empty"
              iconType="cross"
              color="text"
              aria-label={dismiss}
              onClick={() => onDismiss(top)}
              data-test-subj={`nightshiftFieldSuggestionDismiss-${field}`}
            />
          </EuiToolTip>
        </EuiFlexItem>
      ) : null}
      {suggestions.length > 1 ? (
        <EuiFlexItem grow={false}>
          <EuiText size="xs">
            <EuiLink
              onClick={() => onOpen(top)}
              data-test-subj={`nightshiftFieldSuggestionCount-${field}`}
            >
              {i18n.translate('xpack.nightshift.fieldRow.more', {
                defaultMessage: '+{count} more',
                values: { count: suggestions.length - 1 },
              })}
            </EuiLink>
          </EuiText>
        </EuiFlexItem>
      ) : null}
    </EuiFlexGroup>
  );
};

/** How a field is edited in place: its editor, and what saving does. */
export interface InlineEdit<V = string> {
  value: V;
  /** The editor, compact, for the draft. */
  render: (draft: V, setDraft: (next: V) => void) => React.ReactNode;
  validate?: (draft: V) => string | undefined;
  /** Writes the value; the row leaves editing when it resolves. */
  onSave: (draft: V) => Promise<unknown>;
  /** Enter saves (a text input); a combo box keeps Enter for its own options. */
  enterSaves?: boolean;
}

/** The pencil that opens a row's editor: shown on hover and focus, always when nothing is set. */
const editButtonCss = {
  opacity: 0,
  '[data-row]:hover &, [data-row]:focus-within &, &:focus': { opacity: 1 },
  '@media (hover: none)': { opacity: 1 },
} as const;

/** Fits the longest label ("Telemetry names") on one line. */
export const FIELD_LABEL_WIDTH = 150;

/**
 * One field of a team or service: its label (one line), its value (or a muted "Not set"), a
 * pending suggestion with its tick and cross, and a pencil that edits it in place: Save or Enter
 * writes it, Cancel or Escape leaves it as it was.
 */
export const FieldRow = ({
  field,
  label,
  children,
  suggestions = [],
  onOpenSuggestion,
  onAcceptSuggestion,
  onDismissSuggestion,
  agentSuggest,
  edit,
  updated,
}: {
  field: string;
  label: string;
  /** The value; leave out when the field has none, and "Not set" shows. */
  children?: React.ReactNode;
  suggestions?: readonly SuggestionView[];
  onOpenSuggestion?: (suggestion: SuggestionView) => void;
  /** Accept or dismiss the top suggestion at once; absent when read only. */
  onAcceptSuggestion?: (suggestion: SuggestionView) => void;
  onDismissSuggestion?: (suggestion: SuggestionView) => void;
  /** The sparkles "Suggest" button: talk to the agent or copy instructions. Absent: no button. */
  agentSuggest?: { onTalk?: () => void; onCopy: () => void };
  /** When the field last changed; present (even empty) shows the (i), "Never updated" if empty. */
  updated?: { at?: string };
  /** Without it (read only) there is no pencil. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  edit?: InlineEdit<any>;
}) => {
  const [draft, setDraft] = useState<unknown>();
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [touched, setTouched] = useState(false);
  const error = isEditing && edit?.validate ? edit.validate(draft) : undefined;
  const hasSuggestion = suggestions.length > 0 && Boolean(onOpenSuggestion);
  // The sparkles and pencil only show on hover while a value or a suggestion is there.
  const quietButtons = children !== undefined || hasSuggestion;
  const suggestLabel = i18n.translate('xpack.nightshift.fieldRow.suggest', {
    defaultMessage: 'Suggest {label}',
    values: { label: label.toLowerCase() },
  });
  const editLabel = i18n.translate('xpack.nightshift.fieldRow.edit', {
    defaultMessage: 'Edit {label}',
    values: { label: label.toLowerCase() },
  });
  const start = () => {
    setDraft(edit?.value);
    setTouched(false);
    setIsEditing(true);
  };
  const cancel = () => setIsEditing(false);
  const save = async () => {
    setTouched(true);
    if (!edit || error || isSaving) {
      return;
    }
    setIsSaving(true);
    try {
      await edit.onSave(draft);
      setIsEditing(false);
    } catch {
      // The write's toast says what failed; the editor stays open.
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <EuiFlexGroup
      gutterSize="s"
      alignItems={isEditing ? 'flexStart' : 'center'}
      responsive={false}
      wrap={false}
      css={{ minBlockSize: 28 }}
      data-row
      data-test-subj={`nightshiftKeyFact-${field}`}
    >
      <EuiFlexItem
        grow={false}
        css={{
          inlineSize: FIELD_LABEL_WIDTH,
          flexShrink: 0,
          whiteSpace: 'nowrap',
          // On the same line as the input's text while editing.
          paddingBlockStart: isEditing ? 6 : 0,
        }}
      >
        <EuiText size="s" color="subdued">
          {label}
        </EuiText>
      </EuiFlexItem>
      {isEditing && edit ? (
        <EuiFlexItem css={shrinkable}>
          <div
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                cancel();
              } else if (event.key === 'Enter' && edit.enterSaves) {
                event.preventDefault();
                void save();
              }
            }}
            data-test-subj={`nightshiftFieldEditor-${field}`}
          >
            <EuiFlexGroup gutterSize="xs" alignItems="flexStart" responsive={false} wrap={false}>
              <EuiFlexItem css={shrinkable}>
                <EuiFormRow
                  fullWidth
                  isInvalid={touched && Boolean(error)}
                  error={touched ? error : undefined}
                  display="rowCompressed"
                >
                  <>{edit.render(draft, setDraft)}</>
                </EuiFormRow>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiToolTip content={SAVE} disableScreenReaderOutput>
                  <EuiButtonIcon
                    iconType="check"
                    color="success"
                    display="base"
                    size="s"
                    isLoading={isSaving}
                    aria-label={SAVE}
                    onClick={() => void save()}
                    data-test-subj={`nightshiftFieldSave-${field}`}
                  />
                </EuiToolTip>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiToolTip content={CANCEL} disableScreenReaderOutput>
                  <EuiButtonIcon
                    iconType="cross"
                    color="text"
                    display="base"
                    size="s"
                    aria-label={CANCEL}
                    onClick={cancel}
                    data-test-subj={`nightshiftFieldCancel-${field}`}
                  />
                </EuiToolTip>
              </EuiFlexItem>
              {agentSuggest ? (
                <EuiFlexItem grow={false}>
                  <AgentActionMenu
                    onTalk={agentSuggest.onTalk}
                    onCopy={agentSuggest.onCopy}
                    button={(toggle) => (
                      <EuiToolTip content={suggestLabel} disableScreenReaderOutput>
                        <EuiButtonIcon
                          iconType="sparkles"
                          color="text"
                          display="base"
                          size="s"
                          aria-label={suggestLabel}
                          onClick={toggle}
                          data-test-subj={`nightshiftFieldSuggest-${field}`}
                        />
                      </EuiToolTip>
                    )}
                  />
                </EuiFlexItem>
              ) : null}
            </EuiFlexGroup>
          </div>
        </EuiFlexItem>
      ) : (
        <>
          <EuiFlexItem css={shrinkable}>
            {/* One row that does not wrap: the value truncates before the badge, tick and cross. */}
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap={false}>
              {/* A field with only a suggestion shows the suggestion, not "Not set". */}
              {children === undefined && hasSuggestion ? null : (
                <EuiFlexItem
                  grow={!updated}
                  css={{ ...shrinkable, overflow: 'hidden', textOverflow: 'ellipsis' }}
                >
                  {children ?? (
                    <EuiText
                      size="s"
                      color="subdued"
                      data-test-subj={`nightshiftFieldNotSet-${field}`}
                    >
                      {NOT_SET}
                    </EuiText>
                  )}
                </EuiFlexItem>
              )}
              {updated ? (
                <EuiFlexItem grow={false}>
                  <LastUpdatedTip at={updated.at} testSubject={`nightshiftFieldUpdated-${field}`} />
                </EuiFlexItem>
              ) : null}
              {hasSuggestion && onOpenSuggestion ? (
                <EuiFlexItem grow={false} css={shrinkable}>
                  <InlineSuggestion
                    field={field}
                    label={label}
                    suggestions={suggestions}
                    onOpen={onOpenSuggestion}
                    onAccept={onAcceptSuggestion}
                    onDismiss={onDismissSuggestion}
                  />
                </EuiFlexItem>
              ) : null}
            </EuiFlexGroup>
          </EuiFlexItem>
          {agentSuggest ? (
            <EuiFlexItem grow={false}>
              <AgentActionMenu
                onTalk={agentSuggest.onTalk}
                onCopy={agentSuggest.onCopy}
                button={(toggle) => (
                  <EuiToolTip content={suggestLabel} disableScreenReaderOutput>
                    <EuiButtonIcon
                      iconType="sparkles"
                      size="xs"
                      display="empty"
                      color="text"
                      aria-label={suggestLabel}
                      onClick={toggle}
                      css={quietButtons ? editButtonCss : undefined}
                      data-test-subj={`nightshiftFieldSuggest-${field}`}
                    />
                  </EuiToolTip>
                )}
              />
            </EuiFlexItem>
          ) : null}
          {edit ? (
            <EuiFlexItem grow={false}>
              <EuiToolTip content={editLabel} disableScreenReaderOutput>
                <EuiButtonIcon
                  iconType="pencil"
                  size="xs"
                  display="empty"
                  color="text"
                  aria-label={editLabel}
                  onClick={start}
                  css={quietButtons ? editButtonCss : undefined}
                  data-test-subj={`nightshiftFieldEdit-${field}`}
                />
              </EuiToolTip>
            </EuiFlexItem>
          ) : null}
        </>
      )}
    </EuiFlexGroup>
  );
};

/** The toast after a field is saved in place: "Saved Slack". */
export const savedTitle = (label: string) =>
  i18n.translate('xpack.nightshift.fieldRow.saved', {
    defaultMessage: 'Saved {label}',
    values: { label },
  });

const SAVE = i18n.translate('xpack.nightshift.fieldRow.save', { defaultMessage: 'Save' });
const CANCEL = i18n.translate('xpack.nightshift.fieldRow.cancel', { defaultMessage: 'Cancel' });
