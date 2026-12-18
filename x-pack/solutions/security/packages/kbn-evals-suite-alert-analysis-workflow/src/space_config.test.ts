/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient } from '@kbn/scout';
import { ALERTS_INDEX, ALERTS_INDEX_TEMPLATE } from './constants';
import { ensureAlertsIndex } from './space_config';

const createEsClient = ({
  aliasExists,
  templateExists,
}: {
  aliasExists: boolean[];
  templateExists: boolean[];
}) => {
  const indices = {
    existsAlias: jest.fn(async () => aliasExists.shift() ?? false),
    existsIndexTemplate: jest.fn(async () => templateExists.shift() ?? false),
    create: jest.fn(async () => ({})),
  };
  return { esClient: { indices } as unknown as EsClient, indices };
};

describe('ensureAlertsIndex', () => {
  it('does nothing when the alias already exists', async () => {
    const { esClient, indices } = createEsClient({ aliasExists: [true], templateExists: [] });

    await ensureAlertsIndex(esClient);

    expect(indices.existsIndexTemplate).not.toHaveBeenCalled();
    expect(indices.create).not.toHaveBeenCalled();
  });

  it('waits for the index template before creating the index', async () => {
    const { esClient, indices } = createEsClient({
      aliasExists: [false, false],
      templateExists: [false, false, true],
    });

    await ensureAlertsIndex(esClient, { pollIntervalMs: 0 });

    expect(indices.existsIndexTemplate).toHaveBeenCalledTimes(3);
    expect(indices.existsIndexTemplate).toHaveBeenCalledWith({ name: ALERTS_INDEX_TEMPLATE });
    expect(indices.create).toHaveBeenCalledWith({
      index: '.internal.alerts-security.alerts-default-000001',
      aliases: { [ALERTS_INDEX]: { is_write_index: true } },
    });
  });

  it('does not create the index when Kibana created it while waiting', async () => {
    const { esClient, indices } = createEsClient({
      aliasExists: [false, true],
      templateExists: [false, true],
    });

    await ensureAlertsIndex(esClient, { pollIntervalMs: 0 });

    expect(indices.create).not.toHaveBeenCalled();
  });

  it('throws instead of creating an unmapped index when the template never appears', async () => {
    const { esClient, indices } = createEsClient({ aliasExists: [false], templateExists: [] });

    await expect(ensureAlertsIndex(esClient, { maxWaitMs: 0, pollIntervalMs: 0 })).rejects.toThrow(
      `Index template ${ALERTS_INDEX_TEMPLATE} was not installed`
    );
    expect(indices.create).not.toHaveBeenCalled();
  });
});
