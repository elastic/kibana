/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBasicTable,
  type EuiBasicTableColumn,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import { KbnInfoCallout } from '@kbn/ui-callout';
import type { JsErrorDetails } from '../../../../common/types/errors';
import { useFormatters } from '../../../hooks/use_formatters';
import { BROWSER_LABEL } from '../../../labels';

const BROWSERS_TITLE = i18n.translate('xpack.digitalExperience.errors.flyout.browsers', {
  defaultMessage: 'Top browsers',
});
const VERSIONS_TITLE = i18n.translate('xpack.digitalExperience.errors.flyout.versions', {
  defaultMessage: 'Top app versions',
});

interface BreakdownRow {
  name: string;
  count: number;
  pageViews: number;
  firstSeen?: string;
}

const MIN_GROUP_ERRORS = 20;
const MIN_PAGE_VIEWS = 100;

export function ErrorBreakdowns({
  details: { browsers, traffic },
  count,
}: {
  details: JsErrorDetails;
  count: number;
}) {
  const { formatNumber, formatKpiPercent, formatDecimal, formatDate } = useFormatters();
  if (count <= 0) {
    return null;
  }
  const pageViews = traffic?.pageViews ?? 0;
  const compare = count >= MIN_GROUP_ERRORS && pageViews >= MIN_PAGE_VIEWS;
  const hasSample = (row: BreakdownRow) =>
    compare && row.pageViews >= MIN_PAGE_VIEWS && row.count >= 5;
  const rate = (errors: number, views: number) => {
    const perHundred = (100 * errors) / views;
    return perHundred < 0.01
      ? `<${formatDecimal(0.01, 2)}`
      : formatDecimal(perHundred, perHundred < 1 ? 2 : 1);
  };
  const share = (value: number) =>
    value > 0 && value < 0.001 ? `<${formatKpiPercent(0.001)}` : formatKpiPercent(value);

  const breakdown = (dimension: 'browser' | 'version', rows: BreakdownRow[]) => {
    if (rows.length === 0) {
      return null;
    }
    const isVersion = dimension === 'version';
    const title = isVersion ? VERSIONS_TITLE : BROWSERS_TITLE;
    const columns: Array<EuiBasicTableColumn<BreakdownRow>> = [
      {
        field: 'name',
        name: isVersion
          ? i18n.translate('xpack.digitalExperience.errors.flyout.appVersion', {
              defaultMessage: 'App version',
            })
          : BROWSER_LABEL,
        truncateText: true,
      },
      {
        field: 'count',
        name: i18n.translate('xpack.digitalExperience.errors.flyout.errors', {
          defaultMessage: 'Errors',
        }),
        align: 'right',
        render: (value: number) => `${formatNumber(value)} (${share(value / count)})`,
      },
    ];
    if (rows.some(hasSample)) {
      columns.push(
        {
          field: 'pageViews',
          name: i18n.translate('xpack.digitalExperience.errors.flyout.pageViews', {
            defaultMessage: 'Page views',
          }),
          align: 'right',
          render: (views: number, row: BreakdownRow) =>
            hasSample(row) ? (
              `${formatNumber(views)} (${share(views / pageViews)})`
            ) : (
              <EmptyCellValue />
            ),
        },
        {
          name: i18n.translate('xpack.digitalExperience.errors.flyout.rate', {
            defaultMessage: 'Errors / 100 views',
          }),
          align: 'right',
          render: (row: BreakdownRow) =>
            hasSample(row) ? rate(row.count, row.pageViews) : <EmptyCellValue />,
        }
      );
    }
    if (isVersion) {
      columns.push({
        field: 'firstSeen',
        name: i18n.translate('xpack.digitalExperience.errors.flyout.firstInRange', {
          defaultMessage: 'First error in range',
        }),
        render: formatDate,
      });
    }
    // Require both a substantial absolute gap and a large relative difference.
    const standout = rows.find((row) => {
      if (!hasSample(row) || row.count < 10) {
        return false;
      }
      const errorShare = row.count / count;
      const viewShare = row.pageViews / pageViews;
      return errorShare >= 2 * viewShare && errorShare >= viewShare + 0.1;
    });
    return (
      <div
        data-test-subj={
          isVersion ? 'digitalExperienceErrorVersions' : 'digitalExperienceErrorBrowsers'
        }
      >
        <EuiTitle size="xs">
          <h3>{title}</h3>
        </EuiTitle>
        <EuiSpacer size="s" />
        {standout && (
          <>
            <KbnInfoCallout
              size="s"
              title={i18n.translate('xpack.digitalExperience.errors.flyout.concentration', {
                defaultMessage:
                  "{name} accounted for {errors} of this group's errors and {views} of page views.",
                values: {
                  name: standout.name,
                  errors: share(standout.count / count),
                  views: share(standout.pageViews / pageViews),
                },
              })}
            />
            <EuiSpacer size="s" />
          </>
        )}
        <EuiBasicTable compressed tableCaption={title} items={rows} columns={columns} />
        <EuiSpacer size="m" />
      </div>
    );
  };

  const browserViews = new Map(
    traffic?.browsers.map(({ name, pageViews: views }) => [name, views])
  );
  return (
    <>
      {compare && (
        <>
          <EuiText size="s" data-test-subj="digitalExperienceErrorGroupRate">
            {i18n.translate('xpack.digitalExperience.errors.flyout.groupRate', {
              defaultMessage: 'Errors per 100 page views: {rate}',
              values: { rate: rate(count, pageViews) },
            })}
          </EuiText>
          <EuiSpacer size="m" />
        </>
      )}
      {breakdown('version', traffic?.versions ?? [])}
      {breakdown(
        'browser',
        browsers.map((row) => ({ ...row, pageViews: browserViews.get(row.name) ?? 0 }))
      )}
    </>
  );
}
