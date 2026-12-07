/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem, EuiText, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { i18n } from '@kbn/i18n';
import type { Step, WorkflowExecutionHistoryModel } from '@kbn/workflows';
import { collectAllSteps } from '@kbn/workflows';
import { getBaseConnectorType } from '@kbn/workflows-ui';
import type { WorkflowTrigger } from '../../../../common/lib/trigger_types';
import * as commonI18n from '../../../../common/translations';
import { getWorkflowNextExecutionTime } from '../../../lib/next_execution_time';
import { StepIcon } from '../../../shared/ui/step_icons/step_icon';
import { useGetFormattedDateTime } from '../../../shared/ui/use_formatted_date';
import { triggerSchemas } from '../../../trigger_schemas';
import { PopoverItems } from '../../../widgets/worflows_triggers_list/popover_items';
import { TriggerIcon } from '../../../widgets/worflows_triggers_list/worflows_triggers_list';
import { getStepTypeLabel } from '../../../widgets/workflows_step_types_list/workflows_step_types_list';

const ICON_SIZE = 16;
const ICON_GAP = 16; // matches gutterSize="m"
const OVERFLOW_BADGE_WIDTH = 36;
const DIVIDER_WIDTH = 1;
const MAX_VISIBLE_STEP_ICONS = 6;

const calculateVisibleStepCount = ({
  containerWidth,
  totalSteps,
  hasTriggerIcon,
  hasTriggerOverflow,
  hasDivider,
}: {
  containerWidth: number;
  totalSteps: number;
  hasTriggerIcon: boolean;
  hasTriggerOverflow: boolean;
  hasDivider: boolean;
}): number => {
  if (totalSteps === 0) return 0;
  if (containerWidth <= 0) return Math.min(totalSteps, MAX_VISIBLE_STEP_ICONS);

  // Sum of fixed-width prefix elements + the gaps that follow each one (the
  // gap separates that element from whatever comes next, including steps).
  let prefixWidth = 0;
  if (hasTriggerIcon) prefixWidth += ICON_SIZE + ICON_GAP;
  if (hasTriggerOverflow) prefixWidth += OVERFLOW_BADGE_WIDTH + ICON_GAP;
  if (hasDivider) prefixWidth += DIVIDER_WIDTH + ICON_GAP;

  const availableForSteps = containerWidth - prefixWidth;
  const cap = Math.min(totalSteps, MAX_VISIBLE_STEP_ICONS);

  // Try to fit all steps without an overflow badge.
  if (cap >= totalSteps) {
    const allFit = cap * (ICON_SIZE + ICON_GAP) - ICON_GAP;
    if (availableForSteps >= allFit) return totalSteps;
  }

  // Need an overflow badge — reserve room for it and split what's left.
  const availableForIcons = availableForSteps - OVERFLOW_BADGE_WIDTH - ICON_GAP;
  if (availableForIcons < ICON_SIZE) return Math.max(0, Math.min(1, cap));
  return Math.max(
    1,
    Math.min(Math.floor((availableForIcons + ICON_GAP) / (ICON_SIZE + ICON_GAP)), cap)
  );
};

interface Props {
  triggers: WorkflowTrigger[];
  steps: Step[];
  history: WorkflowExecutionHistoryModel[];
  /** The workflow `settings.timezone`, the zone of an `rrule` trigger that has no `tzid`. */
  timezone?: string;
}

