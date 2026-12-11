/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormErrorText,
  EuiFormLabel,
  EuiText,
  EuiTitle,
  EuiToolTip,
  transparentize,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CodeEditor } from '@kbn/code-editor';
import type { monaco } from '@kbn/code-editor';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { workflowsEditorChromeOverrides } from '@kbn/workflows-ui';
import { createMonacoSelectionBridge } from './create_monaco_selection_bridge';
import type { DataReferenceRunControls } from './data_reference_catalog_tree';
import { DataReferenceCatalogTree } from './data_reference_catalog_tree';
import { monacoLanguageFor } from './monaco_language';
import { ReferenceCapableField } from './reference_capable_field';
import type { ReferenceSelectionBridge } from './reference_capable_field';
import { ContainerInSentenceCallout } from './reference_container_callout';
import { useStepFormReadOnly } from './step_form_read_only_context';
import { caretAfterChange, typedCharacter, useReferenceEditor } from './use_reference_editor';
import type { DataReferenceCatalog } from '../lib/build_data_reference_catalog';
import { insertTokenAsJsonText } from '../lib/reference_tokens';
import { referenceInsertion } from '../lib/reference_value';
import type { StepFieldLanguage } from '../lib/step_form_schema';

type Editor = monaco.editor.IStandaloneCodeEditor;

export interface FieldEditorSubFlyoutProps {
  readonly fieldLabel: string;
  readonly value: string;
  readonly onChange: (next: string) => void;
  readonly catalog: DataReferenceCatalog;
  /** Run controls and data for the step rows of the reference tree; omit to hide them. */
  readonly runControls?: DataReferenceRunControls;
  /** Monaco language when using the code editor; omit for plain text. */
  readonly language?: StepFieldLanguage;
  /** A pick that fills the whole editor is inserted as a value (`${{ }}`); see `ReferenceCapableField`. */
  readonly valueFormWhenWhole?: boolean;
  /** Why the draft is not written to the step, when it is not. */
  readonly error?: string;
  /** Close this panel only (Back / Escape / history pop). */
  readonly onBack: () => void;
  /** Says where Back goes when it is not to the step form. */
  readonly backLabel?: string;
  /** Close the whole step-config stack (header ✕). */
  readonly onCloseStack: () => void;
  /** A shortcut to the editor of a neighbouring part of the same step, beside Back. */
  readonly siblingAction?: {
    readonly label: string;
    readonly onClick: () => void;
    readonly isDisabled?: boolean;
  };
}

const VALUE_LABEL = i18n.translate('workflows.fieldEditorSubFlyout.valueLabel', {
  defaultMessage: 'Value',
});

const EDITOR_OPTIONS: monaco.editor.IStandaloneEditorConstructionOptions = {
  automaticLayout: true,
  fontSize: 13,
  minimap: { enabled: false },
  lineNumbers: 'off',
  lineNumbersMinChars: 0,
  glyphMargin: false,
  folding: false,
  lineDecorationsWidth: 0,
  scrollBeyondLastLine: false,
  wordWrap: 'on',
  renderLineHighlight: 'none',
  overviewRulerLanes: 0,
  scrollbar: { vertical: 'auto', horizontal: 'hidden' },
  quickSuggestions: false,
  suggestOnTriggerCharacters: false,
  // Typed braces and quotes are plain text here: auto-closing `{` into `{}` would also hide
  // the trigger the picker listens for.
  autoClosingBrackets: 'never',
  autoClosingQuotes: 'never',
  autoSurround: 'never',
  formatOnType: false,
  formatOnPaste: false,
  // Drops from the reference tree are inserted by the pane (exact position, once); Monaco's
  // own drop handling would insert a second copy.
  dropIntoEditor: { enabled: false },
};

/**
 * Expanded field editor stacked inside the canvas-bounded step panel.
 * Live write-through to the step working state — no save/cancel of its own.
 */
