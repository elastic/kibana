/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiButtonIcon,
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
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSelector } from 'react-redux-v7';
import { i18n } from '@kbn/i18n';
import { KbnInfoCallout } from '@kbn/ui-callout';
import { normalizeFieldsToJsonSchema } from '@kbn/workflows/spec/lib/field_conversion';
import {
  FormInputsSchema,
  FormUiSchema,
} from '@kbn/workflows/spec/schema/triggers/form_trigger_schema';
import { WorkflowForm } from '@kbn/workflows-ui';
import { useCanvasAsideHost } from './canvas_config_panel_shell';
import { MessageWithReferences } from './message_with_references';
import type { WorkflowFormLocation } from '../../../common/lib/telemetry/events/workflows';
import { selectWorkflowId } from '../../../entities/workflows/store';
import { useTelemetry } from '../../../hooks/use_telemetry';

/** The panel's header button: shows or hides the preview, whichever mode the editor is in. */
export const FormPreviewButton = ({
  isOpen,
  onToggle,
}: {
  readonly isOpen: boolean;
  readonly onToggle: () => void;
}) => (
  <EuiButton
    fill={!isOpen}
    iconType={isOpen ? 'cross' : 'eye'}
    onClick={onToggle}
    data-test-subj="workflowFormPreviewButton"
  >
    {isOpen
      ? i18n.translate('workflows.formPreview.closeButton', { defaultMessage: 'Close preview' })
      : i18n.translate('workflows.formPreview.button', { defaultMessage: 'Preview' })}
  </EuiButton>
);

export interface FormPreviewPanelProps {
  /** The `schema` / `inputs` the form is drawn from, and its layout hints, as they stand in the step. */
  readonly schema: unknown;
  readonly ui: unknown;
  /** What the person reads above the questions: the step message, or the form title and description. */
  readonly intro?: React.ReactNode;
  /** Note under the preview: where the form is shown in a simpler way than here. */
  readonly note?: string;
  /** Under the preview panel, where a form shows what its author cannot change. */
  readonly footer?: React.ReactNode;
  /** The panel that opened the preview, for telemetry. */
  readonly location: Extract<WorkflowFormLocation, 'trigger_panel' | 'wait_for_input_step'>;
  readonly onClose: () => void;
}

/**
 * The form as the person will see it, in a panel of its own beside the config panel. It reads the
 * step as it stands, so it follows an edit made in the form view or in the YAML alike.
 */
