/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButtonEmpty, EuiButtonIcon, EuiText, EuiToolTip } from '@elastic/eui';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { i18n } from '@kbn/i18n';
import { useStableCallback } from '@kbn/react-hooks';
import { isReferenceValue } from '@kbn/workflows-yaml';
import { DataReferencePicker } from './data_reference_picker';
import { ReferenceCapableField } from './reference_capable_field';
import { ReferenceTextInput } from './reference_text_input';
import type { DataReferenceCatalog } from '../lib/build_data_reference_catalog';
import {
  formatDataReferenceToken,
  formatValueReferenceToken,
} from '../lib/build_data_reference_catalog';
import type { ReferenceForm } from '../lib/reference_value';
import {
  isContainerReference,
  lookupReferenceTypeLabel,
  parseWholeReference,
} from '../lib/reference_value';

/**
 * The "Data" side of a Fixed | Data switch: a text input, as in a text field, where each reference
 * is a chip and the text around it is typed in place. Typing `{` opens a list of references at the
 * caret; the picker button opens the searchable picker, whose pick replaces the whole value.
 * `form` is what a pick of the whole value writes (`text` → `{{ }}`, `value` → `${{ }}`); a
 * text-form reference in a value-form field is flagged and can be fixed in one click.
 */
export function ReferenceValueBox({
  catalog,
  value,
  form,
  onChange,
  isInvalid = false,
  onBlur,
  ariaLabel,
  keepTypeFor = 'any',
  onExpand,
  referenceOnly = false,
  onDraftErrorChange,
  'data-test-subj': dataTestSubj,
}: {
  readonly catalog: DataReferenceCatalog;
  readonly value: unknown;
  readonly form: ReferenceForm;
  readonly onChange: (next: string | undefined) => void;
  readonly isInvalid?: boolean;
  readonly onBlur?: () => void;
  readonly ariaLabel: string;
  /**
   * Which stored text-form references get the "Keep the type" nudge. `any` for numbers and
   * yes/no; `containers` for fields where one string is a valid value too (`index`), so only a
   * reference known to be a list or record is flagged.
   */
  readonly keepTypeFor?: 'any' | 'containers';
  /** When set, shows a control that opens the expanded field editor (reference tree + run data). */
  readonly onExpand?: () => void;
  /**
   * For a field whose value is not text (a number, a yes/no, a list): only a whole reference, or
   * nothing, is written. Any other text stays in the box as a draft, with an error, and the field
   * keeps its last valid value.
   */
  readonly referenceOnly?: boolean;
  /** Reports the error of a draft that is not written, and clears it once it is gone. */
  readonly onDraftErrorChange?: (error: string | undefined) => void;
  readonly 'data-test-subj': string;
}) {
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const pickButtonRef = useRef<HTMLButtonElement | null>(null);
  // The text a Fixed control kept is shown and edited like any other. What is not text (a number, a
  // yes/no, a list) has no text to show: the box is empty and the first edit replaces it.
  const [draft, setDraft] = useState<{ text: string; base: unknown } | undefined>();
  // A draft stands only for the value it was typed against: a write from elsewhere replaces it.
  const draftText = draft && draft.base === value ? draft.text : undefined;
  const text = draftText ?? (typeof value === 'string' ? value : '');
  // The input is one line: what spans several (a Liquid block) is shown as it is, and the expanded
  // editor, which keeps its lines, takes the edit.
  const isMultiline = text.includes('\n') && onExpand !== undefined;
  const whole = parseWholeReference(text);
  const typeLabel = whole ? lookupReferenceTypeLabel(catalog, whole.expression) : undefined;
  const needsKeepType =
    whole?.form === 'text' &&
    form === 'value' &&
    (keepTypeFor === 'any' || isContainerReference(whole.expression, typeLabel));

  const reportDraftError = useStableCallback((error: string | undefined) =>
    onDraftErrorChange?.(error)
  );
  const hasDraft = draftText !== undefined;
  useEffect(() => {
    reportDraftError(
      hasDraft
        ? i18n.translate('workflows.stepConfigPanel.referenceBox.mustBeReference', {
            defaultMessage: 'Must be a reference to data.',
          })
        : undefined
    );
  }, [hasDraft, reportDraftError]);
  useEffect(() => () => reportDraftError(undefined), [reportDraftError]);

  const handleTextChange = (next: string) => {
    if (referenceOnly && next !== '' && !isReferenceValue(next)) {
      setDraft({ text: next, base: value });
      return;
    }
    setDraft(undefined);
    onChange(next === '' ? undefined : next);
  };

  const closePicker = useCallback(() => {
    setIsPickerOpen(false);
    pickButtonRef.current?.focus();
  }, []);

  const handlePick = useStableCallback((token: string) => {
    const picked = parseWholeReference(token);
    setIsPickerOpen(false);
    if (!picked) {
      onChange(token);
      return;
    }
    onChange(
      form === 'value'
        ? formatValueReferenceToken(picked.expression)
        : formatDataReferenceToken(picked.expression)
    );
  });

  const pickLabel = i18n.translate('workflows.stepConfigPanel.referenceBox.pick', {
    defaultMessage: 'Pick data from an earlier step for {field}',
    values: { field: ariaLabel },
  });
  const clearLabel = i18n.translate('workflows.stepConfigPanel.referenceBox.clear', {
    defaultMessage: 'Clear data reference for {field}',
    values: { field: ariaLabel },
  });
  const expandLabel = i18n.translate('workflows.stepConfigPanel.referenceBox.expand', {
    defaultMessage: 'Open expanded editor for {field}',
    values: { field: ariaLabel },
  });

  const controls = (
    <span
      role="presentation"
      // Pressing a control must not take the focus from the input: it would blur first.
      onMouseDown={(event) => event.preventDefault()}
      css={{ display: 'inline-flex', alignItems: 'center' }}
    >
      {text !== '' ? (
        <EuiToolTip content={clearLabel} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="cross"
            size="xs"
            color="text"
            aria-label={clearLabel}
            onClick={() => onChange(undefined)}
            data-test-subj={`${dataTestSubj}-clear`}
          />
        </EuiToolTip>
      ) : null}
      <EuiToolTip content={pickLabel} disableScreenReaderOutput>
        <EuiButtonIcon
          buttonRef={pickButtonRef}
          iconType="tokenObject"
          size="xs"
          color={isPickerOpen ? 'primary' : 'text'}
          aria-label={pickLabel}
          aria-pressed={isPickerOpen}
          onClick={() => setIsPickerOpen((open) => !open)}
          data-test-subj={`${dataTestSubj}-pick`}
        />
      </EuiToolTip>
      {onExpand ? (
        <EuiToolTip content={expandLabel} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="fullScreen"
            size="xs"
            color="text"
            aria-label={expandLabel}
            onClick={onExpand}
            data-test-subj={`${dataTestSubj}-expand`}
          />
        </EuiToolTip>
      ) : null}
    </span>
  );

  return (
    <>
      <DataReferencePicker
        catalog={catalog}
        isOpen={isPickerOpen}
        onClose={closePicker}
        onInsert={handlePick}
        input={
          <ReferenceCapableField
            catalog={catalog}
            value={text}
            onChange={handleTextChange}
            openOnBrace
            valueFormWhenWhole={form === 'value'}
          >
            {(bind) => (
              <ReferenceTextInput
                bind={{ ...bind, appendControls: controls }}
                catalog={catalog}
                ariaLabel={ariaLabel}
                isInvalid={isInvalid}
                onBlur={() => onBlur?.()}
                onChange={bind.reportChange}
                testSubj={dataTestSubj}
                warnContainersInSentence={false}
                onEditRequest={isMultiline ? onExpand : undefined}
              />
            )}
          </ReferenceCapableField>
        }
      />
      {needsKeepType && whole ? (
        <EuiText size="xs" color="subdued" data-test-subj={`${dataTestSubj}-keepTypeHint`}>
          {i18n.translate('workflows.stepConfigPanel.referenceBox.keepTypeHint', {
            defaultMessage: 'Written as text, so this becomes a string.',
          })}{' '}
          <EuiButtonEmpty
            size="xs"
            flush="both"
            onClick={() => onChange(formatValueReferenceToken(whole.expression))}
            data-test-subj={`${dataTestSubj}-keepType`}
          >
            {i18n.translate('workflows.stepConfigPanel.referenceBox.keepType', {
              defaultMessage: 'Keep the type',
            })}
          </EuiButtonEmpty>
        </EuiText>
      ) : null}
    </>
  );
}
