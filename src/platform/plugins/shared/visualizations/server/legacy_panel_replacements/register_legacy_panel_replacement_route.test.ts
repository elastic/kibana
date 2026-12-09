/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RequestHandlerContext } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { coreMock, httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { ObjectType } from '@kbn/config-schema';
import { registerLegacyPanelReplacementRoute } from './register_legacy_panel_replacement_route';
import type { LegacyPanelReplacement } from './types';

describe('legacy panel replacement route', () => {
  const setup = (replacements: Record<string, LegacyPanelReplacement> = {}) => {
    const http = coreMock.createSetup().http;
    const logger = loggingSystemMock.createLogger();
    registerLegacyPanelReplacementRoute(http, (visType) => replacements[visType], logger);
    const router = jest.mocked(http.createRouter).mock.results[0].value;
    const [{ validate }, handler] = (router.versioned.post as jest.Mock).mock.results[0].value
      .addVersion.mock.calls[0];
    const bodySchema: ObjectType = validate.request.body;

    const coreContext = coreMock.createRequestHandlerContext();
    const ctx = {
      resolve: jest.fn(async () => ({ core: coreContext })),
    } as unknown as RequestHandlerContext;

    const request = async (body: Record<string, unknown>) => {
      const res = httpServerMock.createResponseFactory();
      await handler(
        ctx,
        httpServerMock.createKibanaRequest({ body: bodySchema.validate(body) }),
        res
      );
      return res;
    };

    return { bodySchema, logger, request, getSavedObject: coreContext.savedObjects.client.get };
  };

  const savedObject = (visType: string) => ({
    id: 'legacy-vis',
    type: 'visualization',
    attributes: { title: 'Legacy', visState: JSON.stringify({ type: visType, params: {} }) },
    references: [],
  });

  const panelSettings = {
    title: 'Panel title',
    description: 'Panel description',
    hide_title: true,
    hide_border: false,
    time_range: { from: 'now-7d', to: 'now' },
    drilldowns: [{ label: 'Go to discover', trigger: 'on_apply_filter', type: 'discover' }],
    uiState: { vis: { legendOpen: false } },
  };

  it('replaces a panel with the replacement registered for its vis type', async () => {
    const replaceByReference = jest.fn(({ panelConfig }) => ({ ...panelConfig, ref: 'new' }));
    const { request, getSavedObject } = setup({
      vega: { to: 'vega', replace: jest.fn(), replaceByReference },
    });
    getSavedObject.mockResolvedValue(savedObject('vega'));

    const res = await request({ savedObjectId: 'legacy-vis', ...panelSettings });

    expect(replaceByReference).toHaveBeenCalledWith(
      expect.objectContaining({ savedObjectId: 'legacy-vis', panelConfig: panelSettings })
    );
    expect(res.ok).toHaveBeenCalledWith({
      body: { replacementPanel: { type: 'vega', config: { ...panelSettings, ref: 'new' } } },
    });
  });

  it('keeps a panel whose vis type has no by-reference replacement, and logs it', async () => {
    const { logger, request, getSavedObject } = setup({
      markdown: { to: 'markdown', replace: jest.fn() },
    });

    getSavedObject.mockResolvedValueOnce(savedObject('markdown'));
    expect((await request({ savedObjectId: 'legacy-vis' })).ok).toHaveBeenCalledWith({ body: {} });
    getSavedObject.mockResolvedValueOnce(savedObject('area'));
    expect((await request({ savedObjectId: 'legacy-vis' })).ok).toHaveBeenCalledWith({ body: {} });

    expect(logger.debug).toHaveBeenCalledWith(
      'By-reference legacy markdown panel [legacy-vis] was not replaced, because no by-reference replacement is registered for its vis type'
    );
    expect(logger.debug).toHaveBeenCalledWith(
      'By-reference legacy area panel [legacy-vis] was not replaced, because no by-reference replacement is registered for its vis type'
    );
  });

  it('responds with the status of a saved object error', async () => {
    const { request, getSavedObject } = setup();
    getSavedObject.mockRejectedValue(
      SavedObjectsErrorHelpers.createGenericNotFoundError('visualization', 'legacy-vis')
    );

    const res = await request({ savedObjectId: 'legacy-vis' });

    expect(res.customError).toHaveBeenCalledWith({
      statusCode: 404,
      body: { message: 'Saved object [visualization/legacy-vis] not found' },
    });
  });

  describe('body', () => {
    it('accepts the panel settings of a legacy visualization panel and drops other keys', () => {
      const { bodySchema } = setup();

      expect(
        bodySchema.validate({ savedObjectId: 'legacy-vis', ...panelSettings, vis: { colors: {} } })
      ).toEqual({ savedObjectId: 'legacy-vis', ...panelSettings });
    });

    it('bounds the panel settings', () => {
      const { bodySchema } = setup();

      expect(() =>
        bodySchema.validate({ savedObjectId: 'legacy-vis', title: 'a'.repeat(1025) })
      ).toThrow();
      expect(() =>
        bodySchema.validate({
          savedObjectId: 'legacy-vis',
          time_range: { from: 'a'.repeat(257), to: 'now' },
        })
      ).toThrow();
      expect(() =>
        bodySchema.validate({
          savedObjectId: 'legacy-vis',
          drilldowns: Array.from({ length: 101 }, () => panelSettings.drilldowns[0]),
        })
      ).toThrow();
    });
  });
});
