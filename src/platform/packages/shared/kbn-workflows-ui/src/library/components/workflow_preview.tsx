/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { EuiDelayRender, EuiFocusTrap, EuiLoadingSpinner, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import {
  getStepByNameFromNestedSteps,
  getTriggerName,
  type TransformResult,
  transformWorkflowToGraph,
  type WorkflowYaml,
} from '@kbn/workflows';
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
import { useWorkflowsUiServices, type WorkflowsUiServices } from '../../context';

export interface WorkflowPreviewProps {
  /** Workflow YAML to show. Invalid YAML shows in the YAML view only. */
  yaml: string;
  /** Called when the user switches between the graph and the YAML view. */
  onViewChange?: (view: WorkflowDetailBottomBarView) => void;
  className?: string;
  /** Root test subject. The YAML view and the step flyout add `-yaml` and `-stepFlyout`. */
  'data-test-subj'?: string;
}

interface ParsedWorkflow {
  workflow: WorkflowYaml;
  transformed: TransformResult;
}

/**
 * Parses the YAML into a graph-ready workflow. Returns `undefined` for invalid
 * YAML, or for a valid document with the wrong shape (e.g. `steps:` as a
 * mapping), which the graph cannot iterate.
 */
export const parseWorkflowForGraph = (
  yaml: string,
  getTriggerLabel?: (triggerType: string) => string
): ParsedWorkflow | undefined => {
  try {
    const parsed = parseYaml(yaml);
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !(parsed.steps === undefined || Array.isArray(parsed.steps)) ||
      !(parsed.triggers === undefined || Array.isArray(parsed.triggers))
    ) {
      return undefined;
    }
    const workflow = parsed as WorkflowYaml;
    return { workflow, transformed: transformWorkflowToGraph(workflow, getTriggerLabel) };
  } catch {
    return undefined;
  }
};

const renderStepIcon: RenderStepIcon = ({ stepType, isTrigger, size, color }) => (
  <TypeIcon type={stepType} kind={isTrigger ? 'trigger' : 'step'} size={size} color={color} />
);

/** Waits for the step and trigger registries, so the graph shows the correct icons and labels. */
const useWorkflowsExtensionsReady = (
  workflowsExtensions: WorkflowsUiServices['workflowsExtensions']
): boolean => {
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    let isMounted = true;
    setIsReady(false);
    // A failed registry load still shows the graph, with the built-in icons.
    const markReady = () => {
      if (isMounted) {
        setIsReady(true);
      }
    };
    workflowsExtensions.isReady().then(markReady, markReady);
    return () => {
      isMounted = false;
    };
  }, [workflowsExtensions]);

  return isReady;
};

/**
 * Read-only workflow preview with a graph / YAML toggle. Clicking a graph node
 * opens its step details. Requires a `WorkflowsUiServicesProvider` ancestor.
 */