export function FieldEditorSubFlyout({
  fieldLabel,
  value,
  onChange,
  catalog,
  runControls,
  language,
  valueFormWhenWhole = false,
  error,
  onBack,
  backLabel,
  onCloseStack,
  siblingAction,
}: FieldEditorSubFlyoutProps) {
  const { euiTheme } = useEuiTheme();
  const readOnly = useStepFormReadOnly();
  const titleId = useGeneratedHtmlId({ prefix: 'workflowFieldEditorTitle' });
  const valueLabelId = useGeneratedHtmlId({ prefix: 'workflowFieldEditorValue' });
  const [draft, setDraft] = useState(value);
  const [isDragOver, setIsDragOver] = useState(false);
  const isDragOverRef = useRef(false);
  const bridgeRef = useRef<ReferenceSelectionBridge | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const dragOverCaretRafRef = useRef<number | null>(null);
  const dragOverPointerRef = useRef({ x: 0, y: 0 });
  const editorFocusedForDragRef = useRef(false);

  // `{` is syntax in JSON and KQL, so only free text gets the `{` trigger and the "list inside a
  // sentence" warning (same rule as the inline fields).
  const isFreeText = language === undefined || language === 'plaintext';
  const isJson = language === 'json';
  const { chipCss, editor, captureEditor, warning, dismissWarning } = useReferenceEditor({
    text: draft,
    catalog,
    warnContainersInSentence: isFreeText || language === 'json-liquid',
    quotedStringsAreValues: language === 'json',
  });

  // Same kbd chip style as the inline data-reference picker footer.
  const keyChipCss = {
    display: 'inline-block' as const,
    padding: `0 ${euiTheme.size.xs}`,
    borderRadius: euiTheme.border.radius.small,
    border: `${euiTheme.border.width.thin} solid ${transparentize(
      euiTheme.colors.textParagraph,
      0.2
    )}`,
    backgroundColor: euiTheme.colors.backgroundBaseSubdued,
    fontFamily: euiTheme.font.familyCode,
    fontSize: 'inherit',
    fontWeight: euiTheme.font.weight.medium,
  };

  // Sync when the parent field value changes from outside (not every keystroke
  // source — parent should push the same string we already wrote).
  useEffect(() => {
    setDraft((prev) => (prev === value ? prev : value));
  }, [value]);

  const applyDraft = useCallback(
    (next: string) => {
      setDraft(next);
      onChange(next);
    },
    [onChange]
  );

  // Reference tree click-to-insert: at the editor's caret, as an undoable edit.
  const insertAtCaret = useCallback(
    (picked: string) => {
      if (readOnly) return;
      const bridge = bridgeRef.current;
      const current = draftRef.current;
      if (!bridge) {
        const { token, from, to } = referenceInsertion(
          picked,
          current,
          current.length,
          current.length,
          valueFormWhenWhole,
          isJson
        );
        applyDraft(`${current.slice(0, from)}${token}${current.slice(to)}`);
        return;
      }
      const caret = bridge.getCaret();
      const { token, from, to } = referenceInsertion(
        picked,
        current,
        caret,
        caret,
        valueFormWhenWhole,
        isJson
      );
      bridge.replaceText?.(from, to, token);
    },
    [applyDraft, isJson, readOnly, valueFormWhenWhole]
  );

  const handleEditorMount = useCallback(
    (mounted: Editor, registerSelection: (bridge: ReferenceSelectionBridge) => void) => {
      const bridge = createMonacoSelectionBridge(mounted, () => draftRef.current.length);
      bridgeRef.current = bridge;
      registerSelection(bridge);
      captureEditor(mounted);
      // Open focused, with the caret at the end.
      bridge.setCaret(draftRef.current.length);
    },
    [captureEditor]
  );

  const offsetAtPointer = useCallback(
    (clientX: number, clientY: number): number | undefined => {
      const position = editor?.getTargetAtClientPoint(clientX, clientY)?.position;
      const model = editor?.getModel();
      return position && model ? model.getOffsetAt(position) : undefined;
    },
    [editor]
  );

  const cancelDragFrame = () => {
    if (dragOverCaretRafRef.current != null) {
      window.cancelAnimationFrame(dragOverCaretRafRef.current);
      dragOverCaretRafRef.current = null;
    }
  };

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onBack();
        return;
      }

      // The editor owns Cmd/Ctrl+Z (and redo) through its own undo stack; keep those keys
      // inside it — never the canvas / YAML.
      const mod = e.metaKey || e.ctrlKey;
      if (mod && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
        e.stopPropagation();
      }
    },
    [onBack]
  );

  const editorBoxCss = {
    position: 'absolute',
    inset: 0,
    boxSizing: 'border-box',
    overflow: 'hidden',
    // Keeps the text clear of the Insert data control pinned in the top right corner.
    paddingRight: euiTheme.size.xxl,
    cursor: isDragOver ? 'text' : undefined,
    border: `${euiTheme.border.width.thin} solid ${
      isDragOver ? euiTheme.colors.borderStrongPrimary : euiTheme.colors.borderBasePlain
    }`,
    borderRadius: euiTheme.border.radius.small,
    background: euiTheme.colors.backgroundBaseSubdued,
    ...chipCss,
  } as const;
  const editorPaddingPx = parseInt(String(euiTheme.size.m), 10) || 12;

  const closeStackLabel = i18n.translate('workflows.fieldEditorSubFlyout.closeStack', {
    defaultMessage: 'Close',
  });

  return (
    <div role="presentation" onKeyDown={handleKeyDown} css={{ display: 'contents' }}>
      <div
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        aria-label={fieldLabel}
        data-test-subj="workflowFieldEditorSubFlyout"
        css={{
          display: 'flex',
          flexDirection: 'column',
          height: '100%',
          minHeight: 0,
          background: euiTheme.colors.backgroundBasePlain,
        }}
      >
        <div
          css={{
            flex: '0 0 auto',
            borderBottom: `${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBaseSubdued}`,
            padding: euiTheme.size.m,
            display: 'flex',
            flexDirection: 'column',
            gap: euiTheme.size.s,
          }}
        >
          <EuiFlexGroup
            gutterSize="s"
            alignItems="center"
            justifyContent="spaceBetween"
            responsive={false}
          >
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="s"
                flush="left"
                color="text"
                iconType="undo"
                onClick={onBack}
                data-test-subj="workflowFieldEditorSubFlyoutBack"
              >
                {backLabel ??
                  i18n.translate('workflows.fieldEditorSubFlyout.back', {
                    defaultMessage: 'Back',
                  })}
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow />
            {siblingAction ? (
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  size="s"
                  iconType="fullScreen"
                  iconSide="right"
                  isDisabled={siblingAction.isDisabled}
                  onClick={siblingAction.onClick}
                  data-test-subj="workflowFieldEditorSubFlyoutSibling"
                >
                  {siblingAction.label}
                </EuiButtonEmpty>
              </EuiFlexItem>
            ) : null}
            <EuiFlexItem grow={false}>
              <EuiToolTip content={closeStackLabel} disableScreenReaderOutput>
                <EuiButtonIcon
                  iconType="cross"
                  color="text"
                  aria-label={closeStackLabel}
                  onClick={onCloseStack}
                  data-test-subj="workflowFieldEditorSubFlyoutClose"
                />
              </EuiToolTip>
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiTitle size="xs">
            <h4 id={titleId} data-test-subj="workflowFieldEditorSubFlyoutTitle">
              {fieldLabel}
            </h4>
          </EuiTitle>
        </div>

        <div
          css={{
            flex: '1 1 auto',
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          <div
            css={{
              flex: '1 1 auto',
              minHeight: 0,
              display: 'flex',
              flexDirection: 'row',
              height: '100%',
            }}
          >
            {readOnly ? null : (
              <DataReferenceCatalogTree
                catalog={catalog}
                onInsert={insertAtCaret}
                {...runControls}
              />
            )}

            <div
              data-test-subj="workflowFieldEditorSubFlyoutEditorPane"
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
                // Avoid setState on every dragover — continuous re-renders make
                // the custom drag ghost stutter while crossing into the editor.
                if (!isDragOverRef.current) {
                  isDragOverRef.current = true;
                  setIsDragOver(true);
                }
                if (!editor) return;
                dragOverPointerRef.current = { x: e.clientX, y: e.clientY };
                if (dragOverCaretRafRef.current != null) return;
                dragOverCaretRafRef.current = window.requestAnimationFrame(() => {
                  dragOverCaretRafRef.current = null;
                  const { x, y } = dragOverPointerRef.current;
                  const offset = offsetAtPointer(x, y);
                  if (offset === undefined) return;
                  if (!editorFocusedForDragRef.current) {
                    editorFocusedForDragRef.current = true;
                    editor.focus();
                  }
                  bridgeRef.current?.setCaret(offset);
                });
              }}
              onDragLeave={(e) => {
                // Ignore leave events that stay within the pane.
                if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                isDragOverRef.current = false;
                editorFocusedForDragRef.current = false;
                cancelDragFrame();
                setIsDragOver(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                isDragOverRef.current = false;
                editorFocusedForDragRef.current = false;
                cancelDragFrame();
                setIsDragOver(false);
                const token = e.dataTransfer.getData('text/plain');
                if (!token || readOnly) return;
                const offset = offsetAtPointer(e.clientX, e.clientY);
                if (offset === undefined) {
                  insertAtCaret(token);
                  return;
                }
                const insertion = referenceInsertion(
                  token,
                  draftRef.current,
                  offset,
                  offset,
                  valueFormWhenWhole,
                  isJson
                );
                bridgeRef.current?.replaceText?.(insertion.from, insertion.to, insertion.token);
              }}
              css={{
                flex: '1 1 auto',
                minWidth: 0,
                minHeight: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: euiTheme.size.s,
                padding: euiTheme.size.m,
                // Prefer a text caret over the default DnD pointer while hovering
                // the editor — reinforces the insertion-point affordance.
                cursor: isDragOver ? 'text' : undefined,
                // Room for a third pane (last-run execution data) later, without reflowing the
                // tree + editor.
              }}
            >
              <div
                css={{
                  flex: '0 0 auto',
                  display: 'flex',
                  alignItems: 'baseline',
                  gap: euiTheme.size.s,
                  flexWrap: 'wrap',
                }}
              >
                <EuiFormLabel
                  id={valueLabelId}
                  data-test-subj="workflowFieldEditorSubFlyoutValueLabel"
                >
                  {VALUE_LABEL}
                </EuiFormLabel>
                <EuiText
                  size="xs"
                  color="subdued"
                  data-test-subj="workflowFieldEditorSubFlyoutValueDescription"
                  css={{ '& kbd': keyChipCss }}
                >
                  {isFreeText ? (
                    <FormattedMessage
                      id="workflows.fieldEditorSubFlyout.valueDescription"
                      defaultMessage="Drag a reference in, or type {brace} / {braces}"
                      values={{
                        brace: <kbd>{'{'}</kbd>,
                        braces: <kbd>{'{{'}</kbd>,
                      }}
                    />
                  ) : (
                    <FormattedMessage
                      id="workflows.fieldEditorSubFlyout.valueDescriptionBraces"
                      defaultMessage="Drag a reference in, or type {braces}"
                      values={{ braces: <kbd>{'{{'}</kbd> }}
                    />
                  )}
                </EuiText>
              </div>

              <div
                css={{
                  flex: '1 1 auto',
                  minHeight: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  // Stretch ReferenceCapableField / DataReferencePicker fill wrapper.
                  '& > *': {
                    flex: '1 1 auto',
                    minHeight: 0,
                    height: '100%',
                  },
                }}
              >
                <ReferenceCapableField
                  catalog={catalog}
                  value={draft}
                  onChange={applyDraft}
                  fillHeight
                  anchorAtCaret
                  openOnBrace={isFreeText}
                  valueFormWhenWhole={valueFormWhenWhole}
                  jsonText={isJson}
                >
                  {({ appendControls, reportChange, registerSelection, teachingPlaceholder }) => (
                    <div
                      css={{
                        flex: '1 1 auto',
                        minHeight: 0,
                        height: '100%',
                        width: '100%',
                        position: 'relative',
                      }}
                    >
                      <div
                        css={{
                          position: 'absolute',
                          top: euiTheme.size.s,
                          right: euiTheme.size.s,
                          zIndex: 2,
                        }}
                      >
                        {appendControls}
                      </div>
                      <div css={editorBoxCss}>
                        <CodeEditor
                          languageId={monacoLanguageFor(language)}
                          chromeOverrides={workflowsEditorChromeOverrides}
                          // Transparent so the box (border, background) shows through.
                          transparentBackground
                          value={draft}
                          onChange={(text, event) => {
                            reportChange(
                              text,
                              caretAfterChange(text, event),
                              typedCharacter(event)
                            );
                          }}
                          height="100%"
                          aria-label={fieldLabel}
                          dataTestSubj="workflowFieldEditorSubFlyoutTextarea"
                          placeholder={draft.length === 0 ? teachingPlaceholder : undefined}
                          editorDidMount={(mounted) =>
                            handleEditorMount(mounted, registerSelection)
                          }
                          options={{
                            ...EDITOR_OPTIONS,
                            readOnly,
                            padding: { top: editorPaddingPx, bottom: editorPaddingPx },
                            lineDecorationsWidth: editorPaddingPx,
                          }}
                        />
                      </div>
                    </div>
                  )}
                </ReferenceCapableField>
              </div>
              {error ? (
                <EuiFormErrorText data-test-subj="workflowFieldEditorSubFlyoutError">
                  {error}
                </EuiFormErrorText>
              ) : null}
              {warning ? (
                <div css={{ flex: '0 0 auto' }}>
                  <ContainerInSentenceCallout
                    token={warning}
                    onFix={() => applyDraft(insertTokenAsJsonText(draft, warning))}
                    onDismiss={dismissWarning}
                    testSubj="workflowFieldEditorSubFlyout"
                  />
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
