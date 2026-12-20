/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { EuiFormControlLayoutProps, EuiSelectableOption } from '@elastic/eui';
import {
  EuiButtonEmpty,
  EuiFormControlLayout,
  EuiIcon,
  EuiInputPopover,
  EuiSelectable,
} from '@elastic/eui';
import { useMultiSuperSelectStyles } from './use_multi_super_select_styles';

interface MultiSuperSelect<T> {
  prepend: EuiFormControlLayoutProps['prepend'];
  inputDisplay: React.JSX.Element | string;
  options: Array<EuiSelectableOption<T>>;
  onOptionsChange?: (options: Array<EuiSelectableOption<T>>) => void;
  'aria-label'?: string;
}

export const MultiSuperSelect = <T = string,>({
  prepend,
  inputDisplay,
  options,
  onOptionsChange,
  'aria-label': ariaLabel,
}: MultiSuperSelect<T>) => {
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);

  const styles = useMultiSuperSelectStyles(isPopoverOpen);

  const closePopover = () => setIsPopoverOpen(false);

  const onPopoverButtonClick = () => setIsPopoverOpen((prev) => !prev);

  const popoverButton = (
    <EuiFormControlLayout prepend={prepend} compressed fullWidth>
      <EuiButtonEmpty
        onClick={onPopoverButtonClick}
        css={styles.control}
        aria-label={ariaLabel}
        aria-expanded={isPopoverOpen}
      >
        {inputDisplay}
        <EuiIcon
          type="chevronSingleDown"
          aria-hidden="true"
          css={styles.arrow}
          data-test-subj="mlMultiSuperSelectArrow"
        />
      </EuiButtonEmpty>
    </EuiFormControlLayout>
  );

  // Handle changes to the options
  const handleOptionsChange = (newOptions: Array<EuiSelectableOption<T>>) => {
    if (onOptionsChange) {
      onOptionsChange(newOptions);
    }
  };

  return (
    <EuiInputPopover input={popoverButton} isOpen={isPopoverOpen} closePopover={closePopover}>
      <EuiSelectable
        options={options}
        onChange={handleOptionsChange}
        listProps={{
          showIcons: true,
        }}
      >
        {(list) => <>{list}</>}
      </EuiSelectable>
    </EuiInputPopover>
  );
};
