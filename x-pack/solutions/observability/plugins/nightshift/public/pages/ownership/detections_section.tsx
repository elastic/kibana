/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButtonEmpty, EuiIcon, EuiLink, EuiText, useEuiTheme } from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { i18n } from '@kbn/i18n';
import type { SeenInData } from '@kbn/nightshift-investigations-plugin/common';
import { getNightshiftCapabilities, type NightshiftSource } from '@kbn/nightshift-shared';
import React, { useContext } from 'react';
import { useInAppClick } from '../../components/ui/service_link';
import { useFetchSources } from '../../data/sources/use_fetch_sources';
import { useKibana } from '../../hooks/use_kibana';
import {
  detectionCoverage,
  suggestedSource,
  hasAnyCoverage,
  isCovered,
  type SignalCoverage,
} from './detection_coverage';
import { FlyoutSection, ItemRow, oneLine, SectionEmpty } from './flyout_section';
import { ObjectFlyoutContext } from './object_navigation';

const SIGNAL_LABELS: Record<string, string> = {
  traces: 'Traces',
  logs: 'Logs',
  metrics: 'Metrics',
};

const signalLabel = (type: string) => SIGNAL_LABELS[type] ?? type;

export interface DetectionScope {
  name: string;
  seen?: SeenInData;
}

/** What the section shows, from the services' telemetry and the sources that exist. */
export const summariseDetections = (
  services: readonly DetectionScope[],
  sources: readonly NightshiftSource[]
) => {
  const perService = services.map(({ name, seen }) => ({
    name,
    coverage: detectionCoverage(seen, sources),
  }));
  const covered = perService.filter(({ coverage }) => hasAnyCoverage(coverage)).length;
  const withTelemetry = perService.filter(({ coverage }) => coverage.length > 0).length;
  const uncovered = perService.some(({ coverage }) => coverage.length > 0 && !isCovered(coverage));
  const used = new Map<string, string>();
  for (const { coverage } of perService) {
    for (const { sources: reading } of coverage) {
      for (const { id, title } of reading) {
        used.set(id, title);
      }
    }
  }
  return {
    perService,
    covered,
    total: services.length,
    withTelemetry,
    uncovered,
    sources: [...used].map(([id, title]) => ({ id, title })),
  };
};

const CoverageLine = ({ coverage }: { coverage: SignalCoverage }) => {
  const { application } = useKibana().services;
  const inAppClick = useInAppClick();
  const { euiTheme } = useEuiTheme();
  return (
    <ItemRow
      testSubject={`nightshiftDetection-${coverage.type}`}
      icon={
        <EuiIcon
          type={coverage.sources.length > 0 ? 'checkCircleFill' : 'minusCircle'}
          color={
            coverage.sources.length > 0 ? euiTheme.colors.success : euiTheme.colors.mediumShade
          }
          aria-hidden
        />
      }
      name={
        <span css={oneLine}>
          {signalLabel(coverage.type)}
          {coverage.sources.length > 0 ? ': ' : ''}
          {coverage.sources.map(({ id, title }, index) => {
            const href = application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: `/sources/${id}` });
            return (
              <React.Fragment key={id}>
                {index > 0 ? ', ' : null}
                <EuiLink
                  data-test-subj="nightshiftCoverageLineLink"
                  href={href}
                  onClick={inAppClick(href)}
                >
                  {title}
                </EuiLink>
              </React.Fragment>
            );
          })}
        </span>
      }
      trailing={
        coverage.sources.length === 0
          ? [
              <EuiText key="none" size="xs" color="subdued" css={{ whiteSpace: 'nowrap' }}>
                {i18n.translate('xpack.nightshift.detectionsSection.notCovered', {
                  defaultMessage: 'No detection source',
                })}
              </EuiText>,
            ]
          : undefined
      }
    />
  );
};

/**
 * "Detections": which detection sources read the telemetry a service or a team's services send.
 * Coverage is a match of each source's FROM pattern against the data streams the service was seen
 * in. It is a pattern match, not a query run, so it says a source looks there, not what it finds.
 */
