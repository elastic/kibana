/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import type { EuiSuperSelectOption } from '@elastic/eui';
import { EuiFormRow, EuiSuperSelect, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { ServiceGroupingSource } from '../../../../common/service_map';
import type { ServiceMapGroupBy, ServiceMapGroupByValue } from './use_service_map_groups';

/**
 * Where each strategy is listed, whatever its score, so the list does not shuffle. Every strategy
 * needs a rank, so a new one can't be left out of the list.
 */
const STRATEGY_RANK: Readonly<Record<ServiceGroupingSource, number>> = {
  savedGroups: 0,
  'service.namespace': 1,
  'kubernetes.namespace': 2,
  namePrefix: 3,
  calls: 4,
};

/** The name of a strategy, in the list and in the control. */
export const getStrategyLabel = (source: ServiceGroupingSource): string => {
  switch (source) {
    case 'savedGroups':
      return i18n.translate('xpack.apm.serviceMap.groupBy.strategy.savedGroups', {
        defaultMessage: 'Service groups',
      });
    case 'service.namespace':
      return i18n.translate('xpack.apm.serviceMap.groupBy.strategy.serviceNamespace', {
        defaultMessage: 'service.namespace',
      });
    case 'kubernetes.namespace':
      return i18n.translate('xpack.apm.serviceMap.groupBy.strategy.kubernetesNamespace', {
        defaultMessage: 'kubernetes.namespace',
      });
    case 'namePrefix':
      return i18n.translate('xpack.apm.serviceMap.groupBy.strategy.namePrefix', {
        defaultMessage: 'Name prefix',
      });
    case 'calls':
      return i18n.translate('xpack.apm.serviceMap.groupBy.strategy.calls', {
        defaultMessage: 'Calls between services',
      });
  }
};

const OptionDisplay = ({ title, description }: { title: string; description?: string }) => (
  <>
    <strong>{title}</strong>
    {description && (
      <EuiText size="s" color="subdued" data-test-subj="serviceMapGroupByOptionDescription">
        <p>{description}</p>
      </EuiText>
    )}
  </>
);

/** Group by for the map: automatic, one of the groupings in the response, or none. */
export function ServiceMapGroupBySelect({
  groupBy: { value, automatic, strategies, isLoading, onChange },
}: {
  groupBy: ServiceMapGroupBy;
}) {
  const options = useMemo<Array<EuiSuperSelectOption<ServiceMapGroupByValue>>>(() => {
    const automaticLabel = i18n.translate('xpack.apm.serviceMap.groupBy.automatic', {
      defaultMessage: 'Automatic',
    });
    const automaticStrategyLabel = getStrategyLabel(automatic);
    const noneLabel = i18n.translate('xpack.apm.serviceMap.groupBy.none', {
      defaultMessage: 'None',
    });
    const rankedStrategies = [...strategies].sort(
      (a, b) => STRATEGY_RANK[a.source] - STRATEGY_RANK[b.source]
    );

    return [
      {
        value: 'automatic',
        inputDisplay: i18n.translate('xpack.apm.serviceMap.groupBy.automaticSelected', {
          defaultMessage: 'Automatic ({strategy})',
          values: { strategy: automaticStrategyLabel },
        }),
        dropdownDisplay: (
          <OptionDisplay
            title={automaticLabel}
            description={i18n.translate('xpack.apm.serviceMap.groupBy.automaticDescription', {
              defaultMessage: 'Chosen for this map: {strategy}',
              values: { strategy: automaticStrategyLabel },
            })}
          />
        ),
        'data-test-subj': 'serviceMapGroupByOption-automatic',
      },
      ...rankedStrategies.map(({ source, passes }) => {
        const label = getStrategyLabel(source);
        return {
          value: source,
          inputDisplay: label,
          dropdownDisplay: (
            <OptionDisplay
              title={label}
              description={
                passes
                  ? undefined
                  : i18n.translate('xpack.apm.serviceMap.groupBy.doesNotGroupWell', {
                      defaultMessage: "Doesn't group this map well",
                    })
              }
            />
          ),
          'data-test-subj': `serviceMapGroupByOption-${source}`,
        };
      }),
      {
        value: 'none',
        inputDisplay: noneLabel,
        dropdownDisplay: <OptionDisplay title={noneLabel} />,
        'data-test-subj': 'serviceMapGroupByOption-none',
      },
    ];
  }, [automatic, strategies]);

  return (
    <EuiFormRow
      label={i18n.translate('xpack.apm.serviceMap.groupBy.label', {
        defaultMessage: 'Grouping',
      })}
      fullWidth
      data-test-subj="serviceMapGroupByRow"
    >
      <EuiSuperSelect
        options={options}
        valueOfSelected={value}
        onChange={onChange}
        // The options are the last response's while the map loads again.
        disabled={isLoading}
        isLoading={isLoading}
        fullWidth
        compressed
        data-test-subj="serviceMapGroupBySelect"
      />
    </EuiFormRow>
  );
}
