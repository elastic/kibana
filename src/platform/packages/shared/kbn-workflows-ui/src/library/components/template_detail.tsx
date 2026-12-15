/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  EuiBadge,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFocusTrap,
  EuiIconTip,
  EuiLoadingSpinner,
  EuiPanel,
  EuiText,
  EuiTitle,
  useEuiShadow,
  useEuiTheme,
} from '@elastic/eui';
import type { IconType } from '@elastic/eui';
import { css } from '@emotion/react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { stringify } from 'yaml';
import type { AppHeaderBack } from '@kbn/app-header';
import { useChromeAppHeaderRegistration } from '@kbn/app-header';
import { useChromeStyle } from '@kbn/core-chrome-browser-hooks';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';
import {
  getStepByNameFromNestedSteps,
  getTriggerName,
  transformWorkflowToGraph,
  type WorkflowYaml,
} from '@kbn/workflows';
import { renderTemplate } from '@kbn/workflows-library';
import type { TemplateBody } from '@kbn/workflows-library';
import { CatalogTemplateIcons } from './catalog_template_icons';
import { TemplateInstallSection, type TemplateInstallStep } from './install_form';
import { WorkflowYamlPreview } from './template_yaml_preview';
import {
  preloadWorkflowGraphCanvas,
  ReactFlowProvider,
  type RenderStepIcon,
  TypeIcon,
  WorkflowDetailBottomBar,
  type WorkflowDetailBottomBarView,
  WorkflowGraphCanvasWithoutProvider,
  WorkflowVisualEditorFlyout,
  type WorkflowVisualEditorFlyoutTarget,
} from '../../components';
import { useWorkflowsUiServices } from '../../context';
import { useTemplate } from '../hooks/use_template';
import { getCategoryLabel } from '../lib/category_labels';
import { getWorkflowTypes } from '../lib/get_workflow_types';
import { useTemplateTelemetryFields } from '../telemetry/template_telemetry_fields';
import { useLibraryTelemetry } from '../telemetry/use_library_telemetry';

export interface TemplateDetailProps {
  /** Catalog slug to fetch. Ignored when `template` is provided. */
  slug?: string;
  /**
   * A pre-loaded template to render directly instead of fetching by slug —
   * e.g. a client-side parsed file from the "Install template from file" flow.
   * When set, no request is made and `installMode` should be `'custom'`.
   */
  template?: TemplateBody;
  /** Called once the template body has loaded — e.g. to set breadcrumbs. */
  onLoaded?: (template: TemplateBody) => void;
  /**
   * Where back leads from the details step (e.g. the library). Registered in the
   * Chrome header in project chrome, rendered atop the left column in classic chrome.
   */
  back?: AppHeaderBack;
  /** Enables the graph/YAML preview toggle. Defaults to YAML-only when false. */
  showGraphPreview?: boolean;
  /**
   * How the install action creates the workflow: `'catalog'` (default) by slug,
   * `'custom'` from the template's raw YAML. Forwarded to the install section.
   */
  installMode?: 'catalog' | 'custom';
}

/** App icons for the known solutions; unknown solutions render without one. */
const SOLUTION_ICONS: Record<string, IconType> = {
  security: 'logoSecurity',
  observability: 'logoObservability',
  search: 'logoElasticsearch',
};

const capitalize = (value: string): string =>
  value.length > 0 ? value[0].toUpperCase() + value.slice(1) : value;

/**
 * Workflow Template Library detail view: friendly template metadata (solution
 * and category badges, step/trigger icons) plus a read-only preview of the
 * template's workflow definition.
 */
