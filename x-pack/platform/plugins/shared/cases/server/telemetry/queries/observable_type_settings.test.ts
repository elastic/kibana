/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock, savedObjectsRepositoryMock } from '@kbn/core/server/mocks';
import { getObservableTypeSettingsTelemetryData } from './observable_type_settings';
import { TelemetrySavedObjectsClient } from '../telemetry_saved_objects_client';

const HOSTNAME = 'observable-type-hostname';
const IPV4 = 'observable-type-ipv4';
const CUSTOM = 'my-secret-type';

type Attributes = Record<string, unknown>;

describe('getObservableTypeSettingsTelemetryData', () => {
  const logger = loggingSystemMock.createLogger();
  const repository = savedObjectsRepositoryMock.create();
  const savedObjectsClient = new TelemetrySavedObjectsClient(repository);
  const pit = { id: 'pit-id' };

  const toPage = (configurations: Attributes[]) => ({
    total: configurations.length,
    per_page: 1000,
    page: 1,
    pit_id: pit.id,
    saved_objects: configurations.map((attributes, index) => ({
      id: `${index}`,
      type: 'cases-configure',
      references: [],
      score: 0,
      sort: [`${index}`],
      attributes,
    })),
  });

  const collect = (...pages: Attributes[][]) => {
    repository.openPointInTimeForType.mockResolvedValue(pit);
    repository.closePointInTime.mockResolvedValue({ succeeded: true, num_freed: 1 });
    pages.forEach((page) => repository.find.mockResolvedValueOnce(toPage(page)));
    return getObservableTypeSettingsTelemetryData({ savedObjectsClient, logger });
  };

  const sec = (attributes: Attributes) => ({ owner: 'securitySolution', ...attributes });

  beforeEach(() => {
    // The point in time finder mock of the repository must keep its implementation.
    jest.clearAllMocks();
    repository.find.mockReset();
  });

  it('returns zeros when no configuration has settings', async () => {
    expect(
      await collect([sec({}), sec({ observableTypeSettings: [] }), sec({ observableTypes: [] })])
    ).toStrictEqual({
      configurationsWithSettings: 0,
      customFieldsAdded: 0,
      disabledDefaultFields: [],
    });
  });

  it('counts disabled default paths and added paths of built-in types', async () => {
    const res = await collect([
      sec({
        observableTypeSettings: [
          {
            key: HOSTNAME,
            paths: [
              { path: 'host.name', enabled: false },
              { path: 'my.host', enabled: true },
              { path: 'my.other.host', enabled: false },
            ],
          },
        ],
      }),
    ]);

    expect(res).toStrictEqual({
      configurationsWithSettings: 1,
      customFieldsAdded: 2,
      disabledDefaultFields: [{ typeKey: HOSTNAME, path: 'host.name', count: 1 }],
    });
  });

  it('counts every path of a custom type and never reports its name', async () => {
    const res = await collect([
      sec({
        observableTypes: [{ key: CUSTOM, label: 'Secret' }],
        observableTypeSettings: [
          {
            key: CUSTOM,
            paths: [
              { path: 'secret.a', enabled: true },
              { path: 'host.name', enabled: false },
            ],
          },
        ],
      }),
    ]);

    expect(res).toStrictEqual({
      configurationsWithSettings: 1,
      customFieldsAdded: 2,
      disabledDefaultFields: [],
    });
    expect(JSON.stringify(res)).not.toMatch(/secret/i);
  });

  it('ignores settings of a deleted custom type', async () => {
    const res = await collect([
      sec({
        observableTypes: [],
        observableTypeSettings: [{ key: CUSTOM, paths: [{ path: 'secret.a', enabled: true }] }],
      }),
    ]);

    expect(res.customFieldsAdded).toBe(0);
  });

  it.each(['constructor', '__proto__', 'toString'])(
    'treats the custom type key %s as a custom key and not as a built-in type',
    async (key) => {
      const res = await collect([
        sec({
          observableTypes: [{ key, label: 'Custom' }],
          observableTypeSettings: [
            {
              key,
              paths: [
                { path: 'a.b', enabled: false },
                { path: 'c.d', enabled: true },
              ],
            },
          ],
        }),
      ]);

      expect(res).toStrictEqual({
        configurationsWithSettings: 1,
        customFieldsAdded: 2,
        disabledDefaultFields: [],
      });
    }
  );

  it('ignores configurations of other owners', async () => {
    const res = await collect([
      {
        owner: 'observability',
        observableTypeSettings: [{ key: HOSTNAME, paths: [{ path: 'host.name', enabled: false }] }],
      },
    ]);

    expect(res).toStrictEqual({
      configurationsWithSettings: 0,
      customFieldsAdded: 0,
      disabledDefaultFields: [],
    });
  });

  it('sorts by count then key and path, and caps the list at 20', async () => {
    const hashPaths = ['md5', 'sha1', 'sha256', 'sha384', 'sha512', 'ssdeep', 'tlsh', 'cdhash'];
    const allHashes = ['dll', 'file', 'process'].flatMap((parent) =>
      hashPaths.map((field) => ({ path: `${parent}.hash.${field}`, enabled: false }))
    );
    const res = await collect([
      sec({
        observableTypeSettings: [
          { key: 'observable-type-file-hash', paths: allHashes },
          { key: IPV4, paths: [{ path: 'source.ip', enabled: false }] },
          { key: HOSTNAME, paths: [{ path: 'host.name', enabled: false }] },
        ],
      }),
      sec({
        observableTypeSettings: [{ key: IPV4, paths: [{ path: 'source.ip', enabled: false }] }],
      }),
    ]);

    expect(res.disabledDefaultFields).toHaveLength(20);
    expect(res.disabledDefaultFields.slice(0, 3)).toStrictEqual([
      { typeKey: IPV4, path: 'source.ip', count: 2 },
      { typeKey: 'observable-type-file-hash', path: 'dll.hash.cdhash', count: 1 },
      { typeKey: 'observable-type-file-hash', path: 'dll.hash.md5', count: 1 },
    ]);
    expect(res.disabledDefaultFields).not.toContainEqual(
      expect.objectContaining({ typeKey: HOSTNAME })
    );
  });

  it('reads every page of one point in time until a page is not full and closes it', async () => {
    const settings = { observableTypeSettings: [{ key: HOSTNAME, paths: [] }] };
    const fullPage = Array.from({ length: 1000 }, () => sec(settings));

    const res = await collect(fullPage, [sec(settings)]);

    expect(repository.openPointInTimeForType).toHaveBeenCalledTimes(1);
    expect(repository.find).toHaveBeenCalledTimes(2);
    expect(repository.find).toHaveBeenLastCalledWith(
      expect.objectContaining({
        perPage: 1000,
        namespaces: ['*'],
        pit: { id: pit.id, keepAlive: expect.any(String) },
        searchAfter: ['999'],
      }),
      undefined
    );
    expect(repository.closePointInTime.mock.calls[0][0]).toBe(pit.id);
    expect(res.configurationsWithSettings).toBe(1001);
  });

  it('stops after 10 pages and closes the point in time', async () => {
    const settings = { observableTypeSettings: [{ key: HOSTNAME, paths: [] }] };
    const fullPage = Array.from({ length: 1000 }, () => sec(settings));

    const res = await collect(...Array.from({ length: 11 }, () => fullPage));

    expect(repository.find).toHaveBeenCalledTimes(10);
    expect(repository.closePointInTime).toHaveBeenCalledTimes(1);
    expect(res.configurationsWithSettings).toBe(10000);
  });
});