export const WorkflowTriggersAndSteps = React.memo((props: Props) => {
  const { triggers, steps, history, timezone } = props;
  const { euiTheme } = useEuiTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const getFormattedDateTime = useGetFormattedDateTime();

  // The RRule evaluation walks from `dtstart`, so it runs only when a tooltip opens: not on render,
  // not on selection changes, and never from a cached value that has since elapsed.
  const getNextExecution = useCallback(() => {
    const nextExecutionTime = getWorkflowNextExecutionTime(triggers, history, timezone);
    return nextExecutionTime ? getFormattedDateTime(nextExecutionTime) : undefined;
  }, [triggers, history, timezone, getFormattedDateTime]);

  const uniqueStepBaseTypes = useMemo(() => {
    const allSteps = collectAllSteps(steps);
    const seen = new Set<string>();
    const result: string[] = [];
    for (const step of allSteps) {
      const baseType = getBaseConnectorType(step.type);
      if (!seen.has(baseType)) {
        seen.add(baseType);
        result.push(baseType);
      }
    }
    return result;
  }, [steps]);

  const hasTriggers = triggers.length > 0;
  const hasSteps = uniqueStepBaseTypes.length > 0;
  const [firstTrigger, ...restOfTriggers] = triggers;
  const triggerHasOverflow = restOfTriggers.length > 0;
  const hasDivider = hasTriggers && hasSteps;

  useLayoutEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    const update = () => {
      const width = node.getBoundingClientRect().width;
      if (width > 0) setContainerWidth(width);
    };
    const rafId = requestAnimationFrame(update);
    const observer = new ResizeObserver(() => requestAnimationFrame(update));
    observer.observe(node);
    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, []);

  const visibleStepCount = calculateVisibleStepCount({
    containerWidth,
    totalSteps: uniqueStepBaseTypes.length,
    hasTriggerIcon: hasTriggers,
    hasTriggerOverflow: triggerHasOverflow,
    hasDivider,
  });
  const visibleSteps = uniqueStepBaseTypes.slice(0, visibleStepCount);
  const stepHasOverflow = visibleStepCount < uniqueStepBaseTypes.length;

  if (!hasTriggers && !hasSteps) {
    return null;
  }

  const dividerStyle = css`
    flex: 0 0 ${DIVIDER_WIDTH}px;
    align-self: center;
    width: ${DIVIDER_WIDTH}px;
    height: ${ICON_SIZE}px;
    background-color: ${euiTheme.colors.borderBaseSubdued};
  `;

  return (
    <div
      ref={containerRef}
      css={css`
        width: 100%;
        overflow: hidden;
      `}
    >
      <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false} wrap={false}>
        {hasTriggers && (
          <EuiFlexItem grow={false}>
            <TriggerIcon
              triggerType={firstTrigger.type}
              getNextExecution={firstTrigger.type === 'scheduled' ? getNextExecution : undefined}
            />
          </EuiFlexItem>
        )}
        {triggerHasOverflow && (
          <EuiFlexItem grow={false}>
            <PopoverItems
              items={triggers}
              popoverTitle={commonI18n.TRIGGERS_LIST_TITLE}
              popoverButtonTitle={`+${restOfTriggers.length}`}
              dataTestPrefix="triggers"
              renderItem={(trigger, idx) => (
                <EuiFlexGroup
                  key={`${trigger.type}-${idx}`}
                  alignItems="center"
                  gutterSize="s"
                  responsive={false}
                >
                  <EuiFlexItem grow={false}>
                    <TriggerIcon
                      triggerType={trigger.type}
                      getNextExecution={trigger.type === 'scheduled' ? getNextExecution : undefined}
                      showLabelInTooltip={false}
                    />
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiText size="s">{triggerSchemas.getTriggerName(trigger.type)}</EuiText>
                  </EuiFlexItem>
                </EuiFlexGroup>
              )}
            />
          </EuiFlexItem>
        )}
        {hasDivider && <EuiFlexItem grow={false} css={dividerStyle} />}
        {visibleSteps.map((baseType) => (
          <EuiFlexItem grow={false} key={baseType}>
            <StepIcon
              stepType={baseType}
              executionStatus={undefined}
              size="m"
              title={getStepTypeLabel(baseType)}
            />
          </EuiFlexItem>
        ))}
        {stepHasOverflow && (
          <EuiFlexItem grow={false}>
            <PopoverItems
              items={uniqueStepBaseTypes}
              popoverTitle={i18n.translate('workflows.stepTypesList.title', {
                defaultMessage: 'Step types',
              })}
              popoverButtonTitle={`+${uniqueStepBaseTypes.length - visibleStepCount}`}
              dataTestPrefix="stepTypes"
              renderItem={(baseType, idx) => (
                <EuiFlexGroup
                  key={`${baseType}-${idx}`}
                  alignItems="center"
                  gutterSize="xs"
                  responsive={false}
                >
                  <EuiFlexItem grow={false}>
                    <StepIcon stepType={baseType} executionStatus={undefined} size="s" />
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiText size="s">{getStepTypeLabel(baseType)}</EuiText>
                  </EuiFlexItem>
                </EuiFlexGroup>
              )}
            />
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    </div>
  );
});
WorkflowTriggersAndSteps.displayName = 'WorkflowTriggersAndSteps';
