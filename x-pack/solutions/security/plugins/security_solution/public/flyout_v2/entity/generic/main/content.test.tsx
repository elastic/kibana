/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { METRIC_TYPE } from '@kbn/analytics';
import {
  ASSET_INVENTORY_APP_NAME,
  ASSET_INVENTORY_CRITICALITY_ASSIGNED_MANUAL,
  uiMetricService,
} from '@kbn/cloud-security-posture-common/utils/ui_metrics';
import { TestProviders } from '../../../../common/mock';
import type { GenericEntityRecord } from '../../../../asset_inventory/types/generic_entity_record';
import { EntityType } from '../../../../../common/entity_analytics/types';
import { EntityInsight } from '../../../../cloud_security_posture/components/entity_insight';
import { AssetCriticalityAccordion } from '../../../../entity_analytics/components/asset_criticality/asset_criticality_selector';
import { EntityDetailsLeftPanelTab } from '../../../shared/components/left_panel_header';
import { useExpandSection } from '../../../shared/hooks/use_expand_section';
import { FieldsTable, usePinnedFields } from './components/fields_table';
import { GENERIC_FLYOUT_STORAGE_KEYS } from './constants';
import { GenericEntityFlyoutContent } from './content';

jest.mock('@kbn/cloud-security-posture-common/utils/ui_metrics', () => ({
  ...jest.requireActual('@kbn/cloud-security-posture-common/utils/ui_metrics'),
  uiMetricService: { trackUiMetric: jest.fn() },
}));
jest.mock('../../../shared/hooks/use_expand_section');
jest.mock('./components/fields_table', () => ({
  usePinnedFields: jest.fn(),
  FieldsTable: jest.fn(() => <div data-test-subj="mockFieldsTable" />),
}));
jest.mock('../../../../cloud_security_posture/components/entity_insight', () => ({
  EntityInsight: jest.fn(() => <div data-test-subj="mockEntityInsight" />),
}));
jest.mock(
  '../../../../entity_analytics/components/asset_criticality/asset_criticality_selector',
  () => ({
    AssetCriticalityAccordion: jest.fn(({ onChange }: { onChange: () => void }) => (
      <button type="button" data-test-subj="mockAssetCriticalityAccordion" onClick={onChange} />
    )),
  })
);

const source = {
  entity: { id: 'entity-1', name: 'my-entity', type: 'container' },
  host: { name: 'host-1' },
  cloud: { region: 'eu-west-1' },
} as unknown as GenericEntityRecord;

const identityFields = { 'related.entity': 'entity-1' };
const openDetailsPanel = jest.fn();
const onAssetCriticalityChange = jest.fn();

const renderContent = (
  props: Partial<React.ComponentProps<typeof GenericEntityFlyoutContent>> = {}
) =>
  render(
    <TestProviders>
      <GenericEntityFlyoutContent
        source={source}
        openGenericEntityDetailsPanelByPath={openDetailsPanel}
        identityFields={identityFields}
        onAssetCriticalityChange={onAssetCriticalityChange}
        {...props}
      />
    </TestProviders>
  );

describe('<GenericEntityFlyoutContent />', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useExpandSection).mockReturnValue(true);
    jest.mocked(usePinnedFields).mockReturnValue({
      pinnedFields: ['entity.name', 'host.name'],
      togglePin: jest.fn(),
    } as unknown as ReturnType<typeof usePinnedFields>);
  });

  it('reads the fields section expanded state with a default of true', () => {
    renderContent();

    expect(useExpandSection).toHaveBeenCalledWith({
      title: 'fields',
      defaultValue: true,
      storageKey: GENERIC_FLYOUT_STORAGE_KEYS.OVERVIEW_FIELDS_SECTION,
    });
  });

  it('passes the first identity field value to the asset criticality accordion', () => {
    renderContent();

    expect(jest.mocked(AssetCriticalityAccordion).mock.calls[0][0].entity).toEqual({
      name: 'entity-1',
      type: EntityType.generic,
    });
  });

  it('falls back to an empty entity name when there are no identity fields', () => {
    renderContent({ identityFields: {} });

    expect(jest.mocked(AssetCriticalityAccordion).mock.calls[0][0].entity.name).toBe('');
  });

  it('tracks the change and notifies the parent when the criticality changes', () => {
    renderContent();

    fireEvent.click(screen.getByTestId('mockAssetCriticalityAccordion'));

    expect(uiMetricService.trackUiMetric).toHaveBeenCalledWith(
      METRIC_TYPE.CLICK,
      ASSET_INVENTORY_CRITICALITY_ASSIGNED_MANUAL,
      ASSET_INVENTORY_APP_NAME
    );
    expect(onAssetCriticalityChange).toHaveBeenCalledTimes(1);
  });

  it('forwards insights props, defaulting hideHeaderIcons to false', () => {
    renderContent({ scopeId: 'scope-1' });

    expect(jest.mocked(EntityInsight).mock.calls[0][0]).toEqual({
      identityFields,
      isPreviewMode: false,
      openDetailsPanel,
      entityType: EntityType.generic,
      hideHeaderIcons: false,
      scopeId: 'scope-1',
    });
  });

  it('forwards hideHeaderIcons to the insights', () => {
    renderContent({ hideHeaderIcons: true });

    expect(jest.mocked(EntityInsight).mock.calls[0][0].hideHeaderIcons).toBe(true);
  });

  it('only shows the pinned fields of the flattened document in the fields table', () => {
    renderContent();

    expect(jest.mocked(FieldsTable).mock.calls[0][0]).toEqual(
      expect.objectContaining({
        document: { 'entity.name': 'my-entity', 'host.name': 'host-1' },
        tableStorageKey: GENERIC_FLYOUT_STORAGE_KEYS.OVERVIEW_FIELDS_TABLE_PINS,
      })
    );
  });

  it('opens the fields table tool when clicking the highlighted fields title', () => {
    renderContent();

    fireEvent.click(screen.getByText('Highlighted Fields'));

    expect(openDetailsPanel).toHaveBeenCalledWith({
      tab: EntityDetailsLeftPanelTab.FIELDS_TABLE,
    });
  });

  it('hides the fields table when the fields section is collapsed', () => {
    jest.mocked(useExpandSection).mockReturnValue(false);
    renderContent();

    expect(screen.queryByTestId('mockFieldsTable')).not.toBeInTheDocument();
  });
});
