/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import sinon from 'sinon';
import type { AwaitedProperties } from '@kbn/utility-types';
import type { RequestHandlerContext, SavedObjectReference } from '@kbn/core/server';
import { isSavedObjectErrorResult } from '@kbn/core/server';
import { savedObjectsClientMock, coreMock } from '@kbn/core/server/mocks';

import { CANVAS_TYPE } from '../common/lib/constants';
import { encode } from '../common/lib/embeddable_dataurl';
import type { CanvasWorkpad } from '../types';

import { createWorkpadRouteContext } from './workpad_route_context';

const mockGetReplacementPanel = jest.fn();

jest.mock('./kibana_services', () => ({
  embeddableService: {
    getTransforms: () => ({
      getReplacementPanel: mockGetReplacementPanel,
      transformIn: jest.fn((config: any) => {
        const { savedObjectId, ...remainingConfig } = config;
        return {
          state: { ...remainingConfig },
          references: [
            { id: savedObjectId, name: 'savedObjectRef', type: 'lens' },
          ] as SavedObjectReference[],
        };
      }),
      transformOut: jest.fn((config: any, references: SavedObjectReference[]) => {
        return { ...config, savedObjectId: references![0].id };
      }),
    }),
  },
  logger: {
    error: jest.fn(),
  },
}));

const runtimeExpression = `embeddable type="vis" 
  config="${encode({
    title: 'Test lens embeddable',
    savedObjectId: 'test-id',
  })}"`;

const storedExpression = `embeddable type="vis" config="${encode({
  title: 'Test lens embeddable',
})}"`;

const runtimeWorkpad = {
  id: 'workpad-id',
  pages: [
    {
      elements: [
        {
          id: 'element-id',
          expression: runtimeExpression,
        },
      ],
    },
  ],
};

const storedWorkpad = {
  pages: [
    {
      elements: [
        {
          id: 'element-id',
          expression: storedExpression,
        },
      ],
    },
  ],
};

const references: SavedObjectReference[] = [
  { id: 'test-id', name: 'element-id:savedObjectRef', type: 'lens' },
];

const savedObjectsClient = savedObjectsClientMock.create();

const mockContext = {
  core: {
    savedObjects: {
      client: savedObjectsClient,
    },
    featureFlags: {
      getBooleanValue: jest.fn().mockResolvedValue(true),
    },
  },
} as unknown as AwaitedProperties<RequestHandlerContext>;

const workpadRouteContext = createWorkpadRouteContext();

const now = new Date();

describe('workpad route context', () => {
  let clock: sinon.SinonFakeTimers;

  beforeEach(() => {
    jest.resetAllMocks();
    clock = sinon.useFakeTimers(now);
  });

  afterEach(() => {
    clock.restore();
  });

  describe('CREATE', () => {
    it('applies transformIn before saving', async () => {
      const expectedBody = {
        '@created': now.toISOString(),
        '@timestamp': now.toISOString(),
        ...storedWorkpad,
      };

      const canvasContext = await workpadRouteContext(
        coreMock.createCustomRequestHandlerContext(mockContext),
        undefined as any,
        undefined as any
      );

      const soResponse = {};
      (mockContext.core.savedObjects.client.create as jest.Mock).mockResolvedValue(soResponse);

      const result = await canvasContext.workpad.create(runtimeWorkpad as CanvasWorkpad);

      expect(mockContext.core.savedObjects.client.create).toHaveBeenCalledWith(
        CANVAS_TYPE,
        expectedBody,
        {
          id: runtimeWorkpad.id,
          references,
        }
      );

      expect(result).toBe(soResponse);
    });
  });

  describe('GET', () => {
    it('applies transformOut to the workpad saved object', async () => {
      const id = 'so-id';
      const canvasContext = await workpadRouteContext(
        coreMock.createCustomRequestHandlerContext(mockContext),
        undefined as any,
        undefined as any
      );

      (mockContext.core.savedObjects.client.get as jest.Mock).mockResolvedValue({
        attributes: storedWorkpad,
        references,
      });

      const result = await canvasContext.workpad.get(id);
      const { id: ingnoredId, ...expectedAttributes } = runtimeWorkpad;

      expect(mockContext.core.savedObjects.client.get).toHaveBeenCalledWith(CANVAS_TYPE, id);
      expect(result.attributes).toEqual(expectedAttributes);
      expect(mockGetReplacementPanel).toHaveBeenCalledWith(expect.any(Object), {
        savedObjectsClient,
      });
    });
  });

  describe('RESOLVE', () => {
    it('applies transformOut to the workpad saved object', async () => {
      const id = 'so-id';
      const canvasContext = await workpadRouteContext(
        coreMock.createCustomRequestHandlerContext(mockContext),
        undefined as any,
        undefined as any
      );

      (mockContext.core.savedObjects.client.resolve as jest.Mock).mockResolvedValue({
        saved_object: { attributes: storedWorkpad, references },
        outcome: 'exactMatch',
      });

      const result = await canvasContext.workpad.resolve(id);
      const { id: ingnoredId, ...expectedAttributes } = runtimeWorkpad;

      expect(mockContext.core.savedObjects.client.resolve).toHaveBeenCalledWith(CANVAS_TYPE, id);
      if (isSavedObjectErrorResult(result.saved_object)) {
        throw new Error('Expected a successful saved object result');
      }
      expect(result.saved_object.attributes).toEqual(expectedAttributes);
      expect(mockGetReplacementPanel).toHaveBeenCalledWith(expect.any(Object), {
        savedObjectsClient,
      });
    });
  });

  describe('UPDATE', () => {
    it('applies transformIn before saving', async () => {
      const id = 'workpad-id';
      const createdDate = new Date(2020, 1, 1).toISOString();

      const canvasContext = await workpadRouteContext(
        coreMock.createCustomRequestHandlerContext(mockContext),
        undefined as any,
        undefined as any
      );

      (mockContext.core.savedObjects.client.get as jest.Mock).mockReturnValue({
        attributes: {
          ...storedWorkpad,
          '@created': createdDate,
        },
        references,
      });

      const updatedRuntimeExpression = `embeddable type="vis" 
config="${encode({
        savedObjectId: 'test-id',
        title: 'Test lens embeddable with a new title',
      })}"`;
      const updatedStoredExpression = `embeddable type="vis" config="${encode({
        title: 'Test lens embeddable with a new title',
      })}"`;

      const updatedRuntimeWorkpad = {
        id: 'workpad-id',
        pages: [
          {
            elements: [
              {
                id: 'element-id',
                expression: updatedRuntimeExpression,
              },
            ],
          },
        ],
      };

      const updatedStoredWorkpad = {
        '@created': createdDate,
        '@timestamp': now.toISOString(),
        pages: [
          {
            elements: [
              {
                id: 'element-id',
                expression: updatedStoredExpression,
              },
            ],
          },
        ],
      };

      await canvasContext.workpad.update(id, updatedRuntimeWorkpad as CanvasWorkpad);
      expect(mockContext.core.savedObjects.client.create).toHaveBeenCalledWith(
        CANVAS_TYPE,
        updatedStoredWorkpad,
        {
          id,
          references,
          overwrite: true,
        }
      );
      expect(mockGetReplacementPanel).not.toHaveBeenCalled();
    });
  });
});
