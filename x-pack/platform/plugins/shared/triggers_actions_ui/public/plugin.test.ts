/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { coreMock } from '@kbn/core/public/mocks';
import { chartPluginMock } from '@kbn/charts-plugin/public/mocks';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';
import type { DataViewEditorStart } from '@kbn/data-view-editor-plugin/public';
import { dataViewPluginMocks } from '@kbn/data-views-plugin/public/mocks';
import { expressionsPluginMock } from '@kbn/expressions-plugin/public/mocks';
import { featuresPluginMock } from '@kbn/features-plugin/public/mocks';
import type { FieldFormatsRegistry } from '@kbn/field-formats-plugin/common';
import { fieldFormatsServiceMock } from '@kbn/field-formats-plugin/public/mocks';
import { fieldsMetadataPluginPublicMock } from '@kbn/fields-metadata-plugin/public/mocks';
import { lensPluginMock } from '@kbn/lens-plugin/public/mocks';
import { licensingMock } from '@kbn/licensing-plugin/public/mocks';
import { managementPluginMock } from '@kbn/management-plugin/public/mocks';
import { securityMock } from '@kbn/security-plugin/public/mocks';
import { sharePluginMock } from '@kbn/share-plugin/public/mocks';
import { uiActionsPluginMock } from '@kbn/ui-actions-plugin/public/mocks';
import { unifiedSearchPluginMock } from '@kbn/unified-search-plugin/public/mocks';
import { kqlPluginMock } from '@kbn/kql/public/mocks';
import type { ActionsPublicPluginSetup } from '@kbn/actions-plugin/public';
import { Plugin } from './plugin';

const createPluginsStart = () => {
  const coreStart = coreMock.createStart();
  return {
    security: securityMock.createStart(),
    data: dataPluginMock.createStartContract(),
    dataViews: dataViewPluginMocks.createStartContract(),
    dataViewEditor: {
      openEditor: jest.fn(),
    } as unknown as DataViewEditorStart,
    charts: chartPluginMock.createStartContract(),
    navigateToApp: coreStart.application.navigateToApp,
    features: featuresPluginMock.createStart(),
    expressions: expressionsPluginMock.createStartContract(),
    unifiedSearch: unifiedSearchPluginMock.createStartContract(),
    kql: kqlPluginMock.createStartContract(),
    licensing: licensingMock.createStart(),
    fieldFormats: fieldFormatsServiceMock.createStartContract() as FieldFormatsRegistry,
    lens: lensPluginMock.createStartContract(),
    fieldsMetadata: fieldsMetadataPluginPublicMock.createStartContract(),
    uiActions: uiActionsPluginMock.createStartContract(),
    share: sharePluginMock.createStartContract(),
  };
};

describe('Plugin Stack Alerts management registration', () => {
  it('registers the Alerts page for project side nav only so it stays out of global search', () => {
    const management = managementPluginMock.createSetupContract();
    const plugin = new Plugin(
      coreMock.createPluginInitializerContext({
        enableExperimental: [],
        rules: { enabled: false },
      })
    );

    plugin.setup(coreMock.createSetup(), {
      security: securityMock.createSetup(),
      management,
      actions: {
        validateEmailAddresses: jest.fn(),
        enabledEmailServices: ['*'],
        isWebhookSslWithPfxEnabled: jest.fn(),
      } as unknown as ActionsPublicPluginSetup,
      share: sharePluginMock.createSetupContract(),
    });

    expect(management.sections.section.insightsAndAlerting.registerApp).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'triggersActionsAlerts',
        visibleIn: ['projectSideNav'],
      })
    );
  });
});

describe('Plugin getClassicRulesPage', () => {
  it('returns a React element for the given page props', () => {
    const plugin = new Plugin(
      coreMock.createPluginInitializerContext({
        enableExperimental: [],
        rules: { enabled: false },
      })
    );

    plugin.setup(coreMock.createSetup(), {
      security: securityMock.createSetup(),
      management: managementPluginMock.createSetupContract(),
      actions: {
        validateEmailAddresses: jest.fn(),
        enabledEmailServices: ['*'],
        isWebhookSslWithPfxEnabled: jest.fn(),
      } as unknown as ActionsPublicPluginSetup,
      share: sharePluginMock.createSetupContract(),
    });

    const start = plugin.start(coreMock.createStart(), createPluginsStart());
    const element = start.getClassicRulesPage({
      coreStart: coreMock.createStart(),
      setBreadcrumbs: jest.fn(),
    });

    expect(React.isValidElement(element)).toBe(true);
  });
});

describe('Plugin getConnectorTypeIcon', () => {
  const startPlugin = () => {
    const plugin = new Plugin(
      coreMock.createPluginInitializerContext({
        enableExperimental: [],
        rules: { enabled: false },
      })
    );

    const setup = plugin.setup(coreMock.createSetup(), {
      security: securityMock.createSetup(),
      management: managementPluginMock.createSetupContract(),
      actions: {
        validateEmailAddresses: jest.fn(),
        enabledEmailServices: ['*'],
        isWebhookSslWithPfxEnabled: jest.fn(),
      } as unknown as ActionsPublicPluginSetup,
      share: sharePluginMock.createSetupContract(),
    });

    const coreStart = coreMock.createStart();
    jest
      .spyOn(coreStart.http.basePath, 'prepend')
      .mockImplementation((path: string) => `/base${path}`);
    return { setup, start: plugin.start(coreStart, createPluginsStart()) };
  };

  it('prepends the core base path to a relative internal spec icon', () => {
    const { start } = startPlugin();

    expect(
      start.getConnectorTypeIcon('.catalog-only', '/internal/actions/icons/catalog-only')
    ).toBe('/base/internal/actions/icons/catalog-only');
  });

  it('returns an EUI glyph spec icon as is', () => {
    const { start } = startPlugin();

    expect(start.getConnectorTypeIcon('.catalog-only', 'key')).toBe('key');
  });

  it('falls back to the icon of a type registered in the action type registry', () => {
    const { start } = startPlugin();
    start.actionTypeRegistry.register({
      id: '.legacy-registered',
      iconClass: 'logoEmail',
    } as unknown as Parameters<typeof start.actionTypeRegistry.register>[0]);

    expect(start.getConnectorTypeIcon('.legacy-registered')).toBe('logoEmail');
  });

  it('falls back to plugs for an unknown type', () => {
    const { start } = startPlugin();

    expect(start.getConnectorTypeIcon('.unknown-type')).toBe('plugs');
  });
});
