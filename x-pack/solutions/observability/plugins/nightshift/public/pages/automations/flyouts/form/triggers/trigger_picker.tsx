/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useRef, useState } from 'react';
import { getEbtProps } from '@kbn/ebt-click';
import {
  EuiIcon,
  EuiPopover,
  EuiPopoverTitle,
  EuiSelectable,
  useEuiTheme,
  type EuiSelectableOption,
} from '@elastic/eui';
import {
  NIGHTSHIFT_EBT_ACTIONS,
  NIGHTSHIFT_EBT_ELEMENTS,
} from '../../../../../common/ebt_constants';
import type { SlackTriggerKind, TriggerFormValues } from '../automation_form_values';
import { triggerLabels } from './translations';
import {
  slackTriggerLabels,
  triggerTypeIcons,
  triggerTypeLabels,
} from '../../../utils/trigger_display';

export const TriggerPicker = ({
  button,
  current,
  onSelect,
}: {
  button: (toggle: () => void) => React.ReactElement;
  current?: TriggerFormValues['kind'];
  onSelect: (kind: TriggerFormValues['kind']) => void;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const { euiTheme } = useEuiTheme();
  const listRef = useRef<HTMLDivElement>(null);
  const skipBridgedClick = useRef(false);
  const groupLabelCss = { paddingInline: euiTheme.size.s };
  const options: Array<EuiSelectableOption<{ kind?: TriggerFormValues['kind'] }>> = [
    { label: triggerLabels.elastic, isGroupLabel: true, css: groupLabelCss },
    {
      label: triggerTypeLabels.alertTriggered,
      kind: 'alert',
      prepend: <EuiIcon type={triggerTypeIcons.alertTriggered} aria-hidden={true} />,
    },
    {
      label: triggerTypeLabels.significantEventRaised,
      kind: 'significant_event',
      prepend: <EuiIcon type={triggerTypeIcons.significantEventRaised} aria-hidden={true} />,
    },
    { label: triggerLabels.slack, isGroupLabel: true, css: groupLabelCss },
    ...(Object.keys(slackTriggerLabels) as SlackTriggerKind[]).map((kind) => ({
      label: slackTriggerLabels[kind],
      kind,
      prepend: <EuiIcon type="logoSlack" aria-hidden={true} />,
    })),
    { label: triggerTypeLabels.scheduled, isGroupLabel: true, css: groupLabelCss },
    {
      label: triggerLabels.every,
      kind: 'every',
      prepend: <EuiIcon type="calendar" aria-hidden={true} />,
    },
  ].map((option) => ({
    ...option,
    ...('kind' in option && option.kind
      ? getEbtProps({
          action: NIGHTSHIFT_EBT_ACTIONS.SELECT_AUTOMATION_TRIGGER,
          element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_FORM,
          detail: option.kind,
        })
      : {}),
    checked: 'kind' in option && option.kind === current ? 'on' : undefined,
  })) as Array<EuiSelectableOption<{ kind?: TriggerFormValues['kind'] }>>;

  return (
    <EuiPopover
      aria-label={triggerLabels.addTrigger}
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
      button={button(() => {
        skipBridgedClick.current = false;
        setIsOpen((open) => !open);
      })}
    >
      <EuiSelectable
        aria-label={triggerLabels.addTrigger}
        searchable
        singleSelection
        searchProps={{ placeholder: triggerLabels.searchTriggers, compressed: true }}
        noMatchesMessage={triggerLabels.noTriggers}
        options={options}
        onChange={(_options, event, changed) => {
          if (event.type === 'click' && skipBridgedClick.current) {
            skipBridgedClick.current = false;
            return;
          }
          if (event.type === 'keydown') {
            skipBridgedClick.current = true;
            listRef.current
              ?.querySelector<HTMLElement>(`[data-ebt-detail="${changed.kind}"]`)
              ?.click();
          }
          if (changed.kind) onSelect(changed.kind);
          setIsOpen(false);
        }}
        listProps={{ bordered: false, showIcons: false, paddingSize: 's', isVirtualized: false }}
      >
        {(list, search) => (
          <div ref={listRef} css={{ width: 280 }}>
            <EuiPopoverTitle paddingSize="s">{search}</EuiPopoverTitle>
            {list}
          </div>
        )}
      </EuiSelectable>
    </EuiPopover>
  );
};
