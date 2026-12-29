/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { EuiFilterButton, EuiFilterGroup, EuiPopover } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { EXTERNAL_SOURCE_TYPES } from '@kbn/alerting-v2-schemas';
import type { ExternalSourceType } from '@kbn/alerting-v2-schemas';
import { InlineFilterPopover } from '@kbn/alerting-v2-episodes-ui/components/filters/inline_filter_popover';
import { EXTERNAL_SOURCE_TYPE_LABELS } from '../external_source_form/types';
import { ExternalSourceTypeIcon } from './external_source_type';

const TYPE_FILTER_LABEL = i18n.translate('xpack.alertingV2.externalSources.list.typeFilter.label', {
  defaultMessage: 'Source type',
});

const TYPE_FILTER_ARIA_LABEL = i18n.translate(
  'xpack.alertingV2.externalSources.list.typeFilter.ariaLabel',
  { defaultMessage: 'Filter external sources by type' }
);

const TYPE_FILTER_NO_OPTIONS = i18n.translate(
  'xpack.alertingV2.externalSources.list.typeFilter.noOptions',
  { defaultMessage: 'No external source types' }
);

const TYPE_FILTER_OPTIONS = EXTERNAL_SOURCE_TYPES.map((type) => ({
  label: EXTERNAL_SOURCE_TYPE_LABELS[type],
  value: type,
  prepend: <ExternalSourceTypeIcon type={type} />,
}));

interface ExternalSourceTypeFilterProps {
  selectedTypes: readonly ExternalSourceType[];
  onChange: (types: ExternalSourceType[]) => void;
}

/** A multi-select filter button that offers every external source type, with its icon and label. */
export const ExternalSourceTypeFilter = ({
  selectedTypes,
  onChange,
}: ExternalSourceTypeFilterProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const selectedValues = useMemo(() => [...selectedTypes], [selectedTypes]);
  const activeCount = selectedTypes.length;

  const toggle = useCallback(() => setIsOpen((open) => !open), []);
  const close = useCallback(() => setIsOpen(false), []);
  const handleSelectionChange = useCallback(
    (values: string[]) => {
      onChange(EXTERNAL_SOURCE_TYPES.filter((type) => values.includes(type)));
    },
    [onChange]
  );

  return (
    <EuiFilterGroup>
      <EuiPopover
        aria-label={TYPE_FILTER_ARIA_LABEL}
        button={
          <EuiFilterButton
            iconType="chevronSingleDown"
            iconSide="right"
            onClick={toggle}
            isSelected={isOpen}
            hasActiveFilters={activeCount > 0}
            numFilters={TYPE_FILTER_OPTIONS.length}
            numActiveFilters={activeCount > 0 ? activeCount : undefined}
            data-test-subj="externalSourcesTypeFilter-button"
          >
            {TYPE_FILTER_LABEL}
          </EuiFilterButton>
        }
        isOpen={isOpen}
        closePopover={close}
        anchorPosition="downLeft"
        panelPaddingSize="none"
      >
        <InlineFilterPopover
          options={TYPE_FILTER_OPTIONS}
          selectedValues={selectedValues}
          singleSelect={false}
          onSelectionChange={handleSelectionChange}
          emptyMessage={TYPE_FILTER_NO_OPTIONS}
          data-test-subj="externalSourcesTypeFilter-popover"
        />
      </EuiPopover>
    </EuiFilterGroup>
  );
};
