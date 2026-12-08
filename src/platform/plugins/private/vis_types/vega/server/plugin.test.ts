/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject, of } from 'rxjs';
import type { RequestHandlerContext } from '@kbn/core/server';
import { coreMock, httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import {
  createEmbeddableSetupMock,
  mockGetDrilldownsSchema,
} from '@kbn/embeddable-plugin/server/mocks';
import type { SerializedVis } from '@kbn/visualizations-plugin/common';
import { VEGA_EMBEDDABLE_TYPE, VEGA_MAX_FILTERS, VEGA_MAX_SPEC_LENGTH } from '@kbn/vega-constants';
import { VisTypeVegaPlugin } from './plugin';
import {
  LEGACY_VEGA_PANEL_REPLACEMENT_FEATURE_FLAG,
  VEGA_LEGACY_VISUALIZATION_API_PATH,
} from '../common/constants';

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
    const visualizations = {
      registerReadOnlyVisType: jest.fn(),
      registerLegacyPanelReplacement: jest.fn(),
    };

    const initializerContext = coreMock.createPluginInitializerContext();
    const rootLogger = loggingSystemMock.createLogger();
    const legacyPanelReplacementLogger = loggingSystemMock.createLogger();
    rootLogger.get.mockImplementation((context) =>
      context === 'legacyPanelReplacement' ? legacyPanelReplacementLogger : rootLogger
    );
    jest.mocked(initializerContext.logger.get).mockReturnValue(rootLogger);
    const plugin = new VisTypeVegaPlugin(initializerContext);
    plugins.push(plugin);
    plugin.setup(coreSetup, { embeddable, visualizations });
    plugin.start(coreStart);

    return {
      coreSetup,
      embeddable,
      visualizations,
      replacementFlag$,
      /** The `legacyPanelReplacement` logger, which logs every legacy panel replacement decision. */
      logger: legacyPanelReplacementLogger,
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

  test('rejects a stored panel that references a legacy Vega visualization', () => {
    const { embeddable } = setupPlugin();

    const [, serverDefinition] = embeddable.registerEmbeddableServerDefinition.mock.calls[0];
    const schema = serverDefinition.getSchema(mockGetDrilldownsSchema);

    // `legacy_ref_id` exists only in the browser, so it is never a stored `vega` panel.
    expect(() => schema!.parse({ legacy_ref_id: 'legacy-vis', title: 'Legacy' })).toThrow();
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
        replaceByReference: expect.any(Function),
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

    test('logs a warning and leaves a panel over the limits unchanged', () => {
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

    describe('by reference', () => {
      const drilldowns = [
        {
          label: 'Go to discover',
          trigger: 'on_apply_filter',
          type: 'discover_drilldown',
          use_filters: true,
          use_time_range: true,
        },
      ];
      const byReferenceArgs = {
        ...args,
        savedObjectId: 'legacy-vis',
        panelConfig: {
          title: 'Panel title',
          hide_title: true,
          time_range: { from: 'now-7d', to: 'now' },
          drilldowns,
          uiState: { vis: { legendOpen: false } },
        },
      };

      test('returns a legacy-referencing vega panel with the panel settings and uiState unchanged', () => {
        const { visualizations } = setupPlugin({ legacyVegaPanelReplacementEnabled: true });
        const { replaceByReference } = getReplacement(visualizations);

        expect(replaceByReference!(byReferenceArgs)).toEqual({
          legacy_ref_id: 'legacy-vis',
          title: 'Panel title',
          hide_title: true,
          time_range: { from: 'now-7d', to: 'now' },
          drilldowns,
          legacy_ui_state: { vis: { legendOpen: false } },
        });
      });

      test('logs a by-reference panel it replaces', () => {
        const { visualizations, logger } = setupPlugin({ legacyVegaPanelReplacementEnabled: true });
        const { replaceByReference } = getReplacement(visualizations);

        replaceByReference!(byReferenceArgs);

        expect(logger.debug).toHaveBeenCalledWith(
          'By-reference legacy Vega panel [legacy-vis] was replaced with a vega panel'
        );
      });

      test('follows the dynamic vega.legacyPanelReplacement flag', () => {
        const { visualizations, replacementFlag$, logger } = setupPlugin();
        const { replaceByReference } = getReplacement(visualizations);

        expect(replaceByReference!(byReferenceArgs)).toBeUndefined();
        expect(logger.debug).toHaveBeenCalledWith(
          'By-reference legacy Vega panel [legacy-vis] was not replaced with a vega panel, because vega.legacyPanelReplacement is off'
        );

        replacementFlag$.next(true);
        expect(replaceByReference!(byReferenceArgs)).toEqual(
          expect.objectContaining({ legacy_ref_id: 'legacy-vis' })
        );
      });

      test('replaces a visualization over the spec length limit, and logs a warning', () => {
        const { visualizations, logger } = setupPlugin({ legacyVegaPanelReplacementEnabled: true });
        const { replaceByReference } = getReplacement(visualizations);
        const spec = `// ${'x'.repeat(VEGA_MAX_SPEC_LENGTH)}`;

        expect(
          replaceByReference!({
            ...byReferenceArgs,
            savedVis: { ...args.savedVis, params: { spec } } as SerializedVis,
          })
        ).toEqual(expect.objectContaining({ legacy_ref_id: 'legacy-vis' }));
        expect(logger.warn).toHaveBeenCalledWith(
          `By-reference legacy Vega panel [legacy-vis] was replaced with a vega panel, though its HJSON spec has ${spec.length} characters, over the limit of ${VEGA_MAX_SPEC_LENGTH}`
        );
      });

      test('replaces a visualization over the filter limit, and logs a warning', () => {
        const { visualizations, logger } = setupPlugin({ legacyVegaPanelReplacementEnabled: true });
        const { replaceByReference } = getReplacement(visualizations);
        const filter = Array.from({ length: VEGA_MAX_FILTERS + 1 }, () => ({
          meta: {},
          query: { match_all: {} },
        }));

        expect(
          replaceByReference!({
            ...byReferenceArgs,
            savedVis: { ...args.savedVis, data: { aggs: [], searchSource: { filter } } },
          })
        ).toEqual(expect.objectContaining({ legacy_ref_id: 'legacy-vis' }));
        expect(logger.warn).toHaveBeenCalledWith(
          `By-reference legacy Vega panel [legacy-vis] was replaced with a vega panel, though it has ${
            VEGA_MAX_FILTERS + 1
          } filters, over the limit of ${VEGA_MAX_FILTERS}`
        );
      });

      test('logs a warning and keeps a visualization without a spec', () => {
        const { visualizations, logger } = setupPlugin({ legacyVegaPanelReplacementEnabled: true });
        const { replaceByReference } = getReplacement(visualizations);

        expect(
          replaceByReference!({
            ...byReferenceArgs,
            savedVis: { ...args.savedVis, params: {} } as SerializedVis,
          })
        ).toBeUndefined();
        expect(logger.warn).toHaveBeenCalledWith(
          'By-reference legacy Vega panel [legacy-vis] was not replaced with a vega panel, because Legacy Vega visualization is missing spec'
        );
      });
    });
    test('logs the legacy visualization route conversion warnings with the replacement decisions', async () => {
      const { coreSetup, logger } = setupPlugin({ legacyVegaPanelReplacementEnabled: true });
      const versionedGet = jest.mocked(coreSetup.http.createRouter).mock.results[0].value.versioned
        .get as jest.Mock;
      const routeIndex = versionedGet.mock.calls.findIndex(([{ path }]) =>
        path.startsWith(VEGA_LEGACY_VISUALIZATION_API_PATH)
      );
      const [, handler] = versionedGet.mock.results[routeIndex].value.addVersion.mock.calls[0];
      const coreContext = coreMock.createRequestHandlerContext();
      coreContext.featureFlags.getBooleanValue.mockResolvedValue(true);
      coreContext.savedObjects.client.get.mockResolvedValue({
        id: 'legacy-vis',
        type: 'visualization',
        attributes: {
          title: 'Legacy',
          visState: JSON.stringify({ type: 'vega', params: { spec: '{ mark: bar }' } }),
          kibanaSavedObjectMeta: {
            searchSourceJSON: JSON.stringify({
              query: { language: 'lucene', query: { match_all: {} } },
            }),
          },
        },
        references: [],
      });

      await handler(
        {
          resolve: jest.fn(async () => ({ core: coreContext })),
        } as unknown as RequestHandlerContext,
        httpServerMock.createKibanaRequest({ params: { id: 'legacy-vis' } }),
        httpServerMock.createResponseFactory()
      );

      expect(logger.warn).toHaveBeenCalledWith(
        'Dropped a legacy Vega panel query stored as Elasticsearch DSL'
      );
    });
  });
});
