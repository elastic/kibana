/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiText, EuiTitle } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { namespacePrefixes } from '@kbn/streams-schema';
import { KbnWarningCallout } from '@kbn/ui-callout';
import type { SemanticDefinition } from '@kbn/fields-metadata-plugin/common/semantic_catalog';
import { useKibana } from '../../../../../hooks/use_kibana';

const getEcsRelations = (definition: Record<string, unknown>): string | undefined => {
  const annotations = definition.annotations;
  if (!annotations || typeof annotations !== 'object' || !('elastic' in annotations)) return;
  const elastic = annotations.elastic;
  if (!elastic || typeof elastic !== 'object' || !('ecs' in elastic)) return;
  const ecs = elastic.ecs;
  if (!ecs || typeof ecs !== 'object' || !('otel' in ecs) || !Array.isArray(ecs.otel)) return;
  return JSON.stringify(ecs.otel);
};

export const SemanticCatalogDetails = ({ fieldName }: { fieldName: string }) => {
  const { getClient } = useKibana().dependencies.start.fieldsMetadata;
  const [definitions, setDefinitions] = useState<SemanticDefinition[]>([]);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    setDefinitions([]);
    setError(false);
    const prefix = namespacePrefixes.find((candidate) => fieldName.startsWith(candidate));
    const fieldNames = prefix ? [fieldName, fieldName.slice(prefix.length)] : [fieldName];
    getClient()
      .then((client) => client.findSemanticDefinitions(fieldNames))
      .then((result) => {
        if (active) setDefinitions(result.definitions);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [fieldName, getClient]);

  if (error) {
    return (
      <KbnWarningCallout
        announceOnMount
        title={i18n.translate('xpack.streams.semanticCatalog.loadErrorTitle', {
          defaultMessage: 'Unable to load semantic catalog details',
        })}
      />
    );
  }
  if (!definitions.length) return null;

  return (
    <EuiFlexGroup direction="column" gutterSize="s" data-test-subj="streamsSemanticCatalog">
      <EuiFlexItem>
        <EuiTitle size="xxs">
          <h4>
            {i18n.translate('xpack.streams.semanticCatalog.title', {
              defaultMessage: 'Semantic catalog',
            })}
          </h4>
        </EuiTitle>
      </EuiFlexItem>
      {definitions.map((entry, index) => (
        <EuiFlexItem key={`${entry.registryId}-${entry.kind}-${index}`}>
          <EuiText size="s">
            <strong>
              {entry.registryId}: {entry.name}
            </strong>
            {typeof entry.definition.brief === 'string' && <p>{entry.definition.brief}</p>}
            {getEcsRelations(entry.definition) && (
              <p>
                {i18n.translate('xpack.streams.semanticCatalog.ecsRelationsDescription', {
                  defaultMessage: 'ECS relations to OpenTelemetry: {relations}',
                  values: { relations: getEcsRelations(entry.definition) },
                })}
              </p>
            )}
            {typeof entry.definition.stability === 'string' && (
              <p>
                {i18n.translate('xpack.streams.semanticCatalog.stabilityDescription', {
                  defaultMessage: 'Stability: {stability}',
                  values: { stability: entry.definition.stability },
                })}
              </p>
            )}
            {entry.definition.deprecated != null && (
              <p>
                {i18n.translate('xpack.streams.semanticCatalog.deprecatedDescription', {
                  defaultMessage: 'Deprecated: {details}',
                  values: { details: JSON.stringify(entry.definition.deprecated) },
                })}
              </p>
            )}
            {typeof entry.definition.instrument === 'string' && (
              <p>
                {i18n.translate('xpack.streams.semanticCatalog.metricDescription', {
                  defaultMessage: 'Instrument: {instrument}; unit: {unit}',
                  values: {
                    instrument: entry.definition.instrument,
                    unit: typeof entry.definition.unit === 'string' ? entry.definition.unit : '',
                  },
                })}
              </p>
            )}
            {entry.usages.length > 0 && (
              <p>
                {i18n.translate('xpack.streams.semanticCatalog.usagesDescription', {
                  defaultMessage: 'Used by: {usages}',
                  values: {
                    usages: entry.usages
                      .map(({ kind, name, role }) => `${kind}: ${name} (${role})`)
                      .join(', '),
                  },
                })}
              </p>
            )}
          </EuiText>
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  );
};
