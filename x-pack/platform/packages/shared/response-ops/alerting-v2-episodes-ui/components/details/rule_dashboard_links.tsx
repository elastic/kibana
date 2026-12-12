/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { DASHBOARD_ARTIFACT_TYPE } from '@kbn/alerting-v2-constants';
import { getDashboardId } from '@kbn/alerting-v2-rule-form';
import type { HttpStart } from '@kbn/core-http-browser';
import { useQuery } from '@kbn/react-query';
import { QUERY_STALE_TIME } from '../../constants';
import { queryKeys } from '../../query_keys';
import { getPanelTextSize } from './panel_title_sizes';
import * as i18n from './translations';

// The dashboard plugin's public read API (`DASHBOARD_API_PATH` and `DASHBOARD_API_VERSION`).
const DASHBOARD_API_PATH = '/api/dashboards';
const DASHBOARD_API_VERSION = '2023-10-31';

/** Looks up each dashboard's title. A dashboard that cannot be read is left out, so its link shows the id. */
const fetchDashboardTitles = async (
  http: Pick<HttpStart, 'get'>,
  dashboardIds: string[]
): Promise<Map<string, string>> => {
  const entries = await Promise.all(
    dashboardIds.map(async (dashboardId) => {
      try {
        const { data } = await http.get<{ data: { title?: string } }>(
          `${DASHBOARD_API_PATH}/${encodeURIComponent(dashboardId)}`,
          { version: DASHBOARD_API_VERSION }
        );
        return data.title ? ([[dashboardId, data.title]] as const) : [];
      } catch {
        return [];
      }
    })
  );
  return new Map(entries.flat());
};

export interface RuleDashboardLinksProps {
  artifacts: ReadonlyArray<{ type: string; data: Record<string, unknown> }> | undefined;
  http: Pick<HttpStart, 'basePath' | 'get'>;
  compressed?: boolean;
}

/** Links to the dashboards attached to the rule, listed under its runbook. */
export const RuleDashboardLinks = ({ artifacts, http, compressed }: RuleDashboardLinksProps) => {
  const dashboardIds = useMemo(
    () =>
      Array.from(
        new Set(
          (artifacts ?? [])
            .filter(({ type }) => type === DASHBOARD_ARTIFACT_TYPE)
            .flatMap((artifact) => getDashboardId(artifact) ?? [])
        )
      ),
    [artifacts]
  );

  const { data: titles } = useQuery({
    queryKey: queryKeys.ruleDashboards(dashboardIds),
    queryFn: () => fetchDashboardTitles(http, dashboardIds),
    enabled: dashboardIds.length > 0,
    staleTime: QUERY_STALE_TIME,
  });

  if (!dashboardIds.length) {
    return null;
  }

  const textSize = getPanelTextSize(compressed);

  return (
    <div data-test-subj="alertingV2EpisodeRunbookDashboards">
      <EuiSpacer size="m" />
      <EuiTitle size="xxs">
        <h5>{i18n.RUNBOOK_DASHBOARDS_TITLE}</h5>
      </EuiTitle>
      <EuiSpacer size="xs" />
      <EuiFlexGroup direction="column" gutterSize="xs" responsive={false}>
        {dashboardIds.map((dashboardId) => (
          <EuiFlexItem grow={false} key={dashboardId}>
            <EuiText size={textSize}>
              <EuiLink
                href={http.basePath.prepend(
                  `/app/dashboards#/view/${encodeURIComponent(dashboardId)}`
                )}
                target="_blank"
                data-test-subj={`alertingV2EpisodeRunbookDashboardLink-${dashboardId}`}
              >
                <EuiIcon type="dashboardApp" size="s" aria-hidden={true} />{' '}
                {titles?.get(dashboardId) ?? dashboardId}
              </EuiLink>
            </EuiText>
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
    </div>
  );
};
