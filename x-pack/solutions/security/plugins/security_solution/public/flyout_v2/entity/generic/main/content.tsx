/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  ASSET_INVENTORY_APP_NAME,
  ASSET_INVENTORY_CRITICALITY_ASSIGNED_MANUAL,
  uiMetricService,
} from '@kbn/cloud-security-posture-common/utils/ui_metrics';
import { FormattedMessage } from '@kbn/i18n-react';
import { EuiTitle, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { getFlattenedObject } from '@kbn/std';
import { METRIC_TYPE } from '@kbn/analytics';
import type { GenericEntityRecord } from '../../../../asset_inventory/types/generic_entity_record';
import { EntityType } from '../../../../../common/entity_analytics/types';
import {
  EntityDetailsLeftPanelTab,
  type EntityDetailsPath,
} from '../../../shared/components/left_panel_header';
import type { IdentityFields } from '../../../shared/utils/document_utils';
import { EntityInsight } from '../../../../cloud_security_posture/components/entity_insight';
import { useExpandSection } from '../../../shared/hooks/use_expand_section';
import { GENERIC_FLYOUT_STORAGE_KEYS } from './constants';
import { FieldsTable, usePinnedFields } from './components/fields_table';
import { ExpandableSection } from '../../../shared/components/expandable_section';
import { FlyoutBody } from '../../../shared/components/flyout_body';
import { ExpandablePanel } from '../../../shared/components/expandable_panel';
import { AssetCriticalityAccordion } from '../../../../entity_analytics/components/asset_criticality/asset_criticality_selector';

const defaultPinnedFields = [
  'entity.name',
  'entity.id',
  'entity.category',
  'entity.type',
  'asset.criticality',
  'user.name',
  'user.email',
  'host.name',
  'host.os',
  'cloud.account.id',
  'cloud.region',
  'cloud.account.name',
];

interface GenericEntityFlyoutContentProps {
  source: GenericEntityRecord;
  openGenericEntityDetailsPanelByPath: (path: EntityDetailsPath) => void;
  identityFields: IdentityFields;
  onAssetCriticalityChange: () => void;
  /**
   * Overrides forwarded to the underlying {@link FlyoutBody} (e.g. `panelProps` for compact spacing
   * in the EUI system flyout). Legacy callers omit this and keep the default.
   */
  flyoutBodyProps?: Omit<React.ComponentProps<typeof FlyoutBody>, 'children'>;
  /**
   * When true, hides the "open in tool" header icons on the section panels. Used by the new EUI
   * system flyout, where sections are opened via {@link openGenericEntityDetailsPanelByPath}.
   */
  hideHeaderIcons?: boolean;
  /** Scope the flyout was opened from; a scope that pins a time range bounds the insights alert count. */
  scopeId?: string;
}

export const GenericEntityFlyoutContent = ({
  source,
  openGenericEntityDetailsPanelByPath,
  identityFields,
  onAssetCriticalityChange,
  flyoutBodyProps,
  hideHeaderIcons = false,
  scopeId,
}: GenericEntityFlyoutContentProps) => {
  const { euiTheme } = useEuiTheme();
  const entityDisplayValue = Object.values(identityFields)[0] ?? '';

  const fieldsSectionExpandedState = useExpandSection({
    title: 'fields',
    defaultValue: true,
    storageKey: GENERIC_FLYOUT_STORAGE_KEYS.OVERVIEW_FIELDS_SECTION,
  });

  const { pinnedFields } = usePinnedFields(GENERIC_FLYOUT_STORAGE_KEYS.OVERVIEW_FIELDS_TABLE_PINS);

  const filteredDocument = useMemo(() => {
    if (!source) return {};

    const flattenedDocument = getFlattenedObject(source);

    const filtered = Object.entries(flattenedDocument).reduce(
      (acc: Record<string, unknown>, [key, value]) => {
        if (pinnedFields?.includes(key)) {
          acc[key] = value;
        }
        return acc;
      },
      {}
    );

    return filtered;
  }, [source, pinnedFields]);

  return (
    <FlyoutBody {...flyoutBodyProps}>
      <AssetCriticalityAccordion
        entity={{
          name: entityDisplayValue as string,
          type: EntityType.generic,
        }}
        onChange={() => {
          uiMetricService.trackUiMetric(
            METRIC_TYPE.CLICK,
            ASSET_INVENTORY_CRITICALITY_ASSIGNED_MANUAL,
            ASSET_INVENTORY_APP_NAME
          );
          onAssetCriticalityChange();
        }}
      />
      <EntityInsight
        identityFields={identityFields}
        isPreviewMode={false}
        openDetailsPanel={openGenericEntityDetailsPanelByPath}
        entityType={EntityType.generic}
        hideHeaderIcons={hideHeaderIcons}
        scopeId={scopeId}
      />
      <ExpandableSection
        title={
          <FormattedMessage
            id="xpack.securitySolution.genericEntityFlyout.flyoutContent.expandableSection.fieldsLabel"
            defaultMessage="Fields"
          />
        }
        expanded={fieldsSectionExpandedState}
        localStorageKey={GENERIC_FLYOUT_STORAGE_KEYS.OVERVIEW_FIELDS_SECTION}
        sectionId={'fields'}
      >
        <ExpandablePanel
          header={{
            iconType: 'chevronLimitLeft',
            title: (
              <EuiTitle
                css={css`
                  font-weight: ${euiTheme.font.weight.semiBold};
                `}
              >
                <FormattedMessage
                  id="xpack.securitySolution.genericEntityFlyout.flyoutContent.expandablePanel.highlightedFieldsLabel"
                  defaultMessage="Highlighted Fields"
                />
              </EuiTitle>
            ),
            link: {
              callback: () =>
                openGenericEntityDetailsPanelByPath({
                  tab: EntityDetailsLeftPanelTab.FIELDS_TABLE,
                }),
              tooltip: (
                <FormattedMessage
                  id="xpack.securitySolution.genericEntityFlyout.flyoutContent.expandablePanel.highlightedFieldsTooltip"
                  defaultMessage="Show fields"
                />
              ),
              text: (
                <FormattedMessage
                  id="xpack.securitySolution.genericEntityFlyout.flyoutContent.expandablePanel.showFieldsLink"
                  defaultMessage="Show fields"
                />
              ),
            },
          }}
        >
          <FieldsTable
            document={filteredDocument}
            tableStorageKey={GENERIC_FLYOUT_STORAGE_KEYS.OVERVIEW_FIELDS_TABLE_PINS}
            euiInMemoryTableProps={{ search: undefined, pagination: undefined }}
            defaultPinnedFields={defaultPinnedFields}
          />
        </ExpandablePanel>
      </ExpandableSection>
    </FlyoutBody>
  );
};

GenericEntityFlyoutContent.displayName = 'GenericEntityFlyoutContent';