export const WorkflowPreview = React.memo<WorkflowPreviewProps>(function WorkflowPreview({
  yaml,
  onViewChange,
  className,
  'data-test-subj': dataTestSubj = 'workflowPreview',
}) {
  const { euiTheme } = useEuiTheme();
  const { workflowsExtensions } = useWorkflowsUiServices();
  const isReady = useWorkflowsExtensionsReady(workflowsExtensions);

  // Fetch the lazy canvas chunk while the registries load, so the graph does not wait twice.
  useEffect(() => {
    preloadWorkflowGraphCanvas().catch(() => {
      // Harmless: the canvas requests its chunk again when it renders.
    });
  }, []);
  const [view, setView] = useState<WorkflowDetailBottomBarView>('graph');
  const [selectedStepId, setSelectedStepId] = useState<string | undefined>();
  const flyoutPanelRef = useRef<HTMLDivElement | null>(null);

  const getTriggerLabel = useCallback(
    (triggerType: string) =>
      getTriggerName(triggerType, workflowsExtensions.getTriggerDefinition(triggerType)?.title),
    [workflowsExtensions]
  );

  // Parse only after the registries load, so trigger labels come from them.
  const parsed = useMemo(
    () => (isReady ? parseWorkflowForGraph(yaml, getTriggerLabel) : undefined),
    [isReady, yaml, getTriggerLabel]
  );

  const activeView = parsed ? view : 'yaml';

  const changeView = useCallback(
    (next: WorkflowDetailBottomBarView) => {
      setView(next);
      if (next !== view) {
        onViewChange?.(next);
      }
    },
    [onViewChange, view]
  );

  const selectedTarget = useMemo<WorkflowVisualEditorFlyoutTarget | undefined>(() => {
    if (!selectedStepId || !parsed) {
      return undefined;
    }
    const { workflow, transformed } = parsed;
    const ref = transformed.nodeRefs[selectedStepId];
    if (!ref) {
      return undefined;
    }

    if (ref.kind === 'trigger') {
      const trigger = workflow.triggers?.[ref.triggerIndex];
      if (!trigger) {
        return undefined;
      }
      // Reuse the graph node's label so the flyout title matches the node.
      const node = transformed.nodes.find(({ id }) => id === selectedStepId);
      return {
        kind: 'trigger',
        triggerType: ref.triggerType,
        triggerLabel: node?.type === 'trigger' ? node.data.label : ref.triggerType,
        yamlSnippet: stringifyYaml({ triggers: [trigger] }).trimEnd(),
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
      yamlSnippet: stringifyYaml([step]).trimEnd(),
    };
  }, [selectedStepId, parsed]);

  const closeFlyout = useCallback(() => setSelectedStepId(undefined), []);
  const openTargetInYaml = useCallback(() => {
    changeView('yaml');
    closeFlyout();
  }, [changeView, closeFlyout]);
  const handleFlyoutKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeFlyout();
      }
    },
    [closeFlyout]
  );

  useEffect(() => {
    if (selectedTarget) {
      flyoutPanelRef.current?.focus();
    }
  }, [selectedTarget]);

  const styles = {
    root: css({
      position: 'relative',
      height: '100%',
      width: '100%',
    }),
    loading: css({
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      height: '100%',
    }),
    flyout: css({
      position: 'absolute',
      top: euiTheme.size.s,
      right: euiTheme.size.s,
      bottom: euiTheme.size.s,
      width: 420,
      maxWidth: `calc(100% - ${euiTheme.size.base})`,
      zIndex: euiTheme.levels.flyout,
      boxShadow:
        '0 0 2px 0 rgba(43, 57, 79, 0.16), 0 4px 13px 0 rgba(43, 57, 79, 0.12), 0 8px 17px 0 rgba(43, 57, 79, 0.07)',
      borderRadius: euiTheme.border.radius.medium,
      overflow: 'hidden',
      outline: 'none',
    }),
  };

  if (!isReady) {
    return (
      <div css={[styles.root, styles.loading]} className={className} data-test-subj={dataTestSubj}>
        {/* Delayed, so registries that resolve at once never flash a spinner. */}
        <EuiDelayRender delay={300}>
          <EuiLoadingSpinner size="xl" data-test-subj={`${dataTestSubj}-loading`} />
        </EuiDelayRender>
      </div>
    );
  }

  return (
    <div css={styles.root} className={className} data-test-subj={dataTestSubj}>
      {activeView === 'graph' && parsed ? (
        <ReactFlowProvider>
          <WorkflowGraphCanvasWithoutProvider
            workflow={parsed.workflow}
            transformed={parsed.transformed}
            isYamlValid={true}
            selectedStepId={selectedStepId}
            onStepSelect={setSelectedStepId}
            canRunSteps={false}
            renderStepIcon={renderStepIcon}
            fitView={true}
            fitViewOptions={{ padding: '13%', minZoom: 0.2, maxZoom: 1.2 }}
            showZoomControls={true}
          />
        </ReactFlowProvider>
      ) : (
        <WorkflowYamlPreview yaml={yaml} height="100%" data-test-subj={`${dataTestSubj}-yaml`} />
      )}
      <WorkflowDetailBottomBar
        editorView={activeView}
        onEditorViewChange={changeView}
        disableAutoCollapse={true}
        showViewToggle={Boolean(parsed)}
      />
      {activeView === 'graph' && selectedTarget ? (
        <EuiFocusTrap returnFocus>
          <div
            ref={flyoutPanelRef}
            tabIndex={-1}
            onKeyDown={handleFlyoutKeyDown}
            css={styles.flyout}
            data-test-subj={`${dataTestSubj}-stepFlyout`}
          >
            <WorkflowVisualEditorFlyout
              target={selectedTarget}
              editorYaml={yaml}
              canExecuteWorkflow={false}
              isYamlValid={true}
              onClose={closeFlyout}
              onOpenInYaml={openTargetInYaml}
              renderStepIcon={renderStepIcon}
            />
          </div>
        </EuiFocusTrap>
      ) : null}
    </div>
  );
});
WorkflowPreview.displayName = 'WorkflowPreview';
