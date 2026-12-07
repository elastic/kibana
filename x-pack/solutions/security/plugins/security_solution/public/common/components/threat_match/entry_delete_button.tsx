/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';
import { EuiButtonIcon, EuiFlexItem, EuiToolTip } from '@elastic/eui';
import styled from 'styled-components';

import type { api_detection_engine_model_rule_schema_ThreatMappingEntry as ThreatMappingEntry } from '@kbn/security-solution-detection-common';
import * as i18n from './translations';

const MyFirstRowContainer = styled(EuiFlexItem)`
  padding-top: 20px;
`;

interface EntryDeleteButtonProps {
  entries: ThreatMappingEntry[];
  isOnlyItem: boolean;
  entryIndex: number;
  itemIndex: number;
  onDelete: (item: number) => void;
}

export const EntryDeleteButtonComponent = React.memo<EntryDeleteButtonProps>(
  ({ entries, isOnlyItem, entryIndex, itemIndex, onDelete }) => {
    const isDisabled: boolean =
      isOnlyItem &&
      entries.length === 1 &&
      itemIndex === 0 &&
      (entries[0].field == null || entries[0].field === '');

    const handleDelete = useCallback((): void => {
      onDelete(entryIndex);
    }, [onDelete, entryIndex]);

    const button = (
      <EuiToolTip content={i18n.DELETE_ENTRY_ARIA_LABEL} disableScreenReaderOutput>
        <EuiButtonIcon
          color="danger"
          iconType="trash"
          onClick={handleDelete}
          isDisabled={isDisabled}
          aria-label={i18n.DELETE_ENTRY_ARIA_LABEL}
          className="itemEntryDeleteButton"
          data-test-subj="itemEntryDeleteButton"
        />
      </EuiToolTip>
    );

    if (entryIndex === 0 && itemIndex === 0) {
      // This logic was added to work around it including the field
      // labels in centering the delete icon for the first row
      return (
        <MyFirstRowContainer grow={false} data-test-subj="firstRowDeleteButton">
          {button}
        </MyFirstRowContainer>
      );
    } else {
      return (
        <EuiFlexItem grow={false} data-test-subj="deleteButton">
          {button}
        </EuiFlexItem>
      );
    }
  }
);

EntryDeleteButtonComponent.displayName = 'EntryDeleteButton';
