/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  EuiAccordion,
  EuiBetaBadge,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiResizeObserver,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiButton,
  EuiToolTip,
  useEuiTheme,
  EuiFormRow,
  EuiLink,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { AiButton } from '@kbn/shared-ux-ai-components';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { CodeEditor } from '@kbn/code-editor';
import type { AggregateQuery, Filter, Query, TimeRange, ProjectRouting } from '@kbn/es-query';
import type { ESQLControlVariable } from '@kbn/esql-types';
import { useEditFlyoutState } from '../hooks/use_edit_flyout_state';
import { getRunnableQueries } from '../utils/get_runnable_queries';
import { EsqlDataSection } from './esql_data_section';
import { getTelemetry } from '../telemetry';
import { getServices } from '../services';

const EDITOR_DEFAULT_HEIGHT = 400;
// The floor when the ES|QL section is open and the viewport is short. The editor stays resizable.
const EDITOR_MIN_HEIGHT = 160;
// Intentionally overestimated (header + footer + body padding + template label row + spacers + help text)
// so the computed max-height always prevents a scrollbar regardless of minor layout changes.
const FLYOUT_FIXED_CHROME_HEIGHT = 380;

export interface EditCustomContentFlyoutProps {
  /** The panel's queries, the first of which is `rows` in its template. */
  esqlQueries: readonly string[];
  template: string | undefined;
  timeRange: TimeRange | undefined;
  isApproximate: boolean;
  projectRouting: ProjectRouting | undefined;
  query: Query | AggregateQuery | undefined;
  filters: Filter[] | undefined;
  esqlVariables: ESQLControlVariable[] | undefined;
  isNewPanel?: boolean;
  ariaLabelledBy?: string;
  onSave: (esqlQueries: string[], template: string | undefined) => void;
  onClose: () => void;
  onRunPreview: (html: string) => void;
  /** Left out when the panel can't be added to chat, which hides the button. */
  onGenerateWithChat?: (template: string, esqlQueries: string[]) => void;
}

