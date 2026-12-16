/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { METRIC_TYPE } from '@kbn/analytics';
import {
  GENERIC_ENTITY_FLYOUT_OPENED,
  uiMetricService,
} from '@kbn/cloud-security-posture-common/utils/ui_metrics';
import { TestProviders } from '../../../../common/mock';
import { buildEntityNameFilter } from '../../../../../common/search_strategy';
import { EntityType } from '../../../../../common/entity_analytics/types';
import { FLYOUT_ORIGIN } from '../../../../common/lib/telemetry';
import { useRiskScore } from '../../../../entity_analytics/api/hooks/use_risk_score';
import { useRefetchQueryById } from '../../../../entity_analytics/api/hooks/use_refetch_query_by_id';
import { useCalculateEntityRiskScore } from '../../../../entity_analytics/api/hooks/use_calculate_entity_risk_score';
import {
  CspInsightLeftPanelSubTab,
  EntityDetailsLeftPanelTab,
  type EntityDetailsPath,
} from '../../../shared/components/left_panel_header';
import { useFlyoutApi } from '../../../use_flyout_api';
import { createFlyoutApiMock } from '../../../use_flyout_api.mock';
import { useGetGenericEntity } from './hooks/use_get_generic_entity';
import { useGenericEntityCriticality } from './hooks/use_generic_entity_criticality';
import { GenericEntityFlyoutHeader } from './header';
import { GenericEntityFlyoutContent } from './content';
import { GenericEntityFlyoutFooter } from './footer';
import { GENERIC_FLYOUT_STORAGE_KEYS } from './constants';
import { GenericEntity } from '.';

jest.mock('@kbn/cloud-security-posture-common/utils/ui_metrics', () => ({
  ...jest.requireActual('@kbn/cloud-security-posture-common/utils/ui_metrics'),
  uiMetricService: { trackUiMetric: jest.fn() },
}));
jest.mock('../../../use_flyout_api');
jest.mock('./hooks/use_get_generic_entity');
jest.mock('./hooks/use_generic_entity_criticality');
jest.mock('../../../../entity_analytics/api/hooks/use_risk_score');
jest.mock('../../../../entity_analytics/api/hooks/use_refetch_query_by_id');
jest.mock('../../../../entity_analytics/api/hooks/use_calculate_entity_risk_score');
jest.mock('./header', () => ({
  GenericEntityFlyoutHeader: jest.fn(() => <div data-test-subj="mockHeader" />),
}));
jest.mock('./content', () => ({
  GenericEntityFlyoutContent: jest.fn(() => <div data-test-subj="mockContent" />),
}));
jest.mock('./footer', () => ({
  GenericEntityFlyoutFooter: jest.fn(() => <div data-test-subj="mockFooter" />),
}));

const flyoutApi = createFlyoutApiMock();
const mockRiskScoreRefetch = jest.fn();
const mockRefetchRiskInputsTab = jest.fn();
const mockCalculateEntityRiskScore = jest.fn();

const source = {
  entity: { id: 'entity-1', name: 'my-entity', type: 'container' },
  host: { name: 'host-1' },
};
const fields = { 'entity.id': ['entity-1'] };

const mockGenericEntity = (
  getGenericEntity: { isLoading?: boolean; isError?: boolean; data?: unknown } = {}
) =>
  jest.mocked(useGetGenericEntity).mockReturnValue({
    getGenericEntity: {
      isLoading: false,
      isError: false,
      data: { _id: 'doc-1', _source: source, fields },
      ...getGenericEntity,
    },
  } as unknown as ReturnType<typeof useGetGenericEntity>);

const mockCriticality = (getAssetCriticality: { isLoading?: boolean; data?: unknown } = {}) =>
  jest.mocked(useGenericEntityCriticality).mockReturnValue({
    getAssetCriticality: {
      isLoading: false,
      data: { criticality_level: 'high_impact' },
      ...getAssetCriticality,
    },
  } as unknown as ReturnType<typeof useGenericEntityCriticality>);

const params = { entityId: 'entity-1', scopeId: 'scope-1' };

const renderGenericEntity = () =>
  render(
    <TestProviders>
      <GenericEntity {...params} />
    </TestProviders>
  );

const getOpenDetailsPanel = () =>
  jest.mocked(GenericEntityFlyoutContent).mock.calls[0][0].openGenericEntityDetailsPanelByPath;

