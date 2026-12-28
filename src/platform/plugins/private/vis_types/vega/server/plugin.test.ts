/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject, of } from 'rxjs';
import { coreMock } from '@kbn/core/server/mocks';
import {
  createEmbeddableSetupMock,
  mockGetDrilldownsSchema,
} from '@kbn/embeddable-plugin/server/mocks';
import { savedObjectsManagementPluginMock } from '@kbn/saved-objects-management-plugin/server/mocks';
import type { SerializedVis } from '@kbn/visualizations-plugin/common';
import { VEGA_EMBEDDABLE_TYPE, VEGA_MAX_SPEC_LENGTH } from '@kbn/vega-constants';
import { VisTypeVegaPlugin } from './plugin';
import { VEGA_SAVED_OBJECT_TYPE } from '../common/constants';
import { vegaApiBodyEntry } from './api/api_body_entry';
import { LEGACY_VEGA_PANEL_REPLACEMENT_FEATURE_FLAG } from './legacy_vega_panel_replacement/constants';

describe('VisTypeVegaPlugin (server)', () => {
  const plugins: VisTypeVegaPlugin[] = [];

  const setupPlugin = ({
    legacyVegaPanelReplacementEnabled = false,
  }: { legacyVegaPanelReplacementEnabled?: boolean } = {}) => {
    const coreSetup = coreMock.createSetup();
    const coreStart = coreMock.createStart();
    const replacementFlag$ = new BehaviorSubject(legacyVegaPanelReplacementEnabled);
    coreStart.featureFlags.getBooleanValue$.mockImplementation((key, fallback) =>
      key === LEGACY_VEGA_PANEL_REPLACEMENT_FEATURE_FLAG ? replacementFlag$ : of(fallback)
    );
    const embeddable = createEmbeddableSetupMock();
    const savedObjectsManagement = savedObjectsManagementPluginMock.createSetupContract();
    const visualizations = {
      registerReadOnlyVisType: jest.fn(),
      registerLegacyPanelReplacement: jest.fn(),
    };

    const initializerContext = coreMock.createPluginInitializerContext();
    const plugin = new VisTypeVegaPlugin(initializerContext);
    plugins.push(plugin);
    plugin.setup(coreSetup, { embeddable, savedObjectsManagement, visualizations });
    plugin.start(coreStart);

    return {
      embeddable,
      savedObjectsManagement,
      visualizations,
      replacementFlag$,
      logger: initializerContext.logger.get(),
    };
  };

  afterEach(() => {
    plugins.splice(0).forEach((plugin) => plugin.stop());
  });

  test('registers a server definition for vega', () => {
    const { embeddable } = setupPlugin();

    expect(embeddable.registerEmbeddableServerDefinition).toHaveBeenCalledTimes(1);
    expect(embeddable.registerEmbeddableServerDefinition).toHaveBeenCalledWith(
      VEGA_EMBEDDABLE_TYPE,
      expect.any(Object)
    );
  });

  test('exposes a by-value and by-reference schema', () => {
    const { embeddable } = setupPlugin();

    const [, serverDefinition] = embeddable.registerEmbeddableServerDefinition.mock.calls[0];
    const schema = serverDefinition.getSchema(mockGetDrilldownsSchema);
    expect(schema).toBeDefined();

    const validSpec = { format: 'hjson', value: '{ mark: point }' };
    const parsed = schema!.parse({ spec: validSpec, unknown_key: 'ignored' });
    expect(parsed.spec).toEqual(validSpec);
    expect(parsed).not.toHaveProperty('unknown_key');

    expect(() => schema!.parse({})).toThrow();
    expect(() => schema!.parse({ spec: 123 })).toThrow();
    expect(() => schema!.parse({ spec: '' })).toThrow();
    // An empty HJSON spec is valid, so the panel renders the Vega spec error in place.
    expect(schema!.parse({ spec: { format: 'hjson', value: '' } }).spec).toEqual({
      format: 'hjson',
      value: '',
    });
    expect(() => schema!.parse({ spec: { format: 'json', value: 'not-an-object' } })).toThrow();

    // The library item owns the query and filters.
    const query = { language: 'kql', expression: 'bytes > 1000' };
    expect(schema!.parse({ ref_id: 'library-item', query })).toEqual({ ref_id: 'library-item' });
  });

  test('registers the Vega library item API body entry', () => {
    const { savedObjectsManagement } = setupPlugin();

    expect(savedObjectsManagement.registerApiBodyEntry).toHaveBeenCalledWith(
      VEGA_SAVED_OBJECT_TYPE,
      vegaApiBodyEntry
    );
  });

  describe('legacy Vega panel replacement', () => {
    const args = {
      savedVis: {
        title: 'Legacy Vega',
        type: 'vega',
        params: { spec: '{ mark: point }' },
        data: { aggs: [], searchSource: {} },
      } as SerializedVis,
      panelConfig: {},
    };

    const getReplacement = (visualizations: ReturnType<typeof setupPlugin>['visualizations']) => {
      expect(visualizations.registerLegacyPanelReplacement).toHaveBeenCalledWith('vega', {
        to: VEGA_EMBEDDABLE_TYPE,
        replace: expect.any(Function),
      });
      return visualizations.registerLegacyPanelReplacement.mock.calls[0][1];
    };

    test('follows the dynamic vega.legacyPanelReplacement flag', () => {
      const { visualizations, replacementFlag$ } = setupPlugin();
      const { replace } = getReplacement(visualizations);

      expect(replace(args)).toBeUndefined();

      replacementFlag$.next(true);
      expect(replace(args)).toEqual({
        title: 'Legacy Vega',
        description: undefined,
        spec: { format: 'hjson', value: '{ mark: point }' },
      });
    });

    test('logs a warning and leaves a panel it cannot represent unchanged', () => {
      const { visualizations, logger } = setupPlugin({ legacyVegaPanelReplacementEnabled: true });
      const { replace } = getReplacement(visualizations);
      const spec = `// ${'x'.repeat(VEGA_MAX_SPEC_LENGTH)}`;

      expect(
        replace({
          ...args,
          savedVis: {
            ...args.savedVis,
            params: { spec },
          } as SerializedVis,
        })
      ).toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(
        `Legacy Vega panel was not replaced with a vega panel, because its HJSON spec has ${spec.length} characters, over the limit of ${VEGA_MAX_SPEC_LENGTH}`
      );
    });
  });
});
