/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem, EuiIcon, EuiLoadingSpinner, EuiText } from '@elastic/eui';
import { css } from '@emotion/react';
import React, { Suspense } from 'react';
import { i18n as i18nTranslate } from '@kbn/i18n';
import { isTriggerType } from '@kbn/workflows';
import { PopoverItems } from './popover_items';
import * as i18n from '../../../common/translations';
import { withTooltip } from '../../shared/ui/with_tooltip';
import { triggerSchemas } from '../../trigger_schemas';

interface WorkflowsTriggersListProps {
  triggers: Array<{ type: string }>;
}

const TRIGGERS_ICONS: Record<string, string> = {
  alert: 'warning',
  manual: 'play',
  scheduled: 'clock',
};

const DEFAULT_TRIGGER_ICON = 'bolt';

const CONTAINER_BREAKPOINT_HIDE = '700px';

const triggersListStyles = {
  container: css({
    maxWidth: '100%',
    minWidth: 0,
  }),
  textContainer: css({
    minWidth: 0,
    overflow: 'hidden',
    flexShrink: 1,
    [`@container (max-width: ${CONTAINER_BREAKPOINT_HIDE})`]: {
      display: 'none',
    },
  }),
  text: css({
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  }),
};

function getTriggerIconType(triggerType: string): string | React.ComponentType {
  if (isTriggerType(triggerType) && TRIGGERS_ICONS[triggerType]) {
    return TRIGGERS_ICONS[triggerType];
  }
  const definition = triggerSchemas.getTriggerDefinition(triggerType);
  if (definition?.icon) {
    return definition.icon;
  }
  return DEFAULT_TRIGGER_ICON;
}

const triggerIconAnchorStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  lineHeight: 0,
});

interface TriggerIconProps {
  triggerType: string;
  /** Called only while the tooltip is open, so the schedule is evaluated lazily and never goes stale. */
  getNextExecution?: () => string | undefined;
  showLabelInTooltip?: boolean;
}

const NextExecutionTooltipContent = ({
  label,
  showLabel,
  getNextExecution,
}: {
  label: string;
  showLabel: boolean;
  getNextExecution: () => string | undefined;
}) => {
  const nextExecution = getNextExecution();
  return (
    <>
      {(showLabel || !nextExecution) && <div>{label}</div>}
      {nextExecution && (
        <div>
          {i18nTranslate.translate('workflows.triggers.nextExecution.tooltip', {
            defaultMessage: 'Next execution: {date}',
            values: { date: nextExecution },
          })}
        </div>
      )}
    </>
  );
};

export function TriggerIcon({
  triggerType,
  getNextExecution,
  showLabelInTooltip = true,
}: TriggerIconProps) {
  const icon = getTriggerIconType(triggerType);
  const label = triggerSchemas.getTriggerName(triggerType);
  const iconNode =
    typeof icon === 'string' ? (
      <EuiIcon type={icon} size="m" title={label} />
    ) : (
      <Suspense fallback={<EuiLoadingSpinner size="s" />}>
        <EuiIcon type={icon} size="m" title={label} />
      </Suspense>
    );

  if (getNextExecution) {
    return withTooltip(
      iconNode,
      <NextExecutionTooltipContent
        label={label}
        showLabel={showLabelInTooltip}
        getNextExecution={getNextExecution}
      />
    );
  }

  if (showLabelInTooltip) {
    return withTooltip(iconNode, label);
  }

  return <span css={triggerIconAnchorStyle}>{iconNode}</span>;
}

export const WorkflowsTriggersList = ({ triggers }: WorkflowsTriggersListProps) => {
  if (triggers.length === 0) {
    return (
      <EuiFlexGroup
        alignItems="center"
        gutterSize="xs"
        responsive={false}
        wrap={false}
        css={triggersListStyles.container}
      >
        <EuiFlexItem grow={false}>
          <EuiIcon type="crossCircle" size="m" aria-hidden={true} />
        </EuiFlexItem>
        <EuiFlexItem grow={false} css={triggersListStyles.textContainer}>
          <EuiText size="s" color="subdued" css={triggersListStyles.text}>
            {'No triggers'}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    );
  }

  const [firstTrigger, ...restOfTriggers] = triggers;

  return (
    <EuiFlexGroup
      alignItems="center"
      gutterSize="xs"
      responsive={false}
      wrap={false}
      css={triggersListStyles.container}
    >
      <EuiFlexItem grow={false}>
        <TriggerIcon triggerType={firstTrigger.type} />
      </EuiFlexItem>
      {restOfTriggers.length > 0 && (
        <EuiFlexItem grow={false}>
          <PopoverItems
            items={triggers}
            popoverTitle={i18n.TRIGGERS_LIST_TITLE}
            popoverButtonTitle={`+${restOfTriggers.length.toString()}`}
            dataTestPrefix="triggers"
            renderItem={(trigger, idx) => (
              <EuiFlexGroup
                key={`${trigger.type}-${idx}`}
                alignItems="center"
                gutterSize="s"
                responsive={false}
              >
                <EuiFlexItem grow={false}>
                  <TriggerIcon triggerType={trigger.type} />
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiText size="s">{triggerSchemas.getTriggerName(trigger.type)}</EuiText>
                </EuiFlexItem>
              </EuiFlexGroup>
            )}
          />
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};