describe('<GenericEntity />', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useFlyoutApi).mockReturnValue(flyoutApi);
    jest.mocked(useRiskScore).mockReturnValue({
      refetch: mockRiskScoreRefetch,
    } as unknown as ReturnType<typeof useRiskScore>);
    jest.mocked(useRefetchQueryById).mockReturnValue(mockRefetchRiskInputsTab);
    jest.mocked(useCalculateEntityRiskScore).mockReturnValue({
      calculateEntityRiskScore: mockCalculateEntityRiskScore,
    } as unknown as ReturnType<typeof useCalculateEntityRiskScore>);
    mockGenericEntity();
    mockCriticality();
  });

  describe('loading and error states', () => {
    it('renders a spinner while the entity is loading', () => {
      mockGenericEntity({ isLoading: true, data: undefined });
      renderGenericEntity();

      expect(screen.getByTestId('generic-flyout-loading')).toBeInTheDocument();
      expect(screen.queryByTestId('mockHeader')).not.toBeInTheDocument();
    });

    it('renders a spinner while the asset criticality is loading', () => {
      mockCriticality({ isLoading: true });
      renderGenericEntity();

      expect(screen.getByTestId('generic-flyout-loading')).toBeInTheDocument();
    });

    it('renders an error prompt when the entity could not be found', () => {
      mockGenericEntity({ data: undefined });
      renderGenericEntity();

      expect(screen.getByTestId('generic-right-flyout-error-prompt')).toHaveTextContent(
        'Unable to load entity'
      );
      expect(uiMetricService.trackUiMetric).not.toHaveBeenCalled();
    });

    it('renders an error prompt when fetching the entity failed', () => {
      mockGenericEntity({ isError: true });
      renderGenericEntity();

      expect(screen.getByTestId('generic-right-flyout-error-prompt')).toBeInTheDocument();
      expect(screen.queryByTestId('mockHeader')).not.toBeInTheDocument();
    });
  });

  describe('loaded entity', () => {
    it('renders the header, content and footer with the entity data', () => {
      renderGenericEntity();

      expect(jest.mocked(GenericEntityFlyoutHeader).mock.calls[0][0]).toEqual(
        expect.objectContaining({ entity: source.entity, source })
      );
      expect(jest.mocked(GenericEntityFlyoutContent).mock.calls[0][0]).toEqual(
        expect.objectContaining({
          source,
          identityFields: { 'related.entity': 'entity-1' },
          onAssetCriticalityChange: mockCalculateEntityRiskScore,
          hideHeaderIcons: true,
          scopeId: 'scope-1',
        })
      );
      expect(jest.mocked(GenericEntityFlyoutFooter).mock.calls[0][0]).toEqual(
        expect.objectContaining({
          entityId: 'entity-1',
          entityFields: fields,
          assetCriticalityLevel: 'high_impact',
          panelProps: { paddingSize: 'none' },
        })
      );
    });

    it('defaults the footer entity fields to an empty object', () => {
      mockGenericEntity({ data: { _id: 'doc-1', _source: source } });
      mockCriticality({ data: undefined });
      renderGenericEntity();

      expect(jest.mocked(GenericEntityFlyoutFooter).mock.calls[0][0]).toEqual(
        expect.objectContaining({ entityFields: {}, assetCriticalityLevel: undefined })
      );
    });

    it('tracks the flyout opening once the entity is loaded', () => {
      renderGenericEntity();

      expect(uiMetricService.trackUiMetric).toHaveBeenCalledWith(
        METRIC_TYPE.COUNT,
        GENERIC_ENTITY_FLYOUT_OPENED
      );
    });

    it('fetches criticality and risk score for the entity id', () => {
      renderGenericEntity();

      expect(useGenericEntityCriticality).toHaveBeenCalledWith({
        enabled: true,
        idField: 'entity.id',
        idValue: 'entity-1',
      });
      expect(useRiskScore).toHaveBeenCalledWith(
        expect.objectContaining({
          riskEntity: EntityType.generic,
          filterQuery: buildEntityNameFilter(EntityType.generic, ['entity-1']),
          onlyLatest: false,
        })
      );
      expect(useCalculateEntityRiskScore).toHaveBeenCalledWith(
        expect.objectContaining({
          identifierType: EntityType.generic,
          identifier: 'entity-1',
          entityId: 'entity-1',
        })
      );
    });

    it('disables the criticality and risk score queries when the entity has no id', () => {
      mockGenericEntity({ isLoading: true, data: undefined });
      renderGenericEntity();

      expect(useGenericEntityCriticality).toHaveBeenCalledWith(
        expect.objectContaining({ enabled: false, idValue: undefined })
      );
      expect(useRiskScore).toHaveBeenCalledWith(
        expect.objectContaining({ filterQuery: undefined })
      );
      expect(useCalculateEntityRiskScore).toHaveBeenCalledWith(
        expect.objectContaining({ identifier: '', entityId: undefined })
      );
    });

    it('refetches the risk score and the risk inputs tab after a recalculation', () => {
      renderGenericEntity();

      jest.mocked(useCalculateEntityRiskScore).mock.calls[0][0].onSuccess?.();

      expect(mockRiskScoreRefetch).toHaveBeenCalledTimes(1);
      expect(mockRefetchRiskInputsTab).toHaveBeenCalledTimes(1);
    });

    it('refetches the risk score even when the risk inputs tab is not mounted', () => {
      jest.mocked(useRefetchQueryById).mockReturnValue(null);
      renderGenericEntity();

      expect(() =>
        jest.mocked(useCalculateEntityRiskScore).mock.calls[0][0].onSuccess?.()
      ).not.toThrow();
      expect(mockRiskScoreRefetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('openDetailsPanel', () => {
    const expectOnShowEntityReopensFlyout = (onShowEntity: (() => void) | undefined) => {
      expect(onShowEntity).toBeDefined();
      onShowEntity?.();
      expect(flyoutApi.openGenericEntityFlyoutAsChild).toHaveBeenCalledWith({
        ...params,
        origin: FLYOUT_ORIGIN.TOOL_HEADER_TITLE,
      });
    };

    it('opens the fields table tool', () => {
      renderGenericEntity();

      getOpenDetailsPanel()({ tab: EntityDetailsLeftPanelTab.FIELDS_TABLE });

      expect(flyoutApi.openEntityFieldsTable).toHaveBeenCalledWith({
        document: source,
        tableStorageKey: GENERIC_FLYOUT_STORAGE_KEYS.OVERVIEW_FIELDS_TABLE_PINS,
        entityName: 'entity-1',
        onShowEntity: expect.any(Function),
        origin: FLYOUT_ORIGIN.FIELDS_SECTION,
      });
      expectOnShowEntityReopensFlyout(
        flyoutApi.openEntityFieldsTable.mock.calls[0][0].onShowEntity
      );
    });

    it('opens the misconfiguration insights tool', () => {
      renderGenericEntity();

      getOpenDetailsPanel()({
        tab: EntityDetailsLeftPanelTab.CSP_INSIGHTS,
        subTab: CspInsightLeftPanelSubTab.MISCONFIGURATIONS,
      });

      expect(flyoutApi.openEntityMisconfigurationInsights).toHaveBeenCalledWith({
        entityType: EntityType.generic,
        value: 'entity-1',
        entityId: 'entity-1',
        onShowEntity: expect.any(Function),
        origin: FLYOUT_ORIGIN.INSIGHTS_MISCONFIGURATION,
      });
    });

    it('opens the vulnerability insights tool', () => {
      renderGenericEntity();

      getOpenDetailsPanel()({
        tab: EntityDetailsLeftPanelTab.CSP_INSIGHTS,
        subTab: CspInsightLeftPanelSubTab.VULNERABILITIES,
      });

      expect(flyoutApi.openEntityVulnerabilityInsights).toHaveBeenCalledWith({
        entityType: EntityType.generic,
        value: 'entity-1',
        entityId: 'entity-1',
        onShowHost: expect.any(Function),
        origin: FLYOUT_ORIGIN.INSIGHTS_VULNERABILITY,
      });
      expectOnShowEntityReopensFlyout(
        flyoutApi.openEntityVulnerabilityInsights.mock.calls[0][0].onShowHost
      );
    });

    it('opens the alerts insights tool', () => {
      renderGenericEntity();

      getOpenDetailsPanel()({
        tab: EntityDetailsLeftPanelTab.CSP_INSIGHTS,
        subTab: CspInsightLeftPanelSubTab.ALERTS,
      });

      expect(flyoutApi.openEntityAlertsInsights).toHaveBeenCalledWith({
        entityType: EntityType.generic,
        value: 'entity-1',
        entityId: 'entity-1',
        onShowEntity: expect.any(Function),
        origin: FLYOUT_ORIGIN.INSIGHTS_ALERTS,
      });
    });

    it.each<EntityDetailsPath>([
      { tab: EntityDetailsLeftPanelTab.RISK_INPUTS },
      { tab: EntityDetailsLeftPanelTab.CSP_INSIGHTS },
    ])('does not open anything for unsupported path %o', (path) => {
      renderGenericEntity();

      getOpenDetailsPanel()(path);

      expect(flyoutApi.openEntityFieldsTable).not.toHaveBeenCalled();
      expect(flyoutApi.openEntityMisconfigurationInsights).not.toHaveBeenCalled();
      expect(flyoutApi.openEntityVulnerabilityInsights).not.toHaveBeenCalled();
      expect(flyoutApi.openEntityAlertsInsights).not.toHaveBeenCalled();
    });
  });
});
