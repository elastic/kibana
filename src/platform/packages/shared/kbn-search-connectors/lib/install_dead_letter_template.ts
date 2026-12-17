/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IndicesPutIndexTemplateRequest } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';

import type { DeadLetterSettings } from '../utils/dead_letter';
import { getDeadLetterTemplateName } from '../utils/dead_letter';

const TEMPLATE_PRIORITY = 1000;
const TEMPLATE_VERSION = 2;

export const getDeadLetterIndexTemplate = (
  { dataStream, retention }: DeadLetterSettings,
  { includeSettings }: { includeSettings: boolean }
): IndicesPutIndexTemplateRequest => ({
  name: getDeadLetterTemplateName(dataStream),
  index_patterns: [dataStream],
  priority: TEMPLATE_PRIORITY,
  version: TEMPLATE_VERSION,
  data_stream: {},
  allow_auto_create: false,
  _meta: {
    description: 'Documents that Elasticsearch rejected during the syncs of a connector',
    managed_by: 'elastic-connectors',
  },
  template: {
    ...(includeSettings ? { settings: { number_of_shards: 1, auto_expand_replicas: '0-1' } } : {}),
    lifecycle: { data_retention: retention },
    mappings: {
      dynamic: false,
      properties: {
        '@timestamp': { type: 'date' },
        connector_id: { type: 'keyword' },
        sync_job_id: { type: 'keyword' },
        index_name: { type: 'keyword' },
        stream: { type: 'keyword' },
        document_id: { type: 'keyword' },
        operation: { type: 'keyword' },
        status: { type: 'short' },
        reason_type: { type: 'keyword' },
        reason: { type: 'text' },
        write_epoch: { type: 'long' },
        dedupe_key: { type: 'keyword' },
        document_size: { type: 'long' },
        document_truncated: { type: 'boolean' },
        document_withheld: { type: 'keyword' },
        _allow_access_control: { type: 'keyword', fields: { keyword: { type: 'keyword' } } },
        document: { type: 'object', enabled: false },
      },
    },
  },
});

export interface InstallDeadLetterTemplateResult {
  dataStream: string;
  installed: boolean;
  templateName: string;
}

export const installDeadLetterTemplate = async (
  client: ElasticsearchClient,
  settings: DeadLetterSettings,
  options: { includeSettings: boolean }
): Promise<InstallDeadLetterTemplateResult> => {
  const template = getDeadLetterIndexTemplate(settings, options);
  const templateName = getDeadLetterTemplateName(settings.dataStream);
  const result = { dataStream: settings.dataStream, templateName };

  const existing = await client.indices.getIndexTemplate({ name: templateName }, { ignore: [404] });
  const current = existing.index_templates?.[0]?.index_template;
  const currentPatterns = current ? [current.index_patterns].flat() : [];
  if (
    current &&
    currentPatterns.length === 1 &&
    currentPatterns[0] === settings.dataStream &&
    current.priority === TEMPLATE_PRIORITY &&
    current.version === TEMPLATE_VERSION &&
    current.template?.lifecycle?.data_retention === settings.retention
  ) {
    return { ...result, installed: false };
  }

  await client.indices.putIndexTemplate(template);
  return { ...result, installed: true };
};
