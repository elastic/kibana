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
  EuiCallOut,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { i18n } from '@kbn/i18n';
import type { PageUi } from '@kbn/workflows/spec/schema/triggers/page_trigger_schema';
import { PageUiSchema } from '@kbn/workflows/spec/schema/triggers/page_trigger_schema';
import { WorkflowForm } from '@kbn/workflows-ui';
import { MessageWithReferences } from './message_with_references';
import {
  definitionToForm,
  type FormDefinition,
  formToDefinition,
  type SchemaPropertyField,
  SchemaPropertyList,
} from '../../../shared/ui/schema_property_builder';

export interface FormEditorSubFlyoutProps {
  readonly title: string;
  /** The `schema` / `inputs` the form is drawn from, and its layout hints, as they stand in the step. */
  readonly schema: unknown;
  readonly ui: unknown;
  /** What the person reads above the questions: the step message, or the page title and description. */
  readonly intro?: React.ReactNode;
  /** Note under the preview: where the form is shown in a simpler way than here. */
  readonly previewNote?: string;
  /** Under the preview panel, where a page shows what its author cannot change. */
  readonly previewFooter?: React.ReactNode;
  readonly readOnly?: boolean;
  /** Every edit, as the two documents to write. */
  readonly onChange: (definition: FormDefinition) => void;
  /** Close this panel only. */
  readonly onBack: () => void;
  /** Close the whole step-config stack. */
  readonly onCloseStack: () => void;
  /** Leaves the form editor for the YAML of the same step; the note under the questions links to it when given. */
  readonly onEditAsYaml?: () => void;
}

const asUi = (ui: unknown): Record<string, unknown> | undefined =>
  typeof ui === 'object' && ui !== null && !Array.isArray(ui)
    ? (ui as Record<string, unknown>)
    : undefined;

const toPreviewUi = (ui: FormDefinition['ui']): PageUi | undefined => {
  const parsed = PageUiSchema.safeParse(ui);
  return parsed.success ? parsed.data : undefined;
};

/**
 * Expanded form editor stacked inside the canvas-bounded config panel: the questions on the left, the
 * form as the person will see it on the right. Edits are written straight to the step, as in the
 * field editor, so there is no save of its own.
 */
