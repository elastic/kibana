/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { ReactNode } from 'react';
import React from 'react';

import { EuiFlexGroup, EuiFlexItem, EuiText } from '@elastic/eui';
import { css } from '@emotion/react';
import type { CaseUI } from '../../../common';
import type { Observable } from '../../../common/types/domain/observable/v1';
import { AddObservable } from './add_observable';
import { ExtractObservablesSwitch } from '../case_settings/extract_observables_switch';
import { DefaultObservableTypesModal } from './default_observable_types_modal';
import { useCasesFeatures } from '../../common/use_cases_features';
import { useCasesContext } from '../cases_context/use_cases_context';
import { ObservablesBulkActions } from './observables_bulk_actions';
import * as i18n from './translations';
import { getTotalObservables, useObservablesLimit } from './observables_limit';

export interface ObservablesUtilityBarProps {
  caseData: CaseUI;
  /** How many observables match the search and filters, across every page. */
  totalObservables: number;
  /** A search or a type filter is set, so `totalObservables` counts the matches. */
  isFiltered: boolean;
  /** Filter controls shown before the count. */
  filters?: ReactNode;
  onExtractObservablesChanged: (isOn: boolean) => void;
  /** Currently selected observables for bulk operations. */
  selectedObservables: Observable[];
  /** Whether the current user may run workflows from this case. */
  canRunWorkflow: boolean;
  /** Clears the table selection after a successful bulk action. */
  onBulkActionSuccess?: () => void;
}

export const ObservablesUtilityBar = ({
  caseData,
  totalObservables,
  isFiltered,
  filters,
  onExtractObservablesChanged,
  selectedObservables,
  canRunWorkflow,
  onBulkActionSuccess,
}: ObservablesUtilityBarProps) => {
  const { permissions } = useCasesContext();
  const { isExtractObservablesEnabled, observablesAuthorized } = useCasesFeatures();
  const canUseBulkActions = canRunWorkflow || permissions.update;
  const observablesLimit = useObservablesLimit();
  const caseTotalObservables = getTotalObservables(caseData);

  return (
    // Wraps onto a second line when the controls don't fit, instead of squeezing the count.
    <EuiFlexGroup alignItems="center" gutterSize="s" wrap>
      {filters != null && <EuiFlexItem grow={false}>{filters}</EuiFlexItem>}
      <EuiFlexItem grow={false}>
        <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false} wrap>
          {/* Without a search or filter, the matches are every observable, which the usage counts. */}
          {isFiltered && totalObservables > 0 && (
            <EuiFlexItem grow={false}>
              <EuiText
                size="xs"
                color="subdued"
                data-test-subj="cases-observables-table-results-count"
              >
                {i18n.SHOWING_OBSERVABLES(totalObservables)}
              </EuiText>
            </EuiFlexItem>
          )}
          {caseTotalObservables > 0 && (
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued" data-test-subj="cases-observables-limit-usage">
                {caseTotalObservables > observablesLimit
                  ? i18n.OBSERVABLES_LIMIT_EXCEEDED_USAGE(caseTotalObservables, observablesLimit)
                  : i18n.OBSERVABLES_LIMIT_USAGE(caseTotalObservables, observablesLimit)}
              </EuiText>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      </EuiFlexItem>

      {/* Right-aligned on whichever line it lands. */}
      <EuiFlexItem
        grow={false}
        css={css`
          margin-inline-start: auto;
        `}
      >
        <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
          {canUseBulkActions && (
            <ObservablesBulkActions
              caseData={caseData}
              selectedObservables={selectedObservables}
              canRunWorkflow={canRunWorkflow}
              onActionSuccess={onBulkActionSuccess}
            />
          )}

          {permissions.update && observablesAuthorized && isExtractObservablesEnabled ? (
            <>
              <EuiFlexItem grow={false}>
                <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
                  <EuiFlexItem grow={false}>
                    <ExtractObservablesSwitch
                      disabled={false}
                      isEnabled={caseData.settings.extractObservables ?? false}
                      onSwitchChange={onExtractObservablesChanged}
                    />
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiText size="xs" data-test-subj="auto-extract-observables-text">
                      <p>{i18n.EXTRACT_OBSERVABLES_LABEL}</p>
                    </EuiText>
                  </EuiFlexItem>
                </EuiFlexGroup>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <DefaultObservableTypesModal />
              </EuiFlexItem>
            </>
          ) : null}

          <EuiFlexItem grow={false}>
            <AddObservable caseData={caseData} />
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

ObservablesUtilityBar.displayName = 'ObservablesUtilityBar';