export const DetectionsSection = ({
  scope,
  services,
  label,
  teamSource,
}: {
  scope: 'service' | 'team';
  services: readonly DetectionScope[];
  /** What the suggested source is called for: the team or service name. */
  label?: string;
  /** The owner team of a service: its one source covers the service and the team's others. */
  teamSource?: { label: string; services: readonly DetectionScope[] };
}) => {
  const navigation = useContext(ObjectFlyoutContext);
  const { application } = useKibana().services;
  const { canManage } = getNightshiftCapabilities(application.capabilities.nightshift);
  const inAppClick = useInAppClick();
  const { euiTheme } = useEuiTheme();
  const { data: sources = [] } = useFetchSources({ showErrorToast: false });
  const summary = summariseDetections(services, sources);
  const suggestion =
    teamSource && teamSource.services.length > 1
      ? suggestedSource(teamSource.label, teamSource.services, sources)
      : suggestedSource(label ?? services[0]?.name ?? '', services, sources);
  const otherTeamServices =
    teamSource && teamSource.services.length > 1 ? teamSource.services.length - 1 : 0;
  const createHref = application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: '/sources/new' });
  const title = i18n.translate('xpack.nightshift.detectionsSection.title', {
    defaultMessage: 'Detections',
  });

  if (summary.withTelemetry === 0) {
    return (
      <FlyoutSection title={title} testSubject="nightshiftFlyoutDetections">
        <SectionEmpty
          testSubject="nightshiftFlyoutDetectionsEmpty"
          text={
            scope === 'service'
              ? i18n.translate('xpack.nightshift.detectionsSection.noTelemetryService', {
                  defaultMessage: 'No telemetry seen for this service yet',
                })
              : i18n.translate('xpack.nightshift.detectionsSection.noTelemetryTeam', {
                  defaultMessage: 'No telemetry seen for this team’s services yet',
                })
          }
        />
      </FlyoutSection>
    );
  }

  return (
    <FlyoutSection title={title} testSubject="nightshiftFlyoutDetections">
      {scope === 'team' ? (
        <>
          <EuiText size="s" data-test-subj="nightshiftDetectionsCovered">
            {i18n.translate('xpack.nightshift.detectionsSection.covered', {
              defaultMessage: '{covered} of {total} services covered',
              values: { covered: summary.covered, total: summary.total },
            })}
          </EuiText>
          {summary.sources.map(({ id, title: sourceTitle }) => {
            const href = application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: `/sources/${id}` });
            return (
              <ItemRow
                key={id}
                testSubject={`nightshiftDetectionSource-${id}`}
                icon={
                  <EuiIcon type="checkCircleFill" color={euiTheme.colors.success} aria-hidden />
                }
                name={
                  <EuiLink
                    data-test-subj="nightshiftDetectionsSectionLink"
                    href={href}
                    onClick={inAppClick(href)}
                    css={oneLine}
                  >
                    {sourceTitle}
                  </EuiLink>
                }
              />
            );
          })}
        </>
      ) : (
        summary.perService[0]?.coverage.map((coverage) => (
          <CoverageLine key={coverage.type} coverage={coverage} />
        ))
      )}
      {suggestion && canManage ? (
        <div data-test-subj="nightshiftDetectionsSuggested">
          <EuiText size="s">
            {i18n.translate('xpack.nightshift.detectionsSection.suggestedSource', {
              defaultMessage: 'Suggested source: {title}',
              values: { title: suggestion.title },
            })}
          </EuiText>
          {teamSource && otherTeamServices > 0 ? (
            <EuiText size="xs" color="subdued" data-test-subj="nightshiftDetectionsTeamNote">
              {i18n.translate('xpack.nightshift.detectionsSection.teamNote', {
                defaultMessage:
                  'Covers {service} and {count} other {team} {count, plural, one {service} other {services}}',
                values: {
                  service: services[0]?.name ?? '',
                  count: otherTeamServices,
                  team: teamSource.label,
                },
              })}
            </EuiText>
          ) : null}
          <EuiButtonEmpty
            size="xs"
            flush="left"
            iconType="plusCircle"
            // Over this flyout when there is a stack, so nothing navigates away.
            {...(navigation?.openSource
              ? { onClick: () => navigation.openSource?.(suggestion) }
              : { href: createHref, onClick: inAppClick(createHref) })}
            data-test-subj="nightshiftDetectionsReviewSuggested"
          >
            {i18n.translate('xpack.nightshift.detectionsSection.reviewAndCreate', {
              defaultMessage: 'Review and create',
            })}
          </EuiButtonEmpty>
        </div>
      ) : null}
      {summary.uncovered && canManage && !suggestion ? (
        <EuiButtonEmpty
          size="xs"
          flush="left"
          iconType="plusCircle"
          href={createHref}
          onClick={inAppClick(createHref)}
          data-test-subj="nightshiftDetectionsCreate"
        >
          {i18n.translate('xpack.nightshift.detectionsSection.create', {
            defaultMessage: 'Create a detection source',
          })}
        </EuiButtonEmpty>
      ) : null}
    </FlyoutSection>
  );
};
