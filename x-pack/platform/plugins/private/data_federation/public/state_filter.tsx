/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React, { useState } from 'react';
import type { EuiSelectableOption, Query } from '@elastic/eui';
import { EuiFilterButton, EuiPopover, EuiSelectable } from '@elastic/eui';
import { mainTranslations } from './main_i18n';

export const STATE_FIELD = 'state';

const STATE_FILTER_PANEL_WIDTH = 150;

/** Props the search bar passes to a `custom_component` filter. */
interface StateFilterProps {
  query: Query;
  onChange?: (query: Query) => void;
}

const STATE_VALUES = ['open', 'closed'] as const;
type StateValue = (typeof STATE_VALUES)[number];

const STATE_LABELS: Record<StateValue, string> = {
  open: mainTranslations.columns.dataSets.stateOpen,
  closed: mainTranslations.columns.dataSets.stateClosed,
};

/**
 * Single-select Open/Closed filter for the `state` field. A custom search bar filter because
 * `field_value_selection` has no public option to narrow its popover.
 */
export const StateFilter: FunctionComponent<StateFilterProps> = ({ query, onChange }) => {
  const [isOpen, setIsOpen] = useState(false);

  const options: EuiSelectableOption[] = STATE_VALUES.map((value) => ({
    label: STATE_LABELS[value],
    key: value,
    checked: query.getSimpleFieldClause(STATE_FIELD, value) ? 'on' : undefined,
  }));
  const isActive = query.hasSimpleFieldClause(STATE_FIELD);

  return (
    <EuiPopover
      button={
        <EuiFilterButton
          iconType="chevronSingleDown"
          iconSide="right"
          isSelected={isOpen}
          hasActiveFilters={isActive}
          numActiveFilters={isActive ? 1 : undefined}
          grow
          onClick={() => setIsOpen((current) => !current)}
          data-test-subj="dataFederationStateFilterButton"
        >
          {mainTranslations.filters.state}
        </EuiFilterButton>
      }
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
      panelStyle={{ inlineSize: STATE_FILTER_PANEL_WIDTH }}
      anchorPosition="downCenter"
    >
      <EuiSelectable
        aria-label={mainTranslations.filters.state}
        singleSelection
        options={options}
        listProps={{ isVirtualized: false, paddingSize: 's', showIcons: false }}
        onChange={(_options, _event, changedOption) => {
          const value = changedOption.key as StateValue;
          const withoutState = query.removeSimpleFieldClauses(STATE_FIELD);
          setIsOpen(false);
          onChange?.(
            changedOption.checked === 'on'
              ? withoutState.addSimpleFieldValue(STATE_FIELD, value, true, 'exact')
              : withoutState
          );
        }}
      >
        {(list) => list}
      </EuiSelectable>
    </EuiPopover>
  );
};
