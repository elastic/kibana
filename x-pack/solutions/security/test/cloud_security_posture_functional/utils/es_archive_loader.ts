/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFile } from 'fs/promises';
import { join } from 'path';
import { REPO_ROOT } from '@kbn/repo-info';
import type { IndicesPutIndexTemplateRequest } from '@elastic/elasticsearch/lib/api/types';
import type { SecurityTelemetryFtrProviderContext } from '../config.base';
import type { EsArchiveVariant } from '../constants/es_archive_variants';

interface DataStreamArchiveRecord {
  type: 'data_stream';
  value: { data_stream: string; template: IndicesPutIndexTemplateRequest };
}

const isDataStreamRecord = (record: { type?: string }): record is DataStreamArchiveRecord =>
  record.type === 'data_stream';

/**
 * Loads the graph test archives for one fixture variant, so a variant does not need copies of the
 * archives that only differ in index mode or in how documents are stored.
 */
export const createEsArchiveLoader = (
  { getService }: Pick<SecurityTelemetryFtrProviderContext, 'getService'>,
  { indexMode, alertDocsOverrides = {} }: EsArchiveVariant
) => {
  const es = getService('es');
  const esArchiver = getService('esArchiver');

  /**
   * Loads a log data stream archive created in the variant's index mode. A previous load is
   * deleted first (loading only documents would keep its backing index and index mode), the
   * archive's index template is installed here with `index.mode` replaced, and only its documents
   * are loaded.
   */
  const loadLogs = async (archive: string): Promise<void> => {
    const mappings = await readFile(join(REPO_ROOT, archive, 'mappings.json'), 'utf8');
    const record: { type?: string } = JSON.parse(mappings);
    if (!isDataStreamRecord(record)) {
      throw new Error(`${archive}/mappings.json is not a data stream archive`);
    }

    const { data_stream: dataStream, template } = record.value;
    await es.indices.deleteDataStream({ name: dataStream }, { ignore: [404] });

    const settings = template.template?.settings ?? {};
    await es.indices.putIndexTemplate({
      ...template,
      template: {
        ...template.template,
        settings: { ...settings, index: { ...settings.index, mode: indexMode } },
      },
    });
    await esArchiver.load(archive, { docsOnly: true });
  };

  /**
   * Loads an alerts archive. When the variant overrides its documents, they are indexed over the
   * archive's own, which share their ids and index.
   */
  const loadAlerts = async (archive: string): Promise<void> => {
    await esArchiver.load(archive);
    const docsOverride = alertDocsOverrides[archive];
    if (docsOverride) {
      await esArchiver.load(docsOverride, { docsOnly: true });
    }
  };

  return { loadLogs, loadAlerts };
};
