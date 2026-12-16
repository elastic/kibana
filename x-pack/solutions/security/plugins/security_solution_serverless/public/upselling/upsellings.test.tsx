/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense } from 'react';
import { render, screen } from '@testing-library/react';
import { SecurityPageName } from '@kbn/security-solution-plugin/common';
import { ProductFeatureKey } from '@kbn/security-solution-features/keys';

import { upsellingPages, upsellingSections } from './upsellings';
import { registerUpsellings } from './register_upsellings';
import { mockServices } from '../common/services/__mocks__/services.mock';
import { getEnabledProductFeatures } from '../../common/pli/pli_features';
import { ProductLine, ProductTier } from '../../common/product';
import type { SecurityProductTypes } from '../../common/config';

describe('upsellingPages', () => {
  it('registers the Attack discovery page with the Attack discovery PLI', () => {
    const attackDiscoveryPage = upsellingPages.find(
      ({ pageName }) => pageName === SecurityPageName.attackDiscovery
    );

    expect(attackDiscoveryPage?.pli).toEqual(ProductFeatureKey.attackDiscovery);
  });
});

describe('Cloud Defend integration upselling', () => {
  it.each([
    [ProductTier.essentials, false],
    [ProductTier.essentials, true],
    [ProductTier.complete, false],
    [ProductTier.complete, true],
  ] as const)(
    'gates Cloud Defend in %s with Cloud Protection enabled: %s',
    (tier, cloudEnabled) => {
      const productTypes: SecurityProductTypes = [
        { product_line: ProductLine.security, product_tier: tier },
        { product_line: ProductLine.endpoint, product_tier: tier },
      ];
      if (cloudEnabled) {
        productTypes.push({ product_line: ProductLine.cloud, product_tier: tier });
      }
      const upsell = upsellingSections.find(
        ({ id }) => id === 'cloud_defend_integration_installation'
      );
      expect(upsell).toBeDefined();
      expect(upsell?.pli).toBe(ProductFeatureKey.cloudDefend);
      if (upsell) {
        expect(getEnabledProductFeatures(productTypes).includes(upsell.pli)).toBe(cloudEnabled);
      }
    }
  );
});

describe('Endpoint policy upselling', () => {
  const securityEssentials = {
    product_line: ProductLine.security,
    product_tier: ProductTier.essentials,
  } as const;

  it.each([
    ['Security Essentials only', [securityEssentials], false, false],
    [
      'Security Essentials with Endpoint Essentials',
      [
        securityEssentials,
        { product_line: ProductLine.endpoint, product_tier: ProductTier.essentials },
      ],
      true,
      false,
    ],
    [
      'Security Essentials with Endpoint Complete',
      [
        securityEssentials,
        { product_line: ProductLine.endpoint, product_tier: ProductTier.complete },
      ],
      true,
      true,
    ],
  ] as const)(
    'gates policy protections and protection updates for %s',
    (_name, productTypes, protectionsEnabled, protectionUpdatesEnabled) => {
      const enabledProductFeatures = getEnabledProductFeatures([...productTypes]);
      const protectionsUpsell = upsellingSections.find(
        ({ id }) => id === 'endpointPolicyProtections'
      );
      const protectionUpdatesUpsell = upsellingSections.find(
        ({ id }) => id === 'endpoint_protection_updates'
      );

      expect(protectionsUpsell?.pli).toBe(ProductFeatureKey.endpointPolicyProtections);
      expect(protectionUpdatesUpsell?.pli).toBe(ProductFeatureKey.endpointProtectionUpdates);
      expect(enabledProductFeatures.includes(ProductFeatureKey.endpointPolicyProtections)).toBe(
        protectionsEnabled
      );
      expect(enabledProductFeatures.includes(ProductFeatureKey.endpointProtectionUpdates)).toBe(
        protectionUpdatesEnabled
      );
    }
  );

  it.each([
    ['Security Essentials only', [securityEssentials], false],
    [
      'Security Essentials with Endpoint Essentials',
      [
        securityEssentials,
        { product_line: ProductLine.endpoint, product_tier: ProductTier.essentials },
      ],
      false,
    ],
    [
      'Security Essentials with Endpoint Complete',
      [
        securityEssentials,
        { product_line: ProductLine.endpoint, product_tier: ProductTier.complete },
      ],
      true,
    ],
  ] as const)(
    'gates custom notification for %s',
    (_name, productTypes, customNotificationEnabled) => {
      const customNotificationUpsell = upsellingSections.find(
        ({ id }) => id === 'endpoint_custom_notification'
      );

      expect(customNotificationUpsell?.pli).toBe(ProductFeatureKey.endpointCustomNotification);
      expect(
        getEnabledProductFeatures([...productTypes]).includes(
          ProductFeatureKey.endpointCustomNotification
        )
      ).toBe(customNotificationEnabled);
    }
  );

  it('registers the custom notification upsell for Endpoint Essentials but not for Endpoint Complete', () => {
    const upsellingService = mockServices.securitySolution.getUpselling();

    registerUpsellings(
      [
        securityEssentials,
        { product_line: ProductLine.endpoint, product_tier: ProductTier.essentials },
      ],
      mockServices
    );
    expect(upsellingService.getSectionsValue().has('endpoint_custom_notification')).toBe(true);

    registerUpsellings(
      [
        securityEssentials,
        { product_line: ProductLine.endpoint, product_tier: ProductTier.complete },
      ],
      mockServices
    );
    expect(upsellingService.getSectionsValue().has('endpoint_custom_notification')).toBe(false);
  });

  it('renders the registered policy protections upsell for Security Essentials only', async () => {
    registerUpsellings([securityEssentials], mockServices);

    const ProtectionsUpsell = mockServices.securitySolution
      .getUpselling()
      .getSectionsValue()
      .get('endpointPolicyProtections');

    expect(ProtectionsUpsell).toBeDefined();
    if (!ProtectionsUpsell) {
      return;
    }

    render(
      <Suspense fallback={null}>
        <ProtectionsUpsell />
      </Suspense>
    );

    expect(
      await screen.findByTestId('endpointPolicy-protectionsLockedCard-title')
    ).toBeInTheDocument();
    expect(screen.getByTestId('endpointPolicy-protectionsLockedCard')).toBeInTheDocument();
  });
});

