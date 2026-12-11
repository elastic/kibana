/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { isSloVitalTemplate } from '../../../common/slo_templates';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, SLOS_EBT_ELEMENTS } from '../../ebt_constants';
import { SloStatusChip } from './slo_status_chip';
import { applicationSlos, pageSlos, type DigitalExperienceSlo } from './slo_items';
import { useSlos, type CreateSloPrefill } from './slo_context';
import { CREATE_SLO_LABEL } from '../../labels';

/** A vital's chip is named by the vital: "LCP 98.2%"; the others by their objective. */
const shortLabel = (slo: DigitalExperienceSlo): string | undefined =>
  isSloVitalTemplate(slo.templateId) ? slo.templateId.toUpperCase() : undefined;

/**
 * The status of the SLOs of the application as a whole, worst first, under the KPIs, and a badge
 * to create another for a user who can; nothing without any SLO, or for a user who can't read them.
 */
export function ApplicationSloChips({
  slos,
  serviceName,
  isMobile,
}: {
  slos: readonly DigitalExperienceSlo[];
  serviceName: string;
  isMobile?: boolean;
}) {
  const { canWriteSlos, openCreateSlo } = useSlos();
  const wide = applicationSlos(slos);
  if (wide.length === 0) {
    return null;
  }
  return (
    <EuiFlexGroup
      gutterSize="s"
      alignItems="center"
      wrap
      responsive={false}
      data-test-subj="digitalExperienceOverviewSlos"
    >
      <EuiFlexItem grow={false}>
        <EuiText size="xs" color="subdued">
          <strong>
            {i18n.translate('xpack.digitalExperience.slos.overview.title', {
              defaultMessage: 'SLOs',
            })}
          </strong>
        </EuiText>
      </EuiFlexItem>
      {wide.map((slo) => (
        <EuiFlexItem key={`${slo.id}-${slo.instanceId}`} grow={false}>
          <SloStatusChip slo={slo} label={shortLabel(slo)} />
        </EuiFlexItem>
      ))}
      {canWriteSlos && (
        <EuiFlexItem grow={false}>
          <EuiBadge
            color="hollow"
            iconType="plusCircle"
            onClick={() =>
              openCreateSlo({
                serviceName,
                ...(isMobile ? { isMobile, templateId: 'crash_free_sessions' as const } : {}),
              })
            }
            onClickAriaLabel={CREATE_SLO_LABEL}
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CREATE_SLO,
              element: SLOS_EBT_ELEMENTS.CHIP_CREATE,
            })}
            data-test-subj="digitalExperienceOverviewCreateSlo"
          >
            {CREATE_SLO_LABEL}
          </EuiBadge>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
}

const MAX_CHIPS_PER_PAGE = 2;

/**
 * The SLOs of one page, worst first: the SLOs scoped to it, and its instance of those grouped by
 * page; and a button to create one for it. The rest of them are counted, not drawn.
 */
export function PageSloCell({
  slos,
  pageUrl,
  prefill,
}: {
  slos: readonly DigitalExperienceSlo[];
  pageUrl: string;
  prefill: CreateSloPrefill;
}) {
  const { canWriteSlos, openCreateSlo } = useSlos();
  const forPage = pageSlos(slos, pageUrl);
  const shown = forPage.slice(0, MAX_CHIPS_PER_PAGE);
  const hidden = forPage.length - shown.length;
  const createForPageLabel = i18n.translate('xpack.digitalExperience.slos.topPages.createForPage', {
    defaultMessage: 'Create SLO for {page}',
    values: { page: pageUrl },
  });

  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
      {shown.map((slo) => (
        <EuiFlexItem key={`${slo.id}-${slo.instanceId}`} grow={false}>
          <SloStatusChip
            slo={slo}
            label={shortLabel(slo)}
            data-test-subj="digitalExperienceTopPageSloChip"
          />
        </EuiFlexItem>
      ))}
      {hidden > 0 && (
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">{`+${hidden}`}</EuiText>
        </EuiFlexItem>
      )}
      {canWriteSlos && (
        <EuiFlexItem grow={false}>
          <EuiToolTip content={createForPageLabel} disableScreenReaderOutput>
            <EuiButtonIcon
              iconType="visGauge"
              size="xs"
              color="text"
              aria-label={createForPageLabel}
              onClick={() => openCreateSlo({ ...prefill, scope: 'page', pageUrl })}
              data-test-subj="digitalExperienceTopPageCreateSlo"
            />
          </EuiToolTip>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
}
