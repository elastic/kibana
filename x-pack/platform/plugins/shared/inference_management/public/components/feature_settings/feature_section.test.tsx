/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiThemeProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { InferenceConnectorType } from '@kbn/inference-common';
import { FeatureSection } from './feature_section';
import { useConnectors } from '../../hooks/use_connectors';
import { useRegisteredFeatures } from '../../hooks/use_registered_features';
import type { InferenceFeatureResponse as InferenceFeatureConfig } from '../../../common/types';

jest.mock('../../hooks/use_connectors');
jest.mock('../../hooks/use_registered_features');
jest.mock('./add_model_popover', () => ({
  AddModelPopover: () => <button type="button">Add</button>,
}));

const mockUseConnectors = useConnectors as jest.Mock;
const mockUseRegisteredFeatures = useRegisteredFeatures as jest.Mock;

const Wrapper = ({ children }: { children: React.ReactNode }) => {
  const queryClient = new QueryClient();
  return (
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <EuiThemeProvider>{children}</EuiThemeProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
};

const mockConnector = {
  connectorId: 'default-id',
  name: 'Claude Haiku',
  type: InferenceConnectorType.Inference,
  config: { service: 'elastic', modelCreator: 'Anthropic' },
  capabilities: {},
  isInferenceEndpoint: true,
  isPreconfigured: false,
};

const regularFeature: InferenceFeatureConfig = {
  featureId: 'regular_feature',
  parentFeatureId: 'parent',
  featureName: 'Regular Feature',
  featureDescription: 'Uses global default',
  taskType: 'chat_completion',
  recommendedEndpoints: ['default-id'],
};

const optOutFeature: InferenceFeatureConfig = {
  featureId: 'opt_out_feature',
  parentFeatureId: 'parent',
  featureName: 'Opt-out Feature',
  featureDescription: 'Ignores global default',
  taskType: 'chat_completion',
  recommendedEndpoints: ['default-id'],
  ignoreGlobalDefault: true,
};

const makeFeatureItem = (feature: InferenceFeatureConfig) => ({
  endpointIds: feature.recommendedEndpoints,
  effectiveRecommendedEndpoints: feature.recommendedEndpoints,
  feature,
  hasSavedObject: false,
  isFeatureDirty: false,
  efforts: {},
  effectiveRecommendedEfforts: {},
});

beforeEach(() => {
  mockUseConnectors.mockReturnValue({ data: [mockConnector], isLoading: false });
  mockUseRegisteredFeatures.mockReturnValue({ features: [], isLoading: false });
});

describe('FeatureSection — ignoreGlobalDefault per-child suppression', () => {
  it('shows the global default row for a regular feature when globalDefaultId is set', () => {
    render(
      <Wrapper>
        <FeatureSection
          parentName="Parent"
          parentDescription="desc"
          features={[makeFeatureItem(regularFeature)]}
          onEndpointsChange={jest.fn()}
          onEffortsChange={jest.fn()}
          invalidEndpointIdsByTaskType={new Map()}
          deprecatedEndpointsMap={new Map()}
          globalDefaultId="default-id"
        />
      </Wrapper>
    );

    expect(screen.getByTestId('global-default-row-regular_feature')).toBeInTheDocument();
  });

  it('does not show the global default row for a feature with ignoreGlobalDefault: true even when globalDefaultId is set', () => {
    render(
      <Wrapper>
        <FeatureSection
          parentName="Parent"
          parentDescription="desc"
          features={[makeFeatureItem(optOutFeature)]}
          onEndpointsChange={jest.fn()}
          onEffortsChange={jest.fn()}
          invalidEndpointIdsByTaskType={new Map()}
          deprecatedEndpointsMap={new Map()}
          globalDefaultId="default-id"
        />
      </Wrapper>
    );

    expect(screen.queryByTestId('global-default-row-opt_out_feature')).not.toBeInTheDocument();
  });

  it('handles mixed children — regular child shows row, opt-out child does not', () => {
    render(
      <Wrapper>
        <FeatureSection
          parentName="Parent"
          parentDescription="desc"
          features={[makeFeatureItem(regularFeature), makeFeatureItem(optOutFeature)]}
          onEndpointsChange={jest.fn()}
          onEffortsChange={jest.fn()}
          invalidEndpointIdsByTaskType={new Map()}
          deprecatedEndpointsMap={new Map()}
          globalDefaultId="default-id"
        />
      </Wrapper>
    );

    expect(screen.getByTestId('global-default-row-regular_feature')).toBeInTheDocument();
    expect(screen.queryByTestId('global-default-row-opt_out_feature')).not.toBeInTheDocument();
  });
});

describe('FeatureSection — collapsible', () => {
  const renderSection = (parentName: string) => (
    <FeatureSection
      parentName={parentName}
      parentDescription={`${parentName} description`}
      features={[makeFeatureItem(regularFeature)]}
      onEndpointsChange={jest.fn()}
      onEffortsChange={jest.fn()}
      invalidEndpointIdsByTaskType={new Map()}
      deprecatedEndpointsMap={new Map()}
      globalDefaultId="default-id"
    />
  );

  it('starts collapsed and expands when the toggle is clicked', () => {
    render(<Wrapper>{renderSection('Parent')}</Wrapper>);

    const toggle = screen.getByTestId('featureSectionToggle-Parent');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });

  it('collapses again when the toggle is clicked a second time', () => {
    render(<Wrapper>{renderSection('Parent')}</Wrapper>);

    const toggle = screen.getByTestId('featureSectionToggle-Parent');
    fireEvent.click(toggle);
    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('expands when the header area is clicked', () => {
    render(<Wrapper>{renderSection('Parent')}</Wrapper>);

    fireEvent.click(screen.getByTestId('featureSectionHeader-Parent'));

    expect(screen.getByTestId('featureSectionToggle-Parent')).toHaveAttribute(
      'aria-expanded',
      'true'
    );
  });

  it('renders the feature name as a level-three heading', () => {
    render(<Wrapper>{renderSection('Parent')}</Wrapper>);

    expect(screen.getByTestId('featureSectionHeader-Parent').querySelector('h3')).toHaveTextContent(
      'Parent'
    );
  });

  it('shows the title and the description in the header while collapsed', () => {
    render(<Wrapper>{renderSection('Parent')}</Wrapper>);

    const header = screen.getByTestId('featureSectionHeader-Parent');
    expect(screen.getByTestId('featureSectionToggle-Parent')).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    expect(header).toHaveTextContent('Parent');
    expect(header).toContainElement(screen.getByTestId('featureSectionDescription-Parent'));
    expect(screen.getByTestId('featureSectionDescription-Parent')).toHaveTextContent(
      'Parent description'
    );
  });

  it('keeps sub-feature cards in the DOM when collapsed', () => {
    render(<Wrapper>{renderSection('Parent')}</Wrapper>);

    expect(screen.getByTestId('subFeatureCard-regular_feature')).toBeInTheDocument();
  });

  it('expands one section without changing the others', () => {
    render(
      <Wrapper>
        {renderSection('First')}
        {renderSection('Second')}
      </Wrapper>
    );

    fireEvent.click(screen.getByTestId('featureSectionToggle-First'));

    expect(screen.getByTestId('featureSectionToggle-First')).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    expect(screen.getByTestId('featureSectionToggle-Second')).toHaveAttribute(
      'aria-expanded',
      'false'
    );
  });
});