describe('Endpoint management without the Endpoint add-on', () => {
  it.each([ProductTier.essentials, ProductTier.complete] as const)(
    'keeps only host, policy and isolation management for Security %s alone',
    (tier) => {
      const enabledProductFeatures = getEnabledProductFeatures([
        { product_line: ProductLine.security, product_tier: tier },
      ]);

      expect(enabledProductFeatures).toEqual(
        expect.arrayContaining([
          ProductFeatureKey.endpointHostManagement,
          ProductFeatureKey.endpointPolicyManagement,
          ProductFeatureKey.endpointHostIsolation,
        ])
      );
      [
        ProductFeatureKey.endpointArtifactManagement,
        ProductFeatureKey.endpointExceptions,
        ProductFeatureKey.endpointHostIsolationExceptions,
        ProductFeatureKey.endpointTrustedDevices,
        ProductFeatureKey.endpointScriptsManagement,
        ProductFeatureKey.endpointResponseActions,
        ProductFeatureKey.endpointPolicyProtections,
      ].forEach((feature) => {
        expect(enabledProductFeatures.includes(feature)).toBe(false);
      });
    }
  );
});

describe('Endpoint agent tamper protection upselling', () => {
  const securityEssentials = {
    product_line: ProductLine.security,
    product_tier: ProductTier.essentials,
  } as const;
  const securityComplete = {
    product_line: ProductLine.security,
    product_tier: ProductTier.complete,
  } as const;

  it.each([
    [
      'Security Essentials with Endpoint Essentials',
      [
        securityEssentials,
        { product_line: ProductLine.endpoint, product_tier: ProductTier.essentials },
      ],
      false,
    ],
    [
      'Security Complete with Endpoint Essentials',
      [
        securityComplete,
        { product_line: ProductLine.endpoint, product_tier: ProductTier.essentials },
      ],
      false,
    ],
    [
      'Security Essentials with Endpoint Complete',
      [
        securityEssentials,
        { product_line: ProductLine.endpoint, product_tier: ProductTier.complete },
      ],
      true,
    ],
  ] as const)('gates agent tamper protection for %s', (_name, productTypes, enabled) => {
    const upsell = upsellingSections.find(({ id }) => id === 'endpoint_agent_tamper_protection');

    expect(upsell?.pli).toBe(ProductFeatureKey.endpointAgentTamperProtection);
    expect(
      getEnabledProductFeatures([...productTypes]).includes(
        ProductFeatureKey.endpointAgentTamperProtection
      )
    ).toBe(enabled);
  });
});
