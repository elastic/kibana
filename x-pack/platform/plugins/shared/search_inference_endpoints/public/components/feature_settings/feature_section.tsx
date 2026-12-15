/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiAccordion,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiPanel,
  EuiSpacer,
  EuiText,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { InferenceTaskType } from '@kbn/inference-common';
import type { InferenceFeatureResponse as InferenceFeatureConfig } from '../../../common/types';
import { NO_DEFAULT_MODEL } from '../../../common/constants';
import type { EndpointDeprecationInfo, EndpointEfforts } from '../../types';
import { FeatureSectionHeader } from './feature_section_header';
import { SubFeatureCard } from './sub_feature_card';

const NO_IDS = new Set<string>();

interface FeatureSettingItem {
  endpointIds: string[];
  effectiveRecommendedEndpoints: string[];
  efforts: EndpointEfforts;
  effectiveRecommendedEfforts: EndpointEfforts;
  feature: InferenceFeatureConfig;
  hasSavedObject: boolean;
  isFeatureDirty: boolean;
}

interface FeatureSectionProps {
  parentName: string;
  parentDescription: string;
  features: FeatureSettingItem[];
  onEndpointsChange: (featureId: string, newEndpointIds: string[]) => void;
  onEffortsChange: (featureId: string, newEfforts: EndpointEfforts) => void;
  invalidEndpointIdsByTaskType: Map<InferenceTaskType, Set<string>>;
  deprecatedEndpointsMap: Map<string, EndpointDeprecationInfo>;
  isTechPreview?: boolean;
  isBeta?: boolean;
  globalDefaultId: string | undefined;
  canManage?: boolean;
  discardVersion?: number;
}

export const FeatureSection: React.FC<FeatureSectionProps> = ({
  parentName,
  parentDescription,
  features,
  onEndpointsChange,
  onEffortsChange,
  invalidEndpointIdsByTaskType,
  deprecatedEndpointsMap,
  isTechPreview = false,
  isBeta = false,
  globalDefaultId,
  canManage = true,
  discardVersion,
}) => {
  const accordionId = useGeneratedHtmlId({ prefix: 'featureSection' });

  return (
    <EuiPanel hasBorder paddingSize="l" data-test-subj={`featureSection-${parentName}`}>
      <EuiAccordion
        id={accordionId}
        arrowDisplay="right"
        buttonElement="div"
        buttonContent={
          <FeatureSectionHeader
            parentName={parentName}
            isTechPreview={isTechPreview}
            isBeta={isBeta}
          />
        }
        buttonProps={{ 'data-test-subj': `featureSectionHeader-${parentName}` }}
        arrowProps={{ 'data-test-subj': `featureSectionToggle-${parentName}` }}
        initialIsOpen
      >
        <EuiSpacer size="s" />
        <EuiText
          size="s"
          color="subdued"
          data-test-subj={`featureSectionDescription-${parentName}`}
        >
          <p>{parentDescription}</p>
        </EuiText>
        <EuiHorizontalRule margin="l" />
        {features.length === 0 ? (
          <EuiText size="s" color="subdued">
            <p>
              {i18n.translate(
                'xpack.searchInferenceEndpoints.settings.featureSection.noSubFeatures',
                { defaultMessage: 'No registered sub-features.' }
              )}
            </p>
          </EuiText>
        ) : (
          <EuiFlexGroup direction="column" gutterSize="xl">
            {features.map(
              ({
                endpointIds,
                effectiveRecommendedEndpoints,
                efforts,
                effectiveRecommendedEfforts,
                feature,
                hasSavedObject,
                isFeatureDirty,
              }) => (
                <EuiFlexItem key={feature.featureId} grow={false}>
                  <SubFeatureCard
                    featureId={feature.featureId}
                    feature={feature}
                    endpointIds={endpointIds}
                    effectiveRecommendedEndpoints={effectiveRecommendedEndpoints}
                    onEndpointsChange={onEndpointsChange}
                    efforts={efforts}
                    effectiveRecommendedEfforts={effectiveRecommendedEfforts}
                    onEffortsChange={onEffortsChange}
                    invalidEndpointIds={
                      invalidEndpointIdsByTaskType.get(feature.taskType) ?? NO_IDS
                    }
                    deprecatedEndpointsMap={deprecatedEndpointsMap}
                    hasSavedObject={hasSavedObject}
                    isFeatureDirty={isFeatureDirty}
                    globalDefaultId={
                      feature.ignoreGlobalDefault
                        ? NO_DEFAULT_MODEL
                        : (globalDefaultId ?? NO_DEFAULT_MODEL)
                    }
                    canManage={canManage}
                    discardVersion={discardVersion}
                  />
                </EuiFlexItem>
              )
            )}
          </EuiFlexGroup>
        )}
      </EuiAccordion>
    </EuiPanel>
  );
};
