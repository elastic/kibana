/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFieldText, EuiIcon, useEuiTheme } from '@elastic/eui';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { monaco } from '@kbn/code-editor';
import { CodeEditor } from '@kbn/code-editor';
import { i18n } from '@kbn/i18n';
import { useStableCallback } from '@kbn/react-hooks';
import { workflowsEditorChromeOverrides } from '@kbn/workflows-ui';
import { createMonacoSelectionBridge } from './create_monaco_selection_bridge';
import { EsqlQueryMarkers } from './esql_query_markers';
import { monacoLanguageFor } from './monaco_language';
import { ReferenceCapableField } from './reference_capable_field';
import { ContainerInSentenceCallout } from './reference_container_callout';
import { ReferenceTextInput } from './reference_text_input';
import { useStepFormReadOnly } from './step_form_read_only_context';
import { caretAfterChange, typedCharacter, useReferenceEditor } from './use_reference_editor';
import type { buildDataReferenceCatalog } from '../lib/build_data_reference_catalog';
import { insertTokenAsJsonText } from '../lib/reference_tokens';
import { parseJsonDraft } from '../lib/reference_value';
import { type StepFormField } from '../lib/step_form_schema';

const CODE_EDITOR_HEIGHT = 160;

/** Flatten newlines / runs of whitespace for single-line Inputs display only. */
const collapseWhitespaceForDisplay = (text: string): string => text.replace(/\s+/g, ' ');

const canonicalJson = (text: string): string | undefined => {
  try {
    return JSON.stringify(JSON.parse(text));
  } catch {
    return undefined;
  }
};

/**
 * The one line an Inputs field shows. JSON is shown compact, which leaves the strings in it as
 * they are; any other text has its whitespace collapsed.
 */
const displayText = (text: string, isJson: boolean): string =>
  (isJson ? canonicalJson(text) : undefined) ?? collapseWhitespaceForDisplay(text);

/**
 * Whether the shown text, written back, still says what `text` says. JSON may lose the
 * whitespace between its tokens, but not inside a string.
 */
const survivesCollapse = (text: string, isJson: boolean): boolean => {
  const shown = displayText(text, isJson);
  if (shown === text) return true;
  if (!isJson) return false;
  const original = canonicalJson(text);
  return original !== undefined && original === canonicalJson(shown);
};

/**
 * Templatable code-shaped Inputs field. Inline UI is always a single-line
 * `EuiFieldText` (whitespace-collapsed for display); multi-line editing is the
 * expand sub-flyout. ES|QL keeps its specialized Monaco editor.
 * JSON fields still round-trip through parse; invalid drafts stay local.
 */