export const TemplateDetail = React.memo<TemplateDetailProps>(function TemplateDetail({
  slug,
  template,
  onLoaded,
  back,
  showGraphPreview = false,
  installMode = 'catalog',
}) {
  // A pre-loaded template short-circuits the fetch; the query stays disabled.
  const query = useTemplate(template ? undefined : slug);
  const data = template ?? query.data;
  const isLoading = template ? false : query.isLoading;
  // Only a template that never loaded is an error: a failed background refetch keeps the
  // loaded template on screen, and the user's install form with it.
  const isLoadingError = template ? false : query.isLoadingError;
  const { euiTheme } = useEuiTheme();
  const previewShadow = useEuiShadow('xl');
  const [previewView, setPreviewView] = useState<WorkflowDetailBottomBarView>('graph');
  const [selectedGraphStepId, setSelectedGraphStepId] = useState<string | undefined>();
  const flyoutPanelRef = useRef<HTMLDivElement | null>(null);

  // Committed install-form values (discrete inputs commit on change, text
  // inputs on blur); the read-only preview re-renders with them so the user
  // sees the workflow that Install would create. Unset fields fall back to
  // the form defaults / `<name>` placeholders inside `renderTemplate`.
  const [previewValues, setPreviewValues] = useState<Record<string, unknown>>({});

  // Which half of the left column is showing: the template summary or the
  // install form. `TemplateInstallSection` stays mounted across both so the
  // form values survive stepping back and forth.
  const [activeStep, setActiveStep] = useState<TemplateInstallStep>('details');

  // The preview is the canvas, a lazy chunk: start fetching it now, in parallel with the
  // template request, so the graph does not wait for a second download.
  useEffect(() => {
    preloadWorkflowGraphCanvas().catch(() => {
      // Harmless: the canvas requests its chunk again when it renders.
    });
  }, []);

  // Values and the step belong to a single template; reset them when the source
  // changes (catalog slug or the identity of a pre-loaded/custom template).
  const resetKey = slug ?? template?.metadata.slug;
  useEffect(() => {
    setPreviewValues({});
    setActiveStep('details');
  }, [resetKey]);

  const telemetry = useLibraryTelemetry();
  const templateTelemetry = useTemplateTelemetryFields(data, installMode);
  // Once per template: a refetch of the same template is not a new view.
  const viewedKey = useRef<string | undefined>();
  useEffect(() => {
    if (!templateTelemetry || viewedKey.current === resetKey) {
      return;
    }
    viewedKey.current = resetKey;
    telemetry.reportTemplateViewed(templateTelemetry);
  }, [resetKey, telemetry, templateTelemetry]);

  const changePreviewView = useCallback(
    (view: WorkflowDetailBottomBarView) => {
      setPreviewView(view);
      if (view !== previewView && templateTelemetry) {
        telemetry.reportTemplatePreviewChanged(templateTelemetry, view);
      }
    },
    [previewView, telemetry, templateTelemetry]
  );

  // The links open GitHub in a new tab; the click is only reported.
  const reportIssueClicked = useCallback(
    () => telemetry.reportTemplateLinkClicked('report_issue', templateTelemetry),
    [telemetry, templateTelemetry]
  );
  const editTemplateClicked = useCallback(
    () => telemetry.reportTemplateLinkClicked('edit_template', templateTelemetry),
    [telemetry, templateTelemetry]
  );

  // The setup step's back returns to the template summary; only the details
  // step leaves the view, through the host's `back`.
  const templateName = data?.metadata.name;
  const activeBack = useMemo<AppHeaderBack | undefined>(() => {
    if (activeStep !== 'setup' || !templateName) {
      return back;
    }
    return {
      // The summary step has no URL of its own.
      href: window.location.pathname,
      label: templateName,
      onClick: (event) => {
        event.preventDefault();
        setActiveStep('details');
      },
    };
  }, [activeStep, back, templateName]);

  const isClassicChrome = useChromeStyle() === 'classic';
  const headerConfig = useMemo(() => ({ back: activeBack }), [activeBack]);
  useChromeAppHeaderRegistration(headerConfig);

  const previewYaml = useMemo(
    () => (data ? renderTemplate({ template: data, values: previewValues }) : ''),
    [data, previewValues]
  );
  const { workflowsExtensions } = useWorkflowsUiServices();
  const getTriggerLabel = useCallback(
    (triggerType: string) =>
      getTriggerName(triggerType, workflowsExtensions.getTriggerDefinition(triggerType)?.title),
    [workflowsExtensions]
  );
  const workflow = useMemo(() => data?.body as WorkflowYaml | undefined, [data]);
  const transformed = useMemo(
    () => (workflow ? transformWorkflowToGraph(workflow, getTriggerLabel) : undefined),
    [workflow, getTriggerLabel]
  );
  const { stepTypes, triggerTypes } = useMemo(
    () => (data ? getWorkflowTypes(data.body) : { stepTypes: [], triggerTypes: [] }),
    [data]
  );
  const activePreviewView = showGraphPreview ? previewView : 'yaml';
  const selectedPreviewTarget = useMemo<WorkflowVisualEditorFlyoutTarget | undefined>(() => {
    if (!selectedGraphStepId || !workflow || !transformed) {
      return undefined;
    }

    const ref = transformed.nodeRefs[selectedGraphStepId];
    if (!ref) {
      return undefined;
    }

    if (ref.kind === 'trigger') {
      const trigger = workflow.triggers?.[ref.triggerIndex];
      if (!trigger) {
        return undefined;
      }

      return {
        kind: 'trigger',
        triggerType: ref.triggerType,
        triggerLabel: getTriggerLabel(ref.triggerType),
        yamlSnippet: stringify({ triggers: [trigger] }).trimEnd(),
      };
    }

    const step = getStepByNameFromNestedSteps(workflow.steps, ref.stepName);
    if (!step) {
      return undefined;
    }

    return {
      kind: 'step',
      stepName: ref.stepName,
      stepType: step.type,
      yamlSnippet: stringify([step]).trimEnd(),
    };
  }, [getTriggerLabel, selectedGraphStepId, transformed, workflow]);

  const renderStepIcon = useCallback<RenderStepIcon>(({ stepType, isTrigger, size, color }) => {
    return (
      <TypeIcon type={stepType} kind={isTrigger ? 'trigger' : 'step'} size={size} color={color} />
    );
  }, []);

  const closeGraphPreviewTarget = useCallback(() => setSelectedGraphStepId(undefined), []);
  const openGraphTargetInYaml = useCallback(() => {
    changePreviewView('yaml');
    closeGraphPreviewTarget();
  }, [changePreviewView, closeGraphPreviewTarget]);
  const handleFlyoutKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeGraphPreviewTarget();
      }
    },
    [closeGraphPreviewTarget]
  );

  useEffect(() => {
    if (data) {
      onLoaded?.(data);
    }
  }, [data, onLoaded]);

  useEffect(() => {
    if (selectedPreviewTarget) {
      flyoutPanelRef.current?.focus();
    }
  }, [selectedPreviewTarget]);

  if (isLoading) {
    return <EuiLoadingSpinner size="xl" data-test-subj="workflowLibraryTemplateDetail-loading" />;
  }

  if (isLoadingError || !data) {
    return (
      <KbnDangerCallout
        data-test-subj="workflowLibraryTemplateDetail-error"
        title={i18n.translate('workflowsUi.library.templateDetail.errorTitle', {
          defaultMessage: 'Unable to load this template',
        })}
      />
    );
  }

  const { metadata } = data;
  const sourcePath = `library/workflows/${metadata.slug}/${metadata.slug}.yaml`;
  const reportIssueUrl = new URL('https://github.com/elastic/workflows/issues/new');
  reportIssueUrl.search = new URLSearchParams({
    template: 'template_issue.yml',
    title: `[Template issue]: ${metadata.name}`,
    template_details: [
      `Name: ${metadata.name}`,
      `Slug: ${metadata.slug}`,
      `Version: ${metadata.version}`,
      `Availability: ${metadata.availability}`,
      `Source: https://github.com/elastic/workflows/blob/main/${sourcePath}`,
    ].join('\n'),
  }).toString();
  // No specific solutions listed means all solutions are supported
  const solutions = metadata.solutions?.length ? metadata.solutions : Object.keys(SOLUTION_ICONS);

  const styles = {
    // Left column holds the back link + metadata; nudged down so the back link
    // sits a little below the top while the preview panel reaches the top edge.
    leftColumn: css({
      flexBasis: 450,
      maxWidth: 450,
      minWidth: 0,
      paddingTop: euiTheme.size.l,
      width: '30%',
    }),
    // 48px between the back link (always visible, outside the scroll area)
    // and the scrollable content below it.
    leftOuter: css({ gap: euiTheme.size.xl }),
    // Everything below the back link scrolls as one when the content
    // (metadata + setup form) exceeds the viewport; on short content the
    // actions stay pinned at the bottom via their own `marginTop: auto`.
    leftStack: css({
      gap: euiTheme.size.xl,
      minHeight: 0,
      overflowY: 'auto',
    }),
    // 32px between the title block and the details block (Figma "Container" gap).
    header: css({ gap: euiTheme.size.xl }),
    // 16px between the icons row and the title row (Figma "Title" gap).
    titleBlock: css({ gap: euiTheme.size.base }),
    // 8px between the title and the version badge (Figma "Main" gap).
    titleRow: css({ gap: euiTheme.size.s }),
    // 16px between the title and the tags below it.
    titleAndTags: css({ gap: euiTheme.size.base }),
    title: css({
      margin: 0,
      fontWeight: euiTheme.font.weight.semiBold,
      fontSize: '24px',
      lineHeight: '28px',
      color: euiTheme.colors.textHeading,
    }),
    // 16px between the info card and the description (Figma "Details" gap).
    details: css({ gap: euiTheme.size.base }),
    // Bordered, rounded metadata card: 16px padding, 16px between columns.
    infoCard: css({
      display: 'flex',
      gap: euiTheme.size.base,
      borderRadius: euiTheme.border.radius.control,
    }),
    infoBlock: css({
      display: 'flex',
      flexDirection: 'column',
      gap: euiTheme.size.xs,
      // Solutions and Version each take an equal (50%) share of the card.
      flexGrow: 1,
      flexBasis: 0,
      minWidth: 0,
    }),
    infoLabel: css({
      fontWeight: euiTheme.font.weight.medium,
      fontSize: '12px',
      lineHeight: '20px',
      color: euiTheme.colors.textSubdued,
    }),
    badgeRow: css({
      display: 'flex',
      flexWrap: 'wrap',
      gap: euiTheme.size.xs,
      alignItems: 'center',
    }),
    // Solutions shown as product logos only (name on hover).
    solutionRow: css({
      display: 'flex',
      flexWrap: 'wrap',
      gap: euiTheme.size.s,
      alignItems: 'center',
    }),
    divider: css({
      width: euiTheme.border.width.thin,
      alignSelf: 'stretch',
      backgroundColor: euiTheme.colors.borderBaseSubdued,
    }),
    infoValue: css({
      fontWeight: euiTheme.font.weight.bold,
      fontSize: '14px',
      lineHeight: '24px',
      color: euiTheme.colors.text,
    }),
    description: css({
      margin: 0,
      fontSize: '14px',
      lineHeight: '24px',
      color: euiTheme.colors.text,
    }),
    // Preview panel fills the row height; its 8px top/right/bottom margins come
    // from the page's content padding. Relative so the "Preview" pill can float.
    panel: css({
      position: 'relative',
      minHeight: 0,
      overflow: 'hidden',
      border: `${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBaseSubdued}`,
      borderRadius: euiTheme.border.radius.control,
      backgroundColor: euiTheme.colors.backgroundBaseSubdued,
    }),
    // "Preview" pill floats centered over the top of the editor (16px down).
    previewBadge: css({
      position: 'absolute',
      insetBlockStart: euiTheme.size.base,
      insetInlineStart: '50%',
      transform: 'translateX(-50%)',
      zIndex: 2,
    }),
    // Editor fills the panel; 8px inset on top/right/bottom, left keeps Monaco's gutter.
    editorInset: css({
      flexGrow: 1,
      minHeight: 0,
      overflow: 'hidden',
      padding: `${euiTheme.size.s} ${euiTheme.size.s} ${euiTheme.size.s} 0`,
    }),
  };

  return (
    <EuiFlexGroup
      // 24px gutter so the left column has matching 24px padding on both sides
      // (its left comes from the page content padding).
      gutterSize="l"
      alignItems="stretch"
      data-test-subj="workflowLibraryTemplateDetail"
      css={{ height: '100%' }}
    >
      <EuiFlexItem grow={false} css={styles.leftColumn}>
        <EuiFlexGroup
          direction="column"
          gutterSize="none"
          css={[styles.leftOuter, { height: '100%' }]}
        >
          {/* Project chrome renders `activeBack` in its header instead. */}
          {isClassicChrome && activeBack ? (
            // Always visible, outside the scrollable content below. Shrink-wrap
            // + align left so the button's label isn't centered by the
            // full-width column (EuiButtonEmpty centers its content otherwise).
            <EuiFlexItem grow={false} css={{ alignItems: 'flex-start' }}>
              <EuiButtonEmpty
                size="xs"
                flush="left"
                iconType="chevronSingleLeft"
                href={activeBack.href}
                onClick={activeBack.onClick}
                data-test-subj="workflowLibraryTemplateDetailBackButton"
              >
                {i18n.translate('workflowsUi.library.templateDetail.backTo', {
                  defaultMessage: 'Back to {destination}',
                  values: { destination: activeBack.label },
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
          ) : null}

          <EuiFlexItem grow={true} css={{ minHeight: 0 }}>
            <EuiFlexGroup
              direction="column"
              gutterSize="none"
              css={[styles.leftStack, { height: '100%' }]}
            >
              {activeStep === 'setup' ? (
                <EuiFlexItem
                  grow={false}
                  data-test-subj="workflowLibraryTemplateDetail-setupHeader"
                >
                  <EuiTitle size="m">
                    <h1>
                      {i18n.translate('workflowsUi.library.templateDetail.setupTitle', {
                        defaultMessage: 'Setup workflow',
                      })}
                    </h1>
                  </EuiTitle>
                  <EuiText size="s" color="subdued">
                    {i18n.translate('workflowsUi.library.templateDetail.setupSubtitle', {
                      defaultMessage: 'For {name}',
                      values: { name: metadata.name },
                    })}
                  </EuiText>
                </EuiFlexItem>
              ) : (
                <EuiFlexItem grow={false}>
                  <EuiFlexGroup direction="column" gutterSize="none" css={styles.header}>
                    {/* Title block: icons, then title + version, then tags (Figma order). */}
                    <EuiFlexItem grow={false}>
                      <EuiFlexGroup direction="column" gutterSize="none" css={styles.titleBlock}>
                        <EuiFlexItem grow={false}>
                          <CatalogTemplateIcons stepTypes={stepTypes} triggerTypes={triggerTypes} />
                        </EuiFlexItem>
                        <EuiFlexItem grow={false}>
                          <EuiFlexGroup
                            direction="column"
                            gutterSize="none"
                            css={styles.titleAndTags}
                          >
                            <EuiFlexItem grow={false}>
                              <h1 css={styles.title}>{metadata.name}</h1>
                            </EuiFlexItem>

                            {metadata.categories.length > 0 ? (
                              <EuiFlexItem grow={false}>
                                <div
                                  css={styles.badgeRow}
                                  data-test-subj="workflowLibraryTemplateDetail-tags"
                                >
                                  {metadata.categories.map((category) => (
                                    <EuiBadge key={`tag-${category}`} color="hollow">
                                      {getCategoryLabel(category)}
                                    </EuiBadge>
                                  ))}
                                </div>
                              </EuiFlexItem>
                            ) : null}
                          </EuiFlexGroup>
                        </EuiFlexItem>
                      </EuiFlexGroup>
                    </EuiFlexItem>

                    {/* Details block: solutions info card, then description. */}
                    <EuiFlexItem grow={false}>
                      <EuiFlexGroup direction="column" gutterSize="none" css={styles.details}>
                        <EuiFlexItem grow={false}>
                          <EuiPanel
                            hasBorder
                            hasShadow={false}
                            paddingSize="m"
                            css={styles.infoCard}
                          >
                            <div
                              css={styles.infoBlock}
                              data-test-subj="workflowLibraryTemplateDetail-solutions"
                            >
                              <span css={styles.infoLabel}>
                                {i18n.translate(
                                  'workflowsUi.library.templateDetail.solutionsLabel',
                                  {
                                    defaultMessage: 'Solutions',
                                  }
                                )}
                              </span>
                              <div css={styles.solutionRow}>
                                {solutions.map((solution) => {
                                  const label = capitalize(solution);
                                  const icon = SOLUTION_ICONS[solution];
                                  return icon ? (
                                    <EuiIconTip
                                      key={`solution-${solution}`}
                                      type={icon}
                                      size="m"
                                      content={label}
                                      aria-label={label}
                                      iconProps={{
                                        'data-test-subj': `workflowLibraryTemplateDetail-solution-${solution}`,
                                      }}
                                    />
                                  ) : (
                                    <EuiBadge key={`solution-${solution}`} color="hollow">
                                      {label}
                                    </EuiBadge>
                                  );
                                })}
                              </div>
                            </div>

                            <div css={styles.divider} />

                            <div
                              css={styles.infoBlock}
                              data-test-subj="workflowLibraryTemplateDetail-version"
                            >
                              <span css={styles.infoLabel}>
                                {i18n.translate('workflowsUi.library.templateDetail.versionLabel', {
                                  defaultMessage: 'Version',
                                })}
                              </span>
                              <span css={styles.infoValue}>{metadata.version}</span>
                            </div>
                          </EuiPanel>
                        </EuiFlexItem>

                        <EuiFlexItem grow={false}>
                          <p css={styles.description}>{metadata.description}</p>
                        </EuiFlexItem>
                        {installMode === 'catalog' ? (
                          <EuiFlexItem grow={false}>
                            <EuiFlexGroup direction="column" gutterSize="xs" alignItems="flexStart">
                              <EuiFlexItem grow={false}>
                                <EuiButtonEmpty
                                  size="s"
                                  flush="left"
                                  iconType="logoGithub"
                                  href={reportIssueUrl.toString()}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={reportIssueClicked}
                                  data-test-subj="workflowLibraryTemplateReportIssueLink"
                                >
                                  {i18n.translate(
                                    'workflowsUi.library.templateDetail.reportIssueButtonLabel',
                                    {
                                      defaultMessage: 'Report an issue with this template',
                                    }
                                  )}
                                </EuiButtonEmpty>
                              </EuiFlexItem>
                              <EuiFlexItem grow={false}>
                                <EuiButtonEmpty
                                  size="s"
                                  flush="left"
                                  iconType="pencil"
                                  href={`https://github.com/elastic/workflows/edit/main/${sourcePath}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={editTemplateClicked}
                                  data-test-subj="workflowLibraryTemplateEditLink"
                                >
                                  {i18n.translate(
                                    'workflowsUi.library.templateDetail.editTemplateButtonLabel',
                                    {
                                      defaultMessage: 'Edit this template',
                                    }
                                  )}
                                </EuiButtonEmpty>
                              </EuiFlexItem>
                            </EuiFlexGroup>
                          </EuiFlexItem>
                        ) : null}
                      </EuiFlexGroup>
                    </EuiFlexItem>
                  </EuiFlexGroup>
                </EuiFlexItem>
              )}

              <TemplateInstallSection
                // Remount on template change so form/touched state never leaks
                // from one template into another.
                key={metadata.slug}
                template={data}
                step={activeStep}
                onStepChange={setActiveStep}
                onPreviewValuesChange={setPreviewValues}
                previewYaml={previewYaml}
                installMode={installMode}
              />
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlexItem>

      {/* Preview panel: editor fills the height; the "Preview" pill floats on top. */}
      <EuiFlexItem css={styles.panel}>
        <div css={styles.previewBadge}>
          <EuiBadge
            color="warning"
            css={css(previewShadow)}
            style={{ padding: `0 ${euiTheme.size.l}` }}
          >
            {i18n.translate('workflowsUi.library.templateDetail.previewTitle', {
              defaultMessage: 'Preview',
            })}
          </EuiBadge>
        </div>

        <EuiFlexGroup direction="column" gutterSize="none" css={{ height: '100%' }}>
          <EuiFlexItem grow css={styles.editorInset}>
            {activePreviewView === 'graph' ? (
              <ReactFlowProvider>
                <WorkflowGraphCanvasWithoutProvider
                  workflow={workflow}
                  transformed={transformed}
                  isYamlValid={true}
                  selectedStepId={selectedGraphStepId}
                  onStepSelect={setSelectedGraphStepId}
                  canRunSteps={false}
                  renderStepIcon={renderStepIcon}
                  fitView={true}
                  fitViewOptions={{ padding: '13%', minZoom: 0.2, maxZoom: 1.2 }}
                  showZoomControls={true}
                />
              </ReactFlowProvider>
            ) : (
              <WorkflowYamlPreview
                yaml={previewYaml}
                height="100%"
                data-test-subj="workflowLibraryTemplateDetail-preview"
              />
            )}
          </EuiFlexItem>
        </EuiFlexGroup>
        {showGraphPreview ? (
          <WorkflowDetailBottomBar
            editorView={previewView}
            onEditorViewChange={changePreviewView}
            disableAutoCollapse={true}
          />
        ) : null}
        {activePreviewView === 'graph' && selectedPreviewTarget ? (
          <EuiFocusTrap returnFocus>
            <div
              ref={flyoutPanelRef}
              tabIndex={-1}
              onKeyDown={handleFlyoutKeyDown}
              css={{
                position: 'absolute',
                top: euiTheme.size.s,
                right: euiTheme.size.s,
                bottom: euiTheme.size.s,
                width: 420,
                zIndex: euiTheme.levels.flyout,
                boxShadow:
                  '0 0 2px 0 rgba(43, 57, 79, 0.16), 0 4px 13px 0 rgba(43, 57, 79, 0.12), 0 8px 17px 0 rgba(43, 57, 79, 0.07)',
                borderRadius: euiTheme.border.radius.medium,
                overflow: 'hidden',
                outline: 'none',
              }}
              data-test-subj="workflowLibraryTemplateDetailGraphFlyout"
            >
              <WorkflowVisualEditorFlyout
                target={selectedPreviewTarget}
                editorYaml={previewYaml}
                canExecuteWorkflow={false}
                isYamlValid={true}
                onClose={closeGraphPreviewTarget}
                onOpenInYaml={openGraphTargetInYaml}
                renderStepIcon={renderStepIcon}
              />
            </div>
          </EuiFocusTrap>
        ) : null}
      </EuiFlexItem>
    </EuiFlexGroup>
  );
});
TemplateDetail.displayName = 'TemplateDetail';
