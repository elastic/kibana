/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPopover,
  EuiPopoverFooter,
  EuiPopoverTitle,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { getSloBreachLink, getSloTemplateLabel } from '../../../common/slo_templates';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, SLOS_EBT_ELEMENTS } from '../../ebt_constants';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { useTimeRange } from '../../hooks/use_time_range';
import { getSloBreachPath, SLO_BREACH_APP_ID } from './slo_breach_href';
import type { DigitalExperienceSlo, SloStatus } from './slo_items';
import { useSlos } from './slo_context';

const STATUS_COLORS: Record<SloStatus, string> = {
  HEALTHY: 'success',
  DEGRADING: 'warning',
  VIOLATED: 'danger',
  NO_DATA: 'hollow',
};

const STATUS_LABELS: Record<SloStatus, string> = {
  HEALTHY: i18n.translate('xpack.digitalExperience.slos.status.healthy', {
    defaultMessage: 'Healthy',
  }),
  DEGRADING: i18n.translate('xpack.digitalExperience.slos.status.degrading', {
    defaultMessage: 'Degrading',
  }),
  VIOLATED: i18n.translate('xpack.digitalExperience.slos.status.violated', {
    defaultMessage: 'Violated',
  }),
  NO_DATA: i18n.translate('xpack.digitalExperience.slos.status.noData', {
    defaultMessage: 'No data',
  }),
};

const formatPercent = (ratio: number): string => `${Math.round(ratio * 1000) / 10}%`;

/**
 * The status of an SLO, as a chip: the share of good events against its target. It opens the SLO's
 * details, and, when the SLO is not healthy, what it counted as bad: the sessions, errors or
 * samples behind the breach.
 */
export function SloStatusChip({
  slo,
  label,
  'data-test-subj': dataTestSubj = 'digitalExperienceSloChip',
}: {
  slo: DigitalExperienceSlo;
  /** What the chip says before the share; the template's label by default. */
  label?: string;
  'data-test-subj'?: string;
}) {
  const { application } = useKibanaServices();
  const { timeRange } = useTimeRange();
  const { openSloDetails } = useSlos();
  const [isOpen, setIsOpen] = useState(false);
  const hasData = slo.status !== 'NO_DATA' && slo.sliValue >= 0;
  const isBreaching = slo.status === 'VIOLATED' || slo.status === 'DEGRADING';
  const title = label ?? getSloTemplateLabel(slo.templateId);
  const { tab: breachTab } = getSloBreachLink({ templateId: slo.templateId });
  // The sessions list is what the session SLOs open; the rest open the list behind a summary.
  const breachAction =
    breachTab === 'sessions'
      ? DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_SESSIONS
      : DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_ALL;
  const breachHref = application.getUrlForApp(SLO_BREACH_APP_ID, {
    path: getSloBreachPath(slo, timeRange),
  });

  return (
    <EuiPopover
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      anchorPosition="downLeft"
      panelPaddingSize="s"
      aria-label={slo.name}
      button={
        <EuiBadge
          color={STATUS_COLORS[slo.status]}
          iconType={isBreaching ? 'warning' : slo.status === 'HEALTHY' ? 'check' : undefined}
          onClick={() => setIsOpen((open) => !open)}
          onClickAriaLabel={i18n.translate('xpack.digitalExperience.slos.chip.openAria', {
            defaultMessage: 'Show the status of the SLO {name}',
            values: { name: slo.name },
          })}
          data-test-subj={dataTestSubj}
          data-slo-status={slo.status}
        >
          {hasData ? `${title} ${formatPercent(slo.sliValue)}` : title}
        </EuiBadge>
      }
    >
      <EuiPopoverTitle>{slo.name}</EuiPopoverTitle>
      <div css={{ minWidth: 240 }}>
        <EuiDescriptionList
          compressed
          type="column"
          listItems={[
            {
              title: i18n.translate('xpack.digitalExperience.slos.chip.status', {
                defaultMessage: 'Status',
              }),
              description: STATUS_LABELS[slo.status],
            },
            {
              title: i18n.translate('xpack.digitalExperience.slos.chip.sli', {
                defaultMessage: 'Good',
              }),
              description: hasData
                ? i18n.translate('xpack.digitalExperience.slos.chip.sliValue', {
                    defaultMessage: '{value} of {target}',
                    values: {
                      value: formatPercent(slo.sliValue),
                      target: formatPercent(slo.target),
                    },
                  })
                : '-',
            },
            {
              title: i18n.translate('xpack.digitalExperience.slos.chip.budget', {
                defaultMessage: 'Error budget left',
              }),
              description: hasData ? formatPercent(slo.errorBudgetRemaining) : '-',
            },
          ]}
        />
      </div>
      <EuiPopoverFooter>
        <EuiFlexGroup gutterSize="s" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              iconType="visGauge"
              onClick={() => {
                setIsOpen(false);
                openSloDetails(slo);
              }}
              data-test-subj="digitalExperienceSloChipDetails"
            >
              {i18n.translate('xpack.digitalExperience.slos.chip.details', {
                defaultMessage: 'SLO details',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
          {isBreaching && (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                iconType="sortRight"
                href={breachHref}
                {...getEbtProps({
                  action: breachAction,
                  element: SLOS_EBT_ELEMENTS.CHIP_BREACH_LINK,
                })}
                data-test-subj="digitalExperienceSloChipBreach"
              >
                {i18n.translate('xpack.digitalExperience.slos.chip.breach', {
                  defaultMessage: 'View what counts against it',
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      </EuiPopoverFooter>
    </EuiPopover>
  );
}