export const FormPreviewPanel = ({
  schema,
  ui,
  intro,
  note,
  footer,
  location,
  onClose,
}: FormPreviewPanelProps) => {
  const { euiTheme } = useEuiTheme();
  const telemetry = useTelemetry();
  const workflowId = useSelector(selectWorkflowId);
  // Once per opening: a first save gives the workflow an ID while the preview stays open.
  const previewViewedReported = useRef(false);
  useEffect(() => {
    if (previewViewedReported.current) return;
    previewViewedReported.current = true;
    telemetry.reportWorkflowFormPreviewViewed({ workflowId, location });
  }, [location, telemetry, workflowId]);
  const host = useCanvasAsideHost();
  const titleId = useGeneratedHtmlId({ prefix: 'workflowFormPreviewTitle' });
  const [previewData, setPreviewData] = useState<Record<string, unknown>>({});
  // The questions are typed into while the preview follows: it redraws when the typing pauses.
  const deferredSchema = useDeferredValue(schema);
  const deferredUi = useDeferredValue(ui);
  // Typing in the YAML passes through schemas the renderer cannot draw (`properties: { a: }`).
  const { formSchema, isInvalid } = useMemo(() => {
    const normalized = normalizeFieldsToJsonSchema(deferredSchema);
    if (normalized === undefined || FormInputsSchema.safeParse(normalized).success) {
      return { formSchema: normalized, isInvalid: false };
    }
    return { formSchema: undefined, isInvalid: true };
  }, [deferredSchema]);
  const formUi = useMemo(() => {
    const parsed = FormUiSchema.safeParse(deferredUi);
    return parsed.success ? parsed.data : undefined;
  }, [deferredUi]);
  const closeLabel = i18n.translate('workflows.formPreview.close', {
    defaultMessage: 'Close preview',
  });

  const panel = (
    <div
      role="presentation"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        // Closes the preview only, not the step behind it.
        e.stopPropagation();
        onClose();
      }}
      css={{ display: 'contents' }}
    >
      <div
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        data-test-subj="workflowFormPreviewPanel"
        css={{
          display: 'flex',
          flexDirection: 'column',
          height: '100%',
          minHeight: 0,
          background: euiTheme.colors.backgroundBasePlain,
        }}
      >
        <EuiFlexGroup
          gutterSize="s"
          alignItems="center"
          justifyContent="spaceBetween"
          responsive={false}
          css={{
            flex: '0 0 auto',
            padding: euiTheme.size.m,
            borderBottom: `${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBaseSubdued}`,
          }}
        >
          <EuiFlexItem grow={false}>
            <EuiTitle size="xs">
              <h2 id={titleId}>
                {i18n.translate('workflows.formPreview.title', { defaultMessage: 'Preview' })}
              </h2>
            </EuiTitle>
            <EuiText size="xs" color="subdued" data-test-subj="workflowFormPreviewSubtitle">
              {i18n.translate('workflows.formPreview.subtitle', {
                defaultMessage: "What the person sees. Answers aren't sent from the preview.",
              })}
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiToolTip content={closeLabel} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="cross"
                color="text"
                aria-label={closeLabel}
                onClick={onClose}
                data-test-subj="workflowFormPreviewClose"
              />
            </EuiToolTip>
          </EuiFlexItem>
        </EuiFlexGroup>
        <div
          css={{
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: 'auto',
            padding: euiTheme.size.m,
            background: euiTheme.colors.backgroundBaseSubdued,
          }}
          data-test-subj="workflowFormPreview"
        >
          <EuiPanel paddingSize="l" hasBorder hasShadow={false}>
            {intro}
            {isInvalid ? (
              <EuiText size="s" color="subdued" data-test-subj="workflowFormPreviewInvalid">
                {i18n.translate('workflows.formPreview.invalid', {
                  defaultMessage: "The preview can't be drawn: a question isn't valid yet.",
                })}
              </EuiText>
            ) : (
              <WorkflowForm
                schema={formSchema}
                ui={formUi}
                formData={previewData}
                onChange={setPreviewData}
                isPreview
              />
            )}
          </EuiPanel>
          {footer ? (
            <>
              <EuiSpacer size="m" />
              {footer}
            </>
          ) : null}
          {note ? (
            <>
              <EuiSpacer size="s" />
              <KbnInfoCallout
                announceOnMount
                size="s"
                title={note}
                data-test-subj="workflowFormPreviewNote"
              />
            </>
          ) : null}
        </div>
      </div>
    </div>
  );

  if (host) return createPortal(panel, host);
  // Outside the canvas shell there is nowhere beside the panel: it covers the panel it belongs to.
  return (
    <div
      css={{
        position: 'absolute',
        inset: 0,
        zIndex: 3,
        background: euiTheme.colors.backgroundBasePlain,
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
      }}
    >
      {panel}
    </div>
  );
};

/** The message of a waiting step above its questions; a reference in it shows as a short chip. */
export const FormMessageIntro = ({ message }: { readonly message: unknown }) => {
  const { euiTheme } = useEuiTheme();
  const text = typeof message === 'string' ? message : '';
  if (text.trim() === '') return null;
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
        <EuiText size="xs" color="subdued">
          <strong>
            {i18n.translate('workflows.formPreview.messageLabel', { defaultMessage: 'MESSAGE' })}
          </strong>
        </EuiText>
        <EuiText size="s" data-test-subj="workflowFormPreviewMessage">
          <p css={{ whiteSpace: 'pre-wrap' }}>
            <MessageWithReferences message={text} />
          </p>
        </EuiText>
      </div>
      {text.includes('{{') ? (
        <EuiText size="xs" color="subdued" data-test-subj="workflowFormPreviewMessageHint">
          {i18n.translate('workflows.formPreview.referencesHint', {
            defaultMessage: 'References such as {example} are filled in when the step runs.',
            values: { example: '{{ … }}' },
          })}
        </EuiText>
      ) : null}
      <EuiSpacer size="m" />
    </>
  );
};
