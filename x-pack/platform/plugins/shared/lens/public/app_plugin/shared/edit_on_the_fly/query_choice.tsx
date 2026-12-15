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

import { QueryBlock, QueryHeading } from './query_block';
import type { ConvertibleLayer, EsqlQueryChoice } from './esql_conversion_types';

const HEADING_ID = 'lnsEsqlQueryChoiceHeading';

/** The query selected when the modal opens. */
export const DEFAULT_QUERY_CHOICE: EsqlQueryChoice = 'optimized';

/** A layer whose optimized query is set, so the user can choose between it and the exact one. */
export type LayerWithQueryChoice = ConvertibleLayer & { optimizedQuery: string };

export const hasQueryChoice = (layer: ConvertibleLayer): layer is LayerWithQueryChoice =>
  layer.optimizedQuery !== undefined;

interface ChoiceDisplay {
  title: string;
  badge?: { label: string; color: 'success' };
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
        'This query skips the top values calculation, so it can perform better and is easier to read. The visualization changes slightly: it shows every value instead of only the top ones.',
    }),
  },
  exact: {
    title: i18n.translate('xpack.lens.config.exactQueryTitle', {
      defaultMessage: 'Exact query',
    }),
    explanation: i18n.translate('xpack.lens.config.exactQueryExplanation', {
      defaultMessage:
        'Matches the current visualization exactly by calculating the top values, which can make it slower to run.',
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
    <>
      <QueryHeading id={HEADING_ID}>
        {i18n.translate('xpack.lens.config.queryChoiceLabel', {
          defaultMessage: 'Choose the query to use',
        })}
      </QueryHeading>
      <EuiSpacer size="s" />
      <EuiFormFieldset aria-labelledby={HEADING_ID}>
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
                    <EuiFlexItem grow={false}>
                      <strong>{title}</strong>
                    </EuiFlexItem>
                    {badge ? (
                      <EuiFlexItem grow={false}>
                        <EuiBadge color={badge.color}>{badge.label}</EuiBadge>
                      </EuiFlexItem>
                    ) : null}
                  </EuiFlexGroup>
                }
              >
                {id === selectedChoice ? (
                  <>
                    <QueryBlock query={query} />
                    <EuiSpacer size="m" />
                  </>
                ) : null}
                <EuiText size="s" color="subdued">
                  <p>{explanation}</p>
                </EuiText>
              </EuiCheckableCard>
            </React.Fragment>
          );
        })}
      </EuiFormFieldset>
    </>
  );
};