export const FormEditorSubFlyout = ({
  title,
  schema,
  ui,
  intro,
  previewNote,
  previewFooter,
  readOnly = false,
  onChange,
  onBack,
  onCloseStack,
  onEditAsYaml,
}: FormEditorSubFlyoutProps) => {
  const { euiTheme } = useEuiTheme();
  const titleId = useGeneratedHtmlId({ prefix: 'workflowFormEditorTitle' });
  const [fields, setFields] = useState<SchemaPropertyField[]>(() => {
    const initial = definitionToForm(schema, ui);
    return initial === 'unsupported' ? [] : initial;
  });
  const [previewData, setPreviewData] = useState<Record<string, unknown>>({});
  // The step's `ui` as it was last written: what a write keeps of it (an order, the submit text).
  const uiRef = useRef(ui);
  uiRef.current = ui;

  const definition = useMemo(() => formToDefinition(fields, asUi(uiRef.current)), [fields]);
  const previewUi = useMemo(() => toPreviewUi(definition.ui), [definition.ui]);

  const handleFieldsChange = useCallback(
    (next: readonly SchemaPropertyField[]) => {
      setFields([...next]);
      onChange(formToDefinition(next, asUi(uiRef.current)));
    },
    [onChange]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onBack();
    },
    [onBack]
  );

  const closeLabel = i18n.translate('workflows.formEditor.close', { defaultMessage: 'Close' });
  const paneCss = {
    flex: '1 1 0',
    minWidth: 0,
    minHeight: 0,
    overflowY: 'auto',
    padding: euiTheme.size.m,
  } as const;

  return (
    <div role="presentation" onKeyDown={handleKeyDown} css={{ display: 'contents' }}>
      <div
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        data-test-subj="workflowFormEditorSubFlyout"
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
                data-test-subj="workflowFormEditorSubFlyoutBack"
              >
                {i18n.translate('workflows.formEditor.back', { defaultMessage: 'Back' })}
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow />
            {readOnly ? null : (
              <EuiFlexItem grow={false}>
                <EuiButton
                  size="s"
                  fill
                  onClick={onBack}
                  data-test-subj="workflowFormEditorSubFlyoutDone"
                >
                  {i18n.translate('workflows.formEditor.done', { defaultMessage: 'Done' })}
                </EuiButton>
              </EuiFlexItem>
            )}
            <EuiFlexItem grow={false}>
              <EuiToolTip content={closeLabel} disableScreenReaderOutput>
                <EuiButtonIcon
                  iconType="cross"
                  color="text"
                  aria-label={closeLabel}
                  onClick={onCloseStack}
                  data-test-subj="workflowFormEditorSubFlyoutClose"
                />
              </EuiToolTip>
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiTitle size="xs">
            <h4 id={titleId}>{title}</h4>
          </EuiTitle>
        </div>

        <div css={{ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'row' }}>
          <div
            css={{
              ...paneCss,
              borderRight: `${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBaseSubdued}`,
            }}
            data-test-subj="workflowFormEditorBuilder"
          >
            <SchemaPropertyList
              mode="form"
              properties={fields}
              onChange={handleFieldsChange}
              readOnly={readOnly}
              dataTestSubjPrefix="workflowFormQuestion"
              emptyTitle={i18n.translate('workflows.formEditor.emptyTitle', {
                defaultMessage: 'No questions yet',
              })}
              emptyBody={i18n.translate('workflows.formEditor.emptyBody', {
                defaultMessage:
                  'Add the questions the person answers. Without any, they only see the message and a button.',
              })}
              addButtonLabel={i18n.translate('workflows.formEditor.addQuestion', {
                defaultMessage: 'Add question',
              })}
            />
            {readOnly ? null : (
              <>
                <EuiSpacer size="s" />
                <EuiText size="xs" color="subdued" data-test-subj="workflowFormEditorYamlNote">
                  {i18n.translate('workflows.formEditor.yamlNote', {
                    defaultMessage: 'Changes are written to the workflow YAML as you type.',
                  })}
                  {onEditAsYaml ? (
                    <>
                      {' '}
                      <EuiButtonEmpty
                        size="xs"
                        flush="both"
                        onClick={onEditAsYaml}
                        data-test-subj="workflowFormEditorEditAsYaml"
                      >
                        {i18n.translate('workflows.formEditor.editAsYaml', {
                          defaultMessage: 'Edit as YAML',
                        })}
                      </EuiButtonEmpty>
                    </>
                  ) : null}
                </EuiText>
              </>
            )}
          </div>

          <div
            css={{ ...paneCss, background: euiTheme.colors.backgroundBaseSubdued }}
            data-test-subj="workflowFormEditorPreview"
          >
            <EuiText size="xs" color="subdued">
              {i18n.translate('workflows.formEditor.previewLabel', {
                defaultMessage: 'Preview: what the person sees',
              })}
            </EuiText>
            <EuiSpacer size="s" />
            <EuiPanel paddingSize="l" hasBorder hasShadow={false}>
              {intro}
              <WorkflowForm
                schema={definition.schema}
                ui={previewUi}
                formData={previewData}
                onChange={setPreviewData}
                isPreview
              />
            </EuiPanel>
            <EuiSpacer size="s" />
            <EuiText
              size="xs"
              color="subdued"
              textAlign="center"
              data-test-subj="workflowFormEditorPreviewOnly"
            >
              {i18n.translate('workflows.formEditor.previewOnly', {
                defaultMessage: 'Preview only. Nothing is sent from here.',
              })}
            </EuiText>
            {previewFooter ? (
              <>
                <EuiSpacer size="m" />
                {previewFooter}
              </>
            ) : null}
            {previewNote ? (
              <>
                <EuiSpacer size="s" />
                <EuiCallOut
                  announceOnMount
                  size="s"
                  iconType="info"
                  title={previewNote}
                  data-test-subj="workflowFormEditorPreviewNote"
                />
              </>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
};

/**
 * The message of a waiting step above its questions; a reference in it shows as a short chip.
 * `onEdit` opens the message in its own editor, so a slip noticed here is fixed in one click.
 */
export const FormMessageIntro = ({
  message,
  onEdit,
  readOnly = false,
}: {
  readonly message: unknown;
  readonly onEdit?: () => void;
  readonly readOnly?: boolean;
}) => {
  const { euiTheme } = useEuiTheme();
  const text = typeof message === 'string' ? message : '';
  const hasMessage = text.trim() !== '';
  // With no message there is nothing to show, unless there is a way to write one.
  if (!hasMessage && (!onEdit || readOnly)) return null;
  const editLabel = hasMessage
    ? readOnly
      ? i18n.translate('workflows.formEditor.viewMessage', { defaultMessage: 'View message' })
      : i18n.translate('workflows.formEditor.editMessage', { defaultMessage: 'Edit message' })
    : i18n.translate('workflows.formEditor.addMessage', { defaultMessage: 'Add message' });
  return (
    <>
      <div
        css={{
          padding: euiTheme.size.m,
          background: euiTheme.colors.backgroundBaseSubdued,
          borderInlineStart: `${euiTheme.border.width.thick} solid ${euiTheme.colors.primary}`,
          borderRadius: euiTheme.border.radius.small,
        }}
      >
        <EuiFlexGroup
          gutterSize="s"
          alignItems="center"
          justifyContent="spaceBetween"
          responsive={false}
        >
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued">
              <strong>
                {i18n.translate('workflows.formEditor.messageLabel', {
                  defaultMessage: 'MESSAGE',
                })}
              </strong>
            </EuiText>
          </EuiFlexItem>
          {onEdit ? (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                iconType="fullScreen"
                iconSide="right"
                onClick={onEdit}
                data-test-subj="workflowFormEditorEditMessage"
              >
                {editLabel}
              </EuiButtonEmpty>
            </EuiFlexItem>
          ) : null}
        </EuiFlexGroup>
        {hasMessage ? (
          <EuiText size="s" data-test-subj="workflowFormEditorMessage">
            <p css={{ whiteSpace: 'pre-wrap' }}>
              <MessageWithReferences message={text} />
            </p>
          </EuiText>
        ) : null}
      </div>
      {text.includes('{{') ? (
        <EuiText size="xs" color="subdued" data-test-subj="workflowFormEditorMessageHint">
          {i18n.translate('workflows.formEditor.referencesHint', {
            defaultMessage: 'References such as {example} are filled in when the step runs.',
            values: { example: '{{ … }}' },
          })}
        </EuiText>
      ) : null}
      <EuiSpacer size="m" />
    </>
  );
};
