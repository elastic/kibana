/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiPanel,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { useIsMobile } from '../../../hooks/use_is_mobile';
import { useKibana } from '../../../hooks/use_kibana';
import { HOME_SECTION_IDS, TurnOnDetectionButton } from './turn_on_detection_button';
import type { EnableDetection } from './use_enable_detection';

const MAX_LISTED = 6;

const labels = {
  title: i18n.translate('xpack.nightshift.homepageV2.detections.title', {
    defaultMessage: 'Detections',
  }),
  offDescription: i18n.translate('xpack.nightshift.homepageV2.detections.offDescription', {
    defaultMessage:
      'Nightshift learns how these sources normally behave and raises the problems worth your time, before an alert fires. One click turns it on for all of them.',
  }),
  onDescription: i18n.translate('xpack.nightshift.homepageV2.detections.onDescription', {
    defaultMessage: 'Nightshift is watching these sources and raises what is worth your time.',
  }),
  turnOn: (count: number) =>
    i18n.translate('xpack.nightshift.homepageV2.detections.turnOn', {
      defaultMessage: 'Turn on detection for {count, plural, one {# source} other {# sources}}',
      values: { count },
    }),
  review: i18n.translate('xpack.nightshift.homepageV2.detections.review', {
    defaultMessage: 'Review sources first',
  }),
  open: i18n.translate('xpack.nightshift.homepageV2.detections.open', {
    defaultMessage: 'Open detections',
  }),
  more: (count: number) =>
    i18n.translate('xpack.nightshift.homepageV2.detections.more', {
      defaultMessage: '+{count} more',
      values: { count },
    }),
  noRecommendations: i18n.translate('xpack.nightshift.homepageV2.detections.noRecommendations', {
    defaultMessage: 'No recommended sources for this data yet. Add one on the Detections page.',
  }),
};

interface ListedSource {
  readonly key: string;
  readonly title: string;
  readonly description?: string;
}

const SourceGrid = ({ items }: { items: readonly ListedSource[] }): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const isMobile = useIsMobile();
  const shown = items.slice(0, MAX_LISTED);

  return (
    <div
      css={css`
        display: grid;
        grid-template-columns: repeat(${isMobile ? 1 : 3}, minmax(0, 1fr));
        gap: ${euiTheme.size.s};
      `}
    >
      {shown.map(({ key, title, description }) => (
        <EuiPanel key={key} hasBorder hasShadow={false} paddingSize="s">
          <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiIcon type="database" aria-hidden={true} />
            </EuiFlexItem>
            <EuiFlexItem css={{ minWidth: 0 }}>
              <EuiText size="s">
                <strong>{title}</strong>
              </EuiText>
              {description && (
                <EuiText size="xs" color="subdued" className="eui-textTruncate" title={description}>
                  {description}
                </EuiText>
              )}
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiPanel>
      ))}
      {items.length > MAX_LISTED && (
        <EuiText size="s" color="subdued">
          {labels.more(items.length - MAX_LISTED)}
        </EuiText>
      )}
    </div>
  );
};

/** Turns detection on from the homepage, or shows what it watches once on. */
export const DetectionsSection = ({
  detection,
}: {
  detection: EnableDetection;
}): React.ReactElement => {
  const { application } = useKibana().services;
  const { isEnabled, isLoading, recommendations, sources } = detection;
  const items: ListedSource[] = isEnabled
    ? sources.map(({ id, title, description }) => ({ key: id, title, description }))
    : recommendations.map(({ id, title, description }) => ({ key: id, title, description }));
  const detectionsHref = application.getUrlForApp(NIGHTSHIFT_APP_ID, {
    path: isEnabled ? '/detections/events' : '/detections',
  });

  return (
    <section id={HOME_SECTION_IDS.detections} data-test-subj="nightshiftHomeDetections">
      <EuiTitle size="s">
        <h2>{labels.title}</h2>
      </EuiTitle>
      <EuiText size="s" color="subdued">
        <p>{isEnabled ? labels.onDescription : labels.offDescription}</p>
      </EuiText>
      <EuiSpacer size="m" />
      {isLoading ? (
        <EuiSkeletonText lines={3} />
      ) : items.length > 0 ? (
        <SourceGrid items={items} />
      ) : (
        <EuiText size="s" color="subdued">
          {labels.noRecommendations}
        </EuiText>
      )}
      <EuiSpacer size="m" />
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        {!isEnabled && (
          <EuiFlexItem grow={false}>
            <TurnOnDetectionButton
              detection={detection}
              label={labels.turnOn(recommendations.length)}
              testSubject="nightshiftHomeDetectionsTurnOn"
            />
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="s"
            href={detectionsHref}
            data-test-subj="nightshiftHomeDetectionsOpen"
            {...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.VIEW_DETECTIONS,
              element: NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2,
            })}
          >
            {isEnabled ? labels.open : labels.review}
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
    </section>
  );
};
