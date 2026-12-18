/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { AS_CODE_DATA_VIEW_REFERENCE_TYPE } from '@kbn/as-code-data-views-schema';
import type { DiscoverSessionApiData } from '@kbn/as-code-discover-schema';
import { discoverSessionApiDataSchema } from '@kbn/as-code-discover-schema';
import { MAX_ID_LENGTH } from '@kbn/as-code-shared-schemas';
import type { Type } from '@kbn/config-schema';
import type { RequestHandlerContext, SavedObjectsType } from '@kbn/core/server';
import {
  coreMock,
  httpServerMock,
  httpServiceMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import { VIEW_MODE } from '@kbn/saved-search-plugin/common';
import {
  DISCOVER_SESSION_INTERNAL_API_BASE_PATH,
  DISCOVER_SESSION_INTERNAL_API_VERSION,
} from '../../common/constants';
import { registerSanitizeRoute } from './register_sanitize_route';
import { DiscoverTabType, MAX_DISCOVER_SESSION_TAGS } from '@kbn/discover-session-constants';
import type { DiscoverSessionSanitizeResponse } from './schema';
import type { DiscoverSessionSanitizeRequest } from './session_sanitize';
import {
  discoverSessionApiData,
  discoverSessionAttributes,
} from './transforms/transform_discover_session.fixtures';

const SANITIZE_PATH = `${DISCOVER_SESSION_INTERNAL_API_BASE_PATH}/_sanitize`;
const SANITIZE_IMPORT_PATH = `${DISCOVER_SESSION_INTERNAL_API_BASE_PATH}/_sanitize_import`;

describe('registerSanitizeRoute', () => {
  let router: ReturnType<typeof httpServiceMock.createRouter>;

  beforeEach(() => {
    router = httpServiceMock.createRouter();
    registerSanitizeRoute(router.versioned, loggingSystemMock.createLogger());
  });

  const getVersion = (path = SANITIZE_PATH) => {
    const version = router.versioned.getRoute('post', path).versions[
      DISCOVER_SESSION_INTERNAL_API_VERSION
    ];

    if (!version) {
      throw new Error(
        `No version [${DISCOVER_SESSION_INTERNAL_API_VERSION}] registered for ${path}`
      );
    }

    return version;
  };

  const getBodySchema = (): Type<unknown> => {
    const { validate } = getVersion().config;

    if (!validate || typeof validate === 'function' || !validate.request?.body) {
      throw new Error(`No request body validation registered for ${SANITIZE_PATH}`);
    }

    return validate.request.body as Type<unknown>;
  };

  const sanitize = async (body: DiscoverSessionSanitizeRequest) => {
    const response = httpServerMock.createResponseFactory();

    await getVersion().handler(
      {},
      httpServerMock.createKibanaRequest({ method: 'post', path: SANITIZE_PATH, body }),
      response
    );

    expect(response.ok).toHaveBeenCalledTimes(1);

    return response.ok.mock.calls[0][0]?.body as DiscoverSessionSanitizeResponse;
  };

  it('opts out of authorization because it only transforms request data', () => {
    const { config } = router.versioned.getRoute('post', SANITIZE_PATH);

    expect(config.access).toBe('internal');
    expect(config.security).toEqual({
      authz: { enabled: false, reason: expect.any(String) },
    });
  });

  it('returns sanitized session data without warnings for a valid session', async () => {
    const body = await sanitize({ attributes: discoverSessionAttributes });

    expect(body.data).toEqual(discoverSessionApiData);
    expect(body).not.toHaveProperty('warnings');
  });

  it('resolves the requested tag IDs into the sanitized session data', async () => {
    const body = await sanitize({
      attributes: discoverSessionAttributes,
      tags: ['tag-1', 'tag-2'],
    });

    expect(body.data.tags).toEqual(['tag-1', 'tag-2']);
  });

  it('surfaces the warnings emitted while transforming the session', async () => {
    const [firstTab, ...otherTabs] = discoverSessionAttributes.tabs;
    const body = await sanitize({
      attributes: {
        ...discoverSessionAttributes,
        tabs: [
          {
            ...firstTab,
            attributes: { ...firstTab.attributes, controlGroupJson: 'not-json' },
          },
          ...otherTabs,
        ],
      },
    });

    expect(body.warnings).toEqual([
      {
        type: 'dropped_property',
        tab_id: firstTab.id,
        key: 'control_panels',
        value: 'not-json',
        message: 'Invalid JSON.',
      },
    ]);
    expect(body.data.tabs).toHaveLength(discoverSessionAttributes.tabs.length);
  });

  it('rejects a request body with invalid session attributes', () => {
    const bodySchema = getBodySchema();

    expect(() => bodySchema.validate({ attributes: discoverSessionAttributes })).not.toThrow();
    expect(() => bodySchema.validate({ attributes: { title: 'Session' } })).toThrow(
      /\[attributes.tabs\]/
    );
    expect(() =>
      bodySchema.validate({ attributes: { ...discoverSessionAttributes, tabs: [] } })
    ).toThrow(/\[attributes.tabs\]/);
  });

  it('rejects a request body with oversized tags', () => {
    const bodySchema = getBodySchema();

    expect(() =>
      bodySchema.validate({
        attributes: discoverSessionAttributes,
        tags: new Array(MAX_DISCOVER_SESSION_TAGS + 1).fill('tag'),
      })
    ).toThrow(/\[tags\]: array size is/);
    expect(() =>
      bodySchema.validate({
        attributes: discoverSessionAttributes,
        tags: ['a'.repeat(MAX_ID_LENGTH + 1)],
      })
    ).toThrow(/\[tags.0\]: value has length/);
  });

  describe('_sanitize_import', () => {
    const sanitizeImport = async (body: DiscoverSessionApiData) => {
      const core = coreMock.createRequestHandlerContext();
      core.savedObjects.typeRegistry.getType.mockImplementation((type) =>
        type === 'index-pattern'
          ? ({ management: { displayName: 'data view' } } as SavedObjectsType)
          : undefined
      );
      const response = httpServerMock.createResponseFactory();

      await getVersion(SANITIZE_IMPORT_PATH).handler(
        { core: Promise.resolve(core) } as unknown as RequestHandlerContext,
        httpServerMock.createKibanaRequest({ method: 'post', path: SANITIZE_IMPORT_PATH, body }),
        response
      );

      expect(response.ok).toHaveBeenCalledTimes(1);

      return response.ok.mock.calls[0][0]?.body as DiscoverSessionSanitizeResponse;
    };

    it('validates the request body with the public session schema', () => {
      const { config } = router.versioned.getRoute('post', SANITIZE_IMPORT_PATH);

      expect(config.access).toBe('internal');
      expect(config.security).toEqual({
        authz: { enabled: false, reason: expect.any(String) },
      });
      expect(getVersion(SANITIZE_IMPORT_PATH).config.validate).toMatchObject({
        request: { body: discoverSessionApiDataSchema },
      });
    });

    it('round-trips a session with an inline data view without warnings or related items', async () => {
      const body = await sanitizeImport(discoverSessionApiData);

      expect(body).toEqual({ data: discoverSessionApiData });
    });

    it('reports referenced tags and data views as related items', async () => {
      const body = await sanitizeImport({
        title: 'Referenced session',
        description: '',
        tags: ['tag-1'],
        tabs: [
          {
            id: 'tab-classic',
            label: 'Classic',
            type: DiscoverTabType.Default,
            data_source: { type: AS_CODE_DATA_VIEW_REFERENCE_TYPE, ref_id: 'dv-1' },
            filters: [],
            sort: [],
            view_mode: VIEW_MODE.DOCUMENT_LEVEL,
            hide_chart: false,
            hide_table: false,
          },
        ],
      });

      expect(body.related_items).toEqual([
        { type: 'tag', type_label: 'tag', id: 'tag-1' },
        { type: 'index-pattern', type_label: 'data view', id: 'dv-1' },
      ]);
      expect(body.related_items_count).toBe(2);
    });
  });
});
