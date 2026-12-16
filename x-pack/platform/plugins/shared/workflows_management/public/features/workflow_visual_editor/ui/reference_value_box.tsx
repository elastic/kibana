/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButtonEmpty, EuiButtonIcon, EuiText, EuiToolTip, useEuiTheme } from '@elastic/eui';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { i18n } from '@kbn/i18n';
import { useStableCallback } from '@kbn/react-hooks';
import { isReferenceValue } from '@kbn/workflows-yaml';
import { DataReferencePicker } from './data_reference_picker';
import { ReferenceCapableField } from './reference_capable_field';
import { ReferenceChip } from './reference_chip';
import { ReferenceTextInput } from './reference_text_input';
import {
  clearActiveDataReferenceInsertTarget,
  setActiveDataReferenceInsertTarget,
} from '../../../shared/lib/active_data_reference_insert_target';
import type { DataReferenceCatalog } from '../lib/build_data_reference_catalog';
import {
  formatDataReferenceToken,
  formatValueReferenceToken,
} from '../lib/build_data_reference_catalog';
import { scanReferenceSpans } from '../lib/reference_grammar';
import type { ReferenceForm } from '../lib/reference_value';
import {
  isContainerReference,
  lookupReferenceTypeLabel,
  parseWholeReference,
} from '../lib/reference_value';

/** A whole reference, or text with a reference in it (a trailing space, surrounding text). */
const containsReference = (value: unknown): boolean =>
  isReferenceValue(value) || (typeof value === 'string' && scanReferenceSpans(value).length > 0);

/**
 * The "Data" side of a Fixed | Data switch: one box holding a single reference chip that
 * stands for the whole value. `form` is what a pick writes (`text` → `{{ }}`, `value` →
 * `${{ }}`); a text-form reference in a value-form field is flagged and can be fixed in one click.
 * A value with text around its reference is not one chip: it is a text input, as in a text field.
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
  readonly 'data-test-subj': string;
}) {
  const { euiTheme } = useEuiTheme();
  const [isOpen, setIsOpen] = useState(false);
  // Set by the first edit of the text input, until it is left: whatever is typed meanwhile (a
  // reference with its closing braces deleted, or only one reference left) keeps the editor.
  const [isTyping, setIsTyping] = useState(false);
  const pickButtonRef = useRef<HTMLButtonElement | null>(null);

  const whole = parseWholeReference(value);
  // A typed value kept while the switch sits on Data is not a reference, so it isn't shown here.
  const hasValue = containsReference(value);
  const typeLabel = whole ? lookupReferenceTypeLabel(catalog, whole.expression) : undefined;
  const needsKeepType =
    whole?.form === 'text' &&
    form === 'value' &&
    (keepTypeFor === 'any' || isContainerReference(whole.expression, typeLabel));

  const closePicker = useCallback(() => {
    setIsOpen(false);
    pickButtonRef.current?.focus();
  }, []);

  const handleInsert = useStableCallback((token: string) => {
    const picked = parseWholeReference(token);
    setIsOpen(false);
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

  useEffect(() => () => clearActiveDataReferenceInsertTarget(handleInsert), [handleInsert]);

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

  const clearButton = (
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
  );

  const chipHint = !whole
    ? undefined
    : needsKeepType
      ? i18n.translate('workflows.stepConfigPanel.referenceBox.textFormHint', {
          defaultMessage: 'Written as text, so this becomes a string',
        })
      : whole.form === 'value'
        ? i18n.translate('workflows.stepConfigPanel.referenceBox.valueFormHint', {
            defaultMessage: 'Written as a value, so it keeps its type',
          })
        : i18n.translate('workflows.stepConfigPanel.referenceBox.textHint', {
            defaultMessage: 'Written as text',
          });

  const content = whole ? (
    <ReferenceChip
      expression={whole.expression}
      typeLabel={typeLabel}
      tone={needsKeepType ? 'warning' : 'neutral'}
      hint={chipHint}
      onClick={() => setIsOpen(true)}
      data-test-subj={`${dataTestSubj}-chip`}
    />
  ) : (
    <EuiText size="s" color="subdued">
      {i18n.translate('workflows.stepConfigPanel.referenceBox.placeholder', {
        defaultMessage: 'Select data from an earlier step',
      })}
    </EuiText>
  );

  // A Liquid tag, or text around a reference: a text input, with the controls of the box that make
  // sense there. A pick from the picker or the tree goes where the caret is, as in any text field.
  if (isTyping || (hasValue && !whole)) {
    return (
      <ReferenceCapableField
        catalog={catalog}
        value={typeof value === 'string' ? value : ''}
        onChange={(next) => {
          setIsTyping(true);
          onChange(next === '' ? undefined : next);
        }}
        onExpand={onExpand}
        openOnBrace
        valueFormWhenWhole={form === 'value'}
      >
        {(bind) => (
          <ReferenceTextInput
            bind={{
              ...bind,
              appendControls: (
                <>
                  {hasValue ? (
                    // Pressing it must not take the focus from the input: it would blur first.
                    <span role="presentation" onMouseDown={(event) => event.preventDefault()}>
                      {clearButton}
                    </span>
                  ) : null}
                  {bind.appendControls}
                </>
              ),
            }}
            catalog={catalog}
            ariaLabel={ariaLabel}
            isInvalid={isInvalid}
            onBlur={() => {
              setIsTyping(false);
              onBlur?.();
            }}
            onChange={bind.reportChange}
            testSubj={dataTestSubj}
            warnContainersInSentence={false}
          />
        )}
      </ReferenceCapableField>
    );
  }

  const box = (
    <div
      onFocusCapture={() => setActiveDataReferenceInsertTarget(handleInsert)}
      onBlur={onBlur}
      css={{
        display: 'flex',
        alignItems: 'center',
        gap: euiTheme.size.xs,
        minBlockSize: euiTheme.size.xl,
        paddingInline: euiTheme.size.s,
        boxSizing: 'border-box',
        borderRadius: euiTheme.border.radius.control,
        border: `${euiTheme.border.width.thin} solid ${
          isInvalid ? euiTheme.colors.borderStrongDanger : euiTheme.colors.borderBasePlain
        }`,
        backgroundColor: euiTheme.colors.backgroundBasePlain,
        '&:focus-within': { borderColor: euiTheme.colors.borderStrongPrimary },
      }}
      data-test-subj={dataTestSubj}
    >
      <div css={{ flex: '1 1 auto', minWidth: 0, display: 'flex', alignItems: 'center' }}>
        {content}
      </div>
      {hasValue ? clearButton : null}
      <EuiToolTip content={pickLabel} disableScreenReaderOutput>
        <EuiButtonIcon
          buttonRef={pickButtonRef}
          iconType="tokenObject"
          size="xs"
          color={isOpen ? 'primary' : 'text'}
          aria-label={pickLabel}
          aria-pressed={isOpen}
          onClick={() => setIsOpen((open) => !open)}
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
    </div>
  );

  return (
    <>
      <DataReferencePicker
        catalog={catalog}
        isOpen={isOpen}
        onClose={closePicker}
        onInsert={handleInsert}
        input={box}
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
