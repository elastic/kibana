/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import type { ESQLCallbacks } from '@kbn/esql-types';
import { i18n } from '@kbn/i18n';
import type { ESQLSource } from '@elastic/esql/types';
import { ENRICH_MODES, modeDescription } from '../../commands/registry/enrich/utils';
import { fromCache, setToCache } from './hover_cache';
import { getPolicyHelper } from '../shared/resources_helpers';

export async function getPolicyHover(
  source: ESQLSource,
  callbacks?: ESQLCallbacks
): Promise<Array<{ value: string }>> {
  const cacheKey = `policy:${source.name}`;
  const cached = fromCache(cacheKey);
  if (cached) {
    return cached;
  }

  const result: Array<{ value: string }> = [];
  const { getPolicyMetadata } = getPolicyHelper(callbacks);
  // source.name keeps a mode prefix (_any, _coordinator, _remote). Policies are keyed by the bare name.
  const policyName = source.index?.valueUnquoted ?? source.name;
  const policyMetadata = await getPolicyMetadata(policyName);

  if (policyMetadata) {
    result.push(
      ...[
        {
          value: `${i18n.translate('esqlLanguage.esql.hover.policyIndexes', {
            defaultMessage: '**Indexes**',
          })}: ${policyMetadata.sourceIndices.join(', ')}`,
        },
        {
          value: `${i18n.translate('esqlLanguage.esql.hover.policyMatchingField', {
            defaultMessage: '**Matching field**',
          })}: ${policyMetadata.matchField}`,
        },
        {
          value: `${i18n.translate('esqlLanguage.esql.hover.policyEnrichedFields', {
            defaultMessage: '**Fields**',
          })}: ${policyMetadata.enrichFields.join(', ')}`,
        },
      ]
    );
  }

  if (!!source.prefix) {
    const mode = ENRICH_MODES.find(
      ({ name }) => '_' + name === source.prefix!.valueUnquoted.toLowerCase()
    )!;
    if (mode) {
      result.push(
        ...[
          { value: modeDescription },
          {
            value: `**${mode.name}**: ${mode.description}`,
          },
        ]
      );
    }
  }

  // A policy that is not found yet may be created later, so only found policies are cached.
  if (policyMetadata) {
    setToCache(cacheKey, result);
  }
  return result;
}
