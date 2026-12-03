/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import type { SavedObjectsCollectMultiNamespaceReferencesResponse } from '@kbn/core-saved-objects-api-server';
import type {
  SavedObject,
  SavedObjectsExtensions,
  SavedObjectsRawDocSource,
} from '@kbn/core-saved-objects-server';
import { collectMultiNamespaceReferences } from './internals/collect_multi_namespace_references';
import { performCollectMultiNamespaceReferences } from './collect_multinamespaces_references';
import { apiContextMock, type ApiExecutionContextMock } from '../../mocks';
import { savedObjectsExtensionsMock } from '../../mocks/saved_objects_extensions.mock';

jest.mock('./internals/collect_multi_namespace_references', () => ({
  collectMultiNamespaceReferences: jest.fn(),
}));

const mockCollect = collectMultiNamespaceReferences as jest.MockedFunction<
  typeof collectMultiNamespaceReferences
>;

const RULED_TYPE = 'ruled';
const PLAIN_TYPE = 'plain';
const INDEX = '.kibana_mock';

const storedDoc = (id: string, attributes: { private: boolean }) => ({
  found: true,
  _index: INDEX,
  _id: `${RULED_TYPE}:${id}`,
  _seq_no: 1,
  _primary_term: 1,
  _source: { type: RULED_TYPE, [RULED_TYPE]: attributes, namespaces: ['default'], references: [] },
});

const collected: SavedObjectsCollectMultiNamespaceReferencesResponse = {
  objects: [
    { type: PLAIN_TYPE, id: 'dashboard', spaces: ['default'], inboundReferences: [] },
    {
      type: RULED_TYPE,
      id: 'private',
      spaces: ['default', 'other'],
      inboundReferences: [{ type: PLAIN_TYPE, id: 'dashboard', name: 'ref-1' }],
    },
    {
      type: RULED_TYPE,
      id: 'public',
      spaces: ['default'],
      inboundReferences: [{ type: PLAIN_TYPE, id: 'dashboard', name: 'ref-2' }],
    },
    {
      type: PLAIN_TYPE,
      id: 'child',
      spaces: ['default'],
      inboundReferences: [
        { type: RULED_TYPE, id: 'private', name: 'ref-3' },
        { type: RULED_TYPE, id: 'public', name: 'ref-4' },
      ],
    },
    { type: RULED_TYPE, id: 'gone', spaces: [], inboundReferences: [], isMissing: true },
  ],
};

describe('performCollectMultiNamespaceReferences access rules', () => {
  let context: ApiExecutionContextMock;
  let extensions: SavedObjectsExtensions;
  let accessRulesExtension: ReturnType<
    typeof savedObjectsExtensionsMock.createAccessRulesExtension
  >;

  const perform = () =>
    performCollectMultiNamespaceReferences(
      {
        objects: [{ type: PLAIN_TYPE, id: 'dashboard' }],
        options: { namespace: 'default' },
      },
      { ...context, extensions }
    );

  beforeEach(() => {
    mockCollect.mockReset();
    mockCollect.mockResolvedValue(collected);
    context = apiContextMock.create({ allowedTypes: [RULED_TYPE, PLAIN_TYPE] });
    accessRulesExtension = savedObjectsExtensionsMock.createAccessRulesExtension();
    accessRulesExtension.hasReadRules.mockImplementation((type) => type === RULED_TYPE);
    accessRulesExtension.canRead.mockImplementation(async ({ objects }) =>
      objects.map((object) => !(object as SavedObject<{ private: boolean }>).attributes.private)
    );
    extensions = { accessRulesExtension };
    context.serializer.generateRawId.mockImplementation((_namespace, type, id) => `${type}:${id}`);
    context.client.mget.mockResponse({
      docs: [storedDoc('private', { private: true }), storedDoc('public', { private: false })],
    } as estypes.MgetResponse<SavedObjectsRawDocSource>);
  });

  it('loads present ruled objects in one mget and checks them in one batch', async () => {
    await perform();

    expect(context.client.mget).toHaveBeenCalledTimes(1);
    const [[{ docs }]] = context.client.mget.mock.calls as unknown as Array<
      [{ docs: Array<{ _id: string }> }]
    >;
    // plain types and missing objects are not loaded
    expect(docs.map(({ _id }) => _id)).toEqual([`${RULED_TYPE}:private`, `${RULED_TYPE}:public`]);
    expect(accessRulesExtension.canRead).toHaveBeenCalledTimes(1);
    expect(accessRulesExtension.canRead).toHaveBeenCalledWith({
      objects: [
        expect.objectContaining({ id: 'private', attributes: { private: true } }),
        expect.objectContaining({ id: 'public', attributes: { private: false } }),
      ],
      namespace: 'default',
    });
  });

  it('reports a denied object as missing and removes it from inbound references', async () => {
    const { objects } = await perform();

    expect(objects).toEqual([
      collected.objects[0],
      { type: RULED_TYPE, id: 'private', spaces: [], inboundReferences: [], isMissing: true },
      collected.objects[2],
      {
        ...collected.objects[3],
        inboundReferences: [{ type: RULED_TYPE, id: 'public', name: 'ref-4' }],
      },
      collected.objects[4],
    ]);
  });

  it('reports every denied object as missing, leaving no inbound references to them', async () => {
    accessRulesExtension.canRead.mockImplementation(async ({ objects }) =>
      objects.map(() => false)
    );

    const { objects } = await perform();

    expect(objects[1]).toEqual(expect.objectContaining({ id: 'private', isMissing: true }));
    expect(objects[2]).toEqual(expect.objectContaining({ id: 'public', isMissing: true }));
    expect(objects[3].inboundReferences).toEqual([]);
  });

  it('returns the response unchanged when every object is allowed', async () => {
    accessRulesExtension.canRead.mockImplementation(async ({ objects }) => objects.map(() => true));

    await expect(perform()).resolves.toBe(collected);
  });

  it('does not read anything when no returned type has read rules', async () => {
    accessRulesExtension.hasReadRules.mockReturnValue(false);

    await expect(perform()).resolves.toBe(collected);
    expect(context.client.mget).not.toHaveBeenCalled();
    expect(accessRulesExtension.canRead).not.toHaveBeenCalled();
  });

  it('skips rules without the access rules extension', async () => {
    extensions = {};

    await expect(perform()).resolves.toBe(collected);
    expect(context.client.mget).not.toHaveBeenCalled();
  });
});