export function CodeField({
  field,
  value,
  catalog,
  onChange,
  testSubj,
  isInvalid,
  onBlur,
  onDraftErrorChange,
  onExpand,
  fixedOnly = false,
}: {
  field: StepFormField;
  value: unknown;
  catalog: ReturnType<typeof buildDataReferenceCatalog>;
  onChange: (value: unknown) => void;
  testSubj: string;
  isInvalid: boolean;
  onBlur: () => void;
  onDraftErrorChange: (error: string | undefined) => void;
  onExpand?: () => void;
  /** The engine reads this value exactly as typed: no picker, no references. */
  fixedOnly?: boolean;
}) {
  const { euiTheme } = useEuiTheme();
  const readOnly = useStepFormReadOnly();
  const isJson = field.language === 'json';
  const isEsql = field.language === 'esql';
  const isJsonLiquid = field.language === 'json-liquid';
  // These keep their text exactly as typed, in an inline Monaco editor.
  const usesInlineMonaco = isEsql || isJsonLiquid;
  const controlPaddingPx = parseInt(String(euiTheme.size.m), 10);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const [editorHeight, setEditorHeight] = useState(CODE_EDITOR_HEIGHT);
  const [esqlEditor, setEsqlEditor] = useState<monaco.editor.IStandaloneCodeEditor | null>(null);

  const external = useMemo(() => {
    if (value === undefined || value === null) return '';
    if ((isJson || isJsonLiquid) && typeof value !== 'string')
      return JSON.stringify(value, null, 2);
    return String(value);
  }, [value, isJson, isJsonLiquid]);

  // What this field last wrote to the parent, which echoes it back: an echo is the user's own
  // text, not a change from outside.
  const writtenRef = useRef<string | undefined>(undefined);
  const isEcho = useCallback(
    (text: string): boolean =>
      writtenRef.current !== undefined &&
      (isJson ? (canonicalJson(text) ?? JSON.stringify(text)) : text) === writtenRef.current,
    [isJson]
  );

  // Inline Inputs show a whitespace-collapsed string. Where writing that back would change the
  // value (a multi-line text, a JSON string that is not JSON), the field is a preview that
  // opens the expanded editor instead, so no edit rewrites what the user did not touch. Text the
  // user typed here is not such a value, even when it has runs of spaces: it is shown as typed.
  const editsInExpanded = useMemo(
    () =>
      !usesInlineMonaco &&
      onExpand !== undefined &&
      !survivesCollapse(external, isJson) &&
      !isEcho(external),
    [usesInlineMonaco, onExpand, external, isJson, isEcho]
  );
  const [draft, setDraft] = useState(() =>
    usesInlineMonaco ? external : displayText(external, isJson)
  );

  // The parent hands a new `onDraftErrorChange` on every render; only a new value resets the draft.
  const clearDraftError = useStableCallback(() => onDraftErrorChange(undefined));
  useEffect(() => {
    // The parent echoes what was typed back, JSON re-formatted: keep what the user typed. Any
    // other value comes from outside, and what the field wrote before no longer stands: when the
    // text comes back to it, that is a change too.
    const echo = !usesInlineMonaco && isEcho(external);
    if (!echo) writtenRef.current = undefined;
    setDraft((typed) => {
      if (usesInlineMonaco) return external;
      return echo ? typed : displayText(external, isJson);
    });
    clearDraftError();
  }, [external, usesInlineMonaco, isJson, isEcho, clearDraftError]);

  const {
    chipCss,
    captureEditor,
    warning: containerWarning,
    dismissWarning,
  } = useReferenceEditor({
    // Only the inline Monaco editors draw chips here; the other inputs bring their own.
    text: usesInlineMonaco ? draft : '',
    catalog,
    warnContainersInSentence: isJsonLiquid,
  });

  useEffect(() => {
    if (!usesInlineMonaco) return;
    const shell = shellRef.current;
    if (!shell || typeof ResizeObserver === 'undefined') return;
    const syncHeight = () => {
      setEditorHeight(Math.max(CODE_EDITOR_HEIGHT, Math.floor(shell.clientHeight)));
    };
    syncHeight();
    const observer = new ResizeObserver(syncHeight);
    observer.observe(shell);
    return () => observer.disconnect();
  }, [usesInlineMonaco]);

  const jsonParseError = i18n.translate('workflows.stepConfigPanel.validation.mustBeJson', {
    defaultMessage: 'Must be valid JSON',
  });

  const applyDraft = useCallback(
    (text: string) => {
      setDraft(text);
      if (!isJson) {
        writtenRef.current = text;
        onDraftErrorChange(undefined);
        onChange(text);
        return;
      }
      if (text.trim() === '') {
        onDraftErrorChange(undefined);
        onChange(undefined);
        return;
      }
      const parsed = parseJsonDraft(text);
      if (!parsed.ok) {
        // Keep the last valid value in the fragment; surface draft error for FormRow.
        onDraftErrorChange(jsonParseError);
        return;
      }
      writtenRef.current = JSON.stringify(parsed.value);
      onChange(parsed.value);
      onDraftErrorChange(undefined);
    },
    [isJson, jsonParseError, onChange, onDraftErrorChange]
  );

  // A preview has no editor, so only the picker writes here, and it appends to the shown text:
  // append to the original instead of to its collapsed copy.
  const appendToOriginal = useCallback(
    (next: string) => {
      if (!next.startsWith(draft)) return;
      applyDraft(external + next.slice(draft.length));
      // The picker wrote this, not the user typing here: the text stays a preview.
      writtenRef.current = undefined;
    },
    [applyDraft, draft, external]
  );

  // ES|QL keeps its specialized editor, with no single-line collapse.
  if (usesInlineMonaco) {
    return (
      <ReferenceCapableField
        catalog={catalog}
        value={draft}
        onChange={applyDraft}
        onExpand={onExpand}
        anchorAtCaret
        valueFormWhenWhole={field.valueFormWhenWhole}
      >
        {({ teachingPlaceholder, appendControls, reportChange, registerSelection }) => (
          <>
            <div
              ref={shellRef}
              onBlur={onBlur}
              css={{
                position: 'relative',
                height: CODE_EDITOR_HEIGHT,
                minHeight: CODE_EDITOR_HEIGHT,
                resize: 'vertical',
                overflow: 'hidden',
                border: `${euiTheme.border.width.thin} solid ${
                  isInvalid ? euiTheme.colors.borderStrongDanger : euiTheme.colors.borderBasePlain
                }`,
                borderRadius: euiTheme.border.radius.small,
                background: euiTheme.colors.backgroundBaseSubdued,
                boxSizing: 'border-box',
                // Keeps the text clear of the Insert data control pinned in the top right corner.
                paddingRight: euiTheme.size.xxl,
                ...chipCss,
              }}
              data-test-subj={testSubj}
              data-language={field.language}
              aria-invalid={isInvalid}
            >
              <div
                css={{
                  position: 'absolute',
                  top: euiTheme.size.m,
                  right: euiTheme.size.m,
                  zIndex: 2,
                }}
              >
                {appendControls}
              </div>
              <CodeEditor
                languageId={monacoLanguageFor(field.language)}
                chromeOverrides={workflowsEditorChromeOverrides}
                value={draft}
                onChange={(text, event) =>
                  reportChange(text, caretAfterChange(text, event), typedCharacter(event))
                }
                height={editorHeight}
                aria-label={field.label}
                placeholder={draft.length === 0 ? teachingPlaceholder : undefined}
                editorDidMount={(editor) => {
                  registerSelection(
                    createMonacoSelectionBridge(editor, () => editor.getValue().length)
                  );
                  captureEditor(editor);
                  if (isEsql) setEsqlEditor(editor);
                }}
                options={{
                  readOnly,
                  // The field around the editor inserts a dropped reference itself: Monaco would insert it again.
                  dropIntoEditor: { enabled: false },
                  automaticLayout: true,
                  fontSize: 12,
                  minimap: { enabled: false },
                  lineNumbers: 'off',
                  lineNumbersMinChars: 0,
                  glyphMargin: false,
                  folding: false,
                  padding: { top: controlPaddingPx, bottom: controlPaddingPx },
                  lineDecorationsWidth: controlPaddingPx,
                  scrollBeyondLastLine: false,
                  wordWrap: 'on',
                  scrollbar: { vertical: 'auto', horizontal: 'hidden' },
                  // Typed braces are the picker's `{{` trigger: auto-closing would leave a stray `}}`.
                  ...(isJsonLiquid
                    ? {
                        autoClosingBrackets: 'never',
                        autoClosingQuotes: 'never',
                        autoSurround: 'never',
                      }
                    : {}),
                }}
              />
              {esqlEditor ? <EsqlQueryMarkers editor={esqlEditor} text={draft} /> : null}
            </div>
            {containerWarning ? (
              <ContainerInSentenceCallout
                token={containerWarning}
                onFix={() => applyDraft(insertTokenAsJsonText(draft, containerWarning))}
                onDismiss={dismissWarning}
                testSubj={testSubj}
              />
            ) : null}
          </>
        )}
      </ReferenceCapableField>
    );
  }

  if (fixedOnly) {
    return (
      <EuiFieldText
        compressed
        fullWidth
        isInvalid={isInvalid}
        value={draft}
        readOnly={editsInExpanded}
        onChange={(e) => applyDraft(e.target.value)}
        onClick={editsInExpanded ? onExpand : undefined}
        onKeyDown={(e) => {
          if (editsInExpanded && e.key === 'Enter') onExpand?.();
        }}
        onBlur={onBlur}
        append={<EuiIcon type="lock" aria-hidden />}
        data-test-subj={testSubj}
        data-language={field.language}
      />
    );
  }

  return (
    <ReferenceCapableField
      catalog={catalog}
      value={draft}
      onChange={editsInExpanded ? appendToOriginal : applyDraft}
      onExpand={onExpand}
      openOnBrace={field.language === 'plaintext'}
      valueFormWhenWhole={field.valueFormWhenWhole}
      jsonText={isJson}
    >
      {(bind) => (
        <ReferenceTextInput
          bind={bind}
          catalog={catalog}
          ariaLabel={field.label}
          isInvalid={isInvalid}
          onBlur={onBlur}
          onChange={bind.reportChange}
          testSubj={testSubj}
          warnContainersInSentence={field.language === 'plaintext'}
          language={field.language}
          onEditRequest={editsInExpanded ? onExpand : undefined}
        />
      )}
    </ReferenceCapableField>
  );
}