export const EditCustomContentFlyout = ({
  esqlQueries,
  template,
  timeRange,
  isApproximate,
  projectRouting,
  query,
  filters,
  esqlVariables,
  isNewPanel,
  ariaLabelledBy,
  onSave,
  onClose,
  onRunPreview,
  onGenerateWithChat,
}: EditCustomContentFlyoutProps) => {
  const { euiTheme, colorMode } = useEuiTheme();
  const templateAccordionId = useGeneratedHtmlId({ prefix: 'customContentTemplate' });

  const {
    draftQueries,
    emptyQueryPosition,
    canAddQuery,
    addQuery,
    removeQuery,
    setQueryText,
    fetchQueryData,
    draftTemplate,
    setDraftTemplate,
    renderError,
    isRenderLoading,
    handleRender,
  } = useEditFlyoutState({
    esqlQueries,
    template,
    timeRange,
    isApproximate,
    projectRouting,
    query,
    filters,
    esqlVariables,
    colorMode,
    euiTheme,
    onRunPreview,
  });

  const queriesToSave = useMemo(() => getRunnableQueries(draftQueries), [draftQueries]);
  // A blank draft is not a query. A new panel has neither, so both sections start open.
  const hasQuery = draftQueries.some(({ text }) => text.trim().length > 0);
  const hasTemplate = draftTemplate.trim().length > 0;
  const templateToSave = hasTemplate ? draftTemplate : undefined;
  const savedTemplate = template?.trim() ? template : undefined;

  const handleGenerateWithChat = useCallback(() => {
    getTelemetry().trackGenerateWithChatClicked({
      triggerSource: 'flyout',
      hasExistingTemplate: hasTemplate,
    });
    onGenerateWithChat?.(templateToSave ?? '', queriesToSave);
  }, [onGenerateWithChat, hasTemplate, templateToSave, queriesToSave]);

  const hasChanges =
    templateToSave !== savedTemplate ||
    queriesToSave.length !== esqlQueries.length ||
    queriesToSave.some((text, index) => text !== esqlQueries[index]);

  // The buttons that act on the draft are off while a blank query has others after it; the callout
  // that says so is inside the data accordion, which may be closed.
  const blockedTooltip =
    emptyQueryPosition === undefined
      ? undefined
      : i18n.translate('xpack.customContent.editFlyout.emptyQueryBlocked', {
          defaultMessage: 'Query {position} is empty. Fill it in to continue.',
          values: { position: emptyQueryPosition },
        });

  const handleSave = useCallback(() => {
    getTelemetry().trackPanelSaved({
      isNewPanel: isNewPanel ?? false,
      hasTemplate,
      hasEsqlQuery: queriesToSave.length > 0,
      esqlQueryCount: queriesToSave.length,
      templateSizeBytes: templateToSave?.length ?? 0,
    });
    onSave(queriesToSave, templateToSave);
  }, [queriesToSave, hasTemplate, templateToSave, isNewPanel, onSave]);

  const [editorHeight, setEditorHeight] = useState(EDITOR_DEFAULT_HEIGHT);
  const [maxEditorHeight, setMaxEditorHeight] = useState<number | undefined>(undefined);
  const editorHeightRef = useRef(EDITOR_DEFAULT_HEIGHT);

  const onEsqlSectionResize = useCallback(({ height }: { width: number; height: number }) => {
    setMaxEditorHeight(
      Math.max(EDITOR_MIN_HEIGHT, window.innerHeight - FLYOUT_FIXED_CHROME_HEIGHT - height)
    );
  }, []);

  const onEditorContainerResize = useCallback(({ height }: { width: number; height: number }) => {
    if (height !== editorHeightRef.current) {
      editorHeightRef.current = height;
      setEditorHeight(height);
    }
  }, []);

  const editorContainerCss = css({
    position: 'relative',
    resize: 'vertical',
    minHeight: EDITOR_MIN_HEIGHT,
    height: EDITOR_DEFAULT_HEIGHT,
    ...(maxEditorHeight !== undefined && { maxHeight: maxEditorHeight }),
    border: `1px solid ${euiTheme.colors.borderBaseSubdued}`,
    borderRadius: euiTheme.border.radius.medium,
    overflow: 'hidden',
  });

  const copyButtonCss = css({
    position: 'absolute',
    top: euiTheme.size.xs,
    right: euiTheme.size.m,
    zIndex: euiTheme.levels.content,
  });

  return (
    <>
      <EuiFlyoutHeader hasBorder>
        <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiTitle size="s">
              <h2
                id={ariaLabelledBy ?? 'edit-custom-panel-flyout-title'}
                data-test-subj={
                  isNewPanel ? 'customContentCreateFlyoutTitle' : 'customContentEditFlyoutTitle'
                }
              >
                {isNewPanel
                  ? i18n.translate('xpack.customContent.editFlyout.createTitle', {
                      defaultMessage: 'Create custom panel',
                    })
                  : i18n.translate('xpack.customContent.editFlyout.editTitle', {
                      defaultMessage: 'Edit custom panel',
                    })}
              </h2>
            </EuiTitle>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiToolTip
              content={i18n.translate('xpack.customContent.editFlyout.experimentalTooltip', {
                defaultMessage:
                  'Custom panels are in technical preview and may change or be removed in future releases.',
              })}
            >
              <EuiBetaBadge
                tabIndex={0}
                iconType="flask"
                label={i18n.translate('xpack.customContent.editFlyout.experimentalLabel', {
                  defaultMessage: 'Technical preview',
                })}
                size="s"
                css={{ verticalAlign: 'middle' }}
              />
            </EuiToolTip>
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiSpacer size="xs" />
        <EuiText size="s" color="subdued">
          <p>
            {i18n.translate('xpack.customContent.editFlyout.description', {
              defaultMessage: 'Present your data with HTML, optionally driven by an ES|QL query.',
            })}{' '}
            <EuiLink
              href={getServices().core.docLinks.links.visualize.customPanels}
              target="_blank"
              external
              data-test-subj="customContentFlyoutDocsLink"
            >
              {i18n.translate('xpack.customContent.editFlyout.learnMoreLink', {
                defaultMessage: 'Learn more',
              })}
            </EuiLink>
          </p>
        </EuiText>
      </EuiFlyoutHeader>

      <EuiFlyoutBody>
        {/* Template accordion */}
        <EuiAccordion
          id={templateAccordionId}
          data-test-subj="customContentTemplateSection"
          initialIsOpen={!hasQuery}
          paddingSize="none"
          buttonContent={
            <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiText size="s" color="subdued">
                  {'</>'}
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiText size="s">
                  <strong>
                    {i18n.translate('xpack.customContent.editFlyout.templateLabel', {
                      defaultMessage: 'Template (HTML)',
                    })}
                  </strong>
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          }
          extraAction={
            onGenerateWithChat ? (
              <EuiToolTip content={blockedTooltip}>
                <AiButton
                  size="s"
                  iconType="sparkles"
                  isDisabled={emptyQueryPosition !== undefined}
                  onClick={handleGenerateWithChat}
                >
                  {hasTemplate
                    ? i18n.translate('xpack.customContent.editFlyout.refineWithChatButton', {
                        defaultMessage: 'Refine with chat',
                      })
                    : i18n.translate('xpack.customContent.editFlyout.generateWithChatButton', {
                        defaultMessage: 'Generate with chat',
                      })}
                </AiButton>
              </EuiToolTip>
            ) : undefined
          }
        >
          <EuiSpacer size="s" />

          <EuiFormRow
            fullWidth
            helpText={i18n.translate('xpack.customContent.editFlyout.templateHelpText', {
              defaultMessage:
                'HTML and CSS, with Liquid tags to insert ES|QL results. For each row, row["column"].value is the value and row["column"].pct is its percentage of the column\'s highest value, useful for bar widths.',
            })}
          >
            <EuiResizeObserver onResize={onEditorContainerResize}>
              {(editorResizeRef) => (
                <div
                  ref={editorResizeRef}
                  css={editorContainerCss}
                  data-test-subj="customContentTemplateEditorContainer"
                >
                  <CodeEditor
                    languageId="liquid"
                    value={draftTemplate}
                    onChange={setDraftTemplate}
                    height={editorHeight}
                    placeholder={
                      onGenerateWithChat
                        ? i18n.translate('xpack.customContent.editFlyout.templatePlaceholderAi', {
                            defaultMessage:
                              '<!-- Write your HTML, CSS, and Liquid here, or select Generate with chat. -->',
                          })
                        : i18n.translate('xpack.customContent.editFlyout.templatePlaceholderNoAi', {
                            defaultMessage: '<!-- Write your HTML, CSS, and Liquid here. -->',
                          })
                    }
                    options={{
                      fontSize: 12,
                      minimap: { enabled: false },
                      scrollBeyondLastLine: false,
                      wordWrap: 'on',
                      lineNumbers: 'on',
                      folding: true,
                    }}
                  />
                  <EuiToolTip
                    content={i18n.translate('xpack.customContent.editFlyout.copyTemplate', {
                      defaultMessage: 'Copy template',
                    })}
                    disableScreenReaderOutput
                    anchorProps={{ css: copyButtonCss }}
                  >
                    <EuiButtonIcon
                      iconType="copy"
                      aria-label={i18n.translate('xpack.customContent.editFlyout.copyTemplate', {
                        defaultMessage: 'Copy template',
                      })}
                      onClick={() => navigator.clipboard?.writeText(draftTemplate)}
                      data-test-subj="customContentCopyTemplateButton"
                    />
                  </EuiToolTip>
                </div>
              )}
            </EuiResizeObserver>
          </EuiFormRow>
        </EuiAccordion>

        <EuiSpacer size="m" />

        {/* ES|QL accordion */}
        <EuiResizeObserver onResize={onEsqlSectionResize}>
          {(resizeRef) => (
            <div ref={resizeRef}>
              <EsqlDataSection
                queries={draftQueries}
                canAddQuery={canAddQuery}
                onAddQuery={addQuery}
                onRemoveQuery={removeQuery}
                onQueryTextChange={setQueryText}
                onFetchQueryData={fetchQueryData}
                renderError={renderError}
                emptyQueryPosition={emptyQueryPosition}
                esqlVariables={esqlVariables}
                initialIsOpen={hasQuery || !hasTemplate}
              />
            </div>
          )}
        </EuiResizeObserver>
      </EuiFlyoutBody>

      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween">
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty onClick={onClose} data-test-subj="customContentCancelButton">
              {i18n.translate('xpack.customContent.editFlyout.cancelButton', {
                defaultMessage: 'Cancel',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFlexGroup gutterSize="s" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiToolTip content={blockedTooltip}>
                  <EuiButton
                    color="text"
                    isLoading={isRenderLoading}
                    disabled={!hasTemplate || emptyQueryPosition !== undefined}
                    onClick={handleRender}
                    data-test-subj="customContentRunPreviewButton"
                  >
                    {i18n.translate('xpack.customContent.editFlyout.runPreviewButton', {
                      defaultMessage: 'Run preview',
                    })}
                  </EuiButton>
                </EuiToolTip>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiToolTip content={blockedTooltip}>
                  <EuiButton
                    fill
                    onClick={handleSave}
                    disabled={!hasChanges || emptyQueryPosition !== undefined}
                    data-test-subj="customContentApplyButton"
                  >
                    {i18n.translate('xpack.customContent.editFlyout.applyButton', {
                      defaultMessage: 'Apply and close',
                    })}
                  </EuiButton>
                </EuiToolTip>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </>
  );
};
