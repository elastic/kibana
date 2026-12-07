/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import {
  EuiFilterButton,
  EuiNotificationBadge,
  EuiPopover,
  EuiSelectable,
  EuiText,
  useEuiTheme,
  type EuiSelectableOption,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import { useFetchInvestigationServices } from '../../data/investigations/use_fetch_investigation_services';

const SERVICE_LABEL = i18n.translate('xpack.nightshift.serviceFilter.label', {
  defaultMessage: 'Service',
});
const SEARCH_PLACEHOLDER = i18n.translate('xpack.nightshift.serviceFilter.searchPlaceholder', {
  defaultMessage: 'Search services',
});
const EMPTY = i18n.translate('xpack.nightshift.serviceFilter.empty', {
  defaultMessage: 'No services yet',
});

interface ServiceFilterProps {
  selected: string[];
  onChange: (selected: string[]) => void;
  testSubject: string;
}

/** Filter by impacted service, each with how many investigations it has. */
export const ServiceFilter = ({ selected, onChange, testSubject }: ServiceFilterProps) => {
  const { euiTheme } = useEuiTheme();
  const [isOpen, setIsOpen] = useState(false);
  const { services, isLoading } = useFetchInvestigationServices();

  const options = useMemo<Array<EuiSelectableOption<{ value?: string }>>>(() => {
    const countOf = new Map(services.map(({ service, count }) => [service, count]));
    // A selected service stays listed even when no investigation in the list has it now.
    const names = new Set([...countOf.keys(), ...selected]);
    return [...names]
      .map((name) => ({ name, count: countOf.get(name) ?? 0 }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .map(({ name, count }) => ({
        key: name,
        value: name,
        label: name,
        checked: selected.includes(name) ? ('on' as const) : undefined,
        append: (
          <EuiNotificationBadge color="subdued" size="s">
            {count}
          </EuiNotificationBadge>
        ),
        'data-test-subj': `${testSubject}Option-${name}`,
      }));
  }, [services, selected, testSubject]);

  return (
    <EuiPopover
      aria-label={SERVICE_LABEL}
      button={
        <EuiFilterButton
          data-test-subj={`${testSubject}Button`}
          iconType="chevronSingleDown"
          isSelected={isOpen}
          numFilters={services.length}
          hasActiveFilters={selected.length > 0}
          numActiveFilters={selected.length}
          onClick={() => setIsOpen((current) => !current)}
        >
          {SERVICE_LABEL}
        </EuiFilterButton>
      }
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
    >
      <EuiSelectable<{ value?: string }>
        aria-label={SERVICE_LABEL}
        searchable
        searchProps={{
          placeholder: SEARCH_PLACEHOLDER,
          compressed: true,
          'data-test-subj': `${testSubject}Search`,
        }}
        options={options}
        isLoading={isLoading}
        emptyMessage={
          <EuiText size="s" color="subdued" textAlign="center">
            {EMPTY}
          </EuiText>
        }
        onChange={(next) =>
          onChange(
            next
              .filter(({ checked, value }) => checked === 'on' && value)
              .map(({ value }) => value as string)
          )
        }
        listProps={{ isVirtualized: options.length > 50, bordered: false }}
        height={options.length > 8 ? 320 : undefined}
      >
        {(list, search) => (
          <div
            css={css`
              inline-size: ${euiTheme.base * 20}px;
            `}
          >
            <div
              css={css`
                padding: ${euiTheme.size.s};
              `}
            >
              {search}
            </div>
            {list}
          </div>
        )}
      </EuiSelectable>
    </EuiPopover>
  );
};
