/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React from 'react';

import {
  EuiBadge,
  EuiCheckableCard,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormFieldset,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';

import { QueryBlock } from './query_block';
import type { ConvertibleLayer, EsqlQueryChoice } from './esql_conversion_types';

/** The query selected when the modal opens. */
export const DEFAULT_QUERY_CHOICE: EsqlQueryChoice = 'optimized';

/** A layer whose optimized query is set, so the user can choose between it and the exact one. */
export type LayerWithQueryChoice = ConvertibleLayer & { optimizedQuery: string };

export const hasQueryChoice = (layer: ConvertibleLayer): layer is LayerWithQueryChoice =>
  layer.optimizedQuery !== undefined;

interface ChoiceDisplay {
  title: string;
  badge: { label: string; color: 'success' | 'hollow' };
  explanation: string;
}

const choiceDisplay: Record<EsqlQueryChoice, ChoiceDisplay> = {
  optimized: {
    title: i18n.translate('xpack.lens.config.optimizedQueryTitle', {
      defaultMessage: 'Optimized query',
    }),
    badge: {
      label: i18n.translate('xpack.lens.config.optimizedQueryBadge', {
        defaultMessage: 'Recommended',
      }),
      color: 'success',
    },
    explanation: i18n.translate('xpack.lens.config.optimizedQueryExplanation', {
      defaultMessage:
        'Faster and easier to read, but shows all values instead of the top N, so the chart changes slightly.',
    }),
  },
  exact: {
    title: i18n.translate('xpack.lens.config.exactQueryTitle', {
      defaultMessage: 'Exact match',
    }),
    badge: {
      label: i18n.translate('xpack.lens.config.exactQueryBadge', {
        defaultMessage: 'Slower',
      }),
      color: 'hollow',
    },
    explanation: i18n.translate('xpack.lens.config.exactQueryExplanation', {
      defaultMessage: 'Matches the current chart exactly, but is much slower than the original.',
    }),
  },
};

/** Lets the user pick which of the available queries a layer is converted to. */
export const QueryChoice: React.FunctionComponent<{
  layer: LayerWithQueryChoice;
  selectedChoice: EsqlQueryChoice;
  onChange: (choice: EsqlQueryChoice) => void;
}> = ({ layer, selectedChoice, onChange }) => {
  const options: Array<{ id: EsqlQueryChoice; query: string }> = [
    { id: 'optimized', query: layer.optimizedQuery },
    { id: 'exact', query: layer.query },
  ];

  return (
    <EuiFormFieldset
      legend={{
        children: i18n.translate('xpack.lens.config.queryChoiceLegend', {
          defaultMessage: 'ES|QL query options',
        }),
        display: 'hidden',
      }}
    >
      {options.map(({ id, query }, index) => {
        const { title, badge, explanation } = choiceDisplay[id];
        return (
          <React.Fragment key={id}>
            {index > 0 ? <EuiSpacer size="s" /> : null}
            <EuiCheckableCard
              id={`lnsEsqlQueryChoice-${layer.id}-${id}`}
              data-test-subj={`lnsEsqlQueryChoice-${id}`}
              checkableType="radio"
              name={`lnsEsqlQueryChoice-${layer.id}`}
              value={id}
              checked={id === selectedChoice}
              onChange={() => onChange(id)}
              label={
                <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                  <EuiFlexItem grow={false}>{title}</EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiBadge color={badge.color}>{badge.label}</EuiBadge>
                  </EuiFlexItem>
                </EuiFlexGroup>
              }
            >
              <EuiText size="s" color="subdued">
                <p>{explanation}</p>
              </EuiText>
              {id === selectedChoice ? (
                <>
                  <EuiSpacer size="s" />
                  <QueryBlock query={query} />
                </>
              ) : null}
            </EuiCheckableCard>
          </React.Fragment>
        );
      })}
    </EuiFormFieldset>
  );
};
