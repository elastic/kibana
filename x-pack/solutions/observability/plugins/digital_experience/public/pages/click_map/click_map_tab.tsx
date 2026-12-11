/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSelect,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import {
  CLICK_TYPES,
  DEFAULT_CLICK_TYPE,
  DEFAULT_GROUP_BY,
  GROUP_BY_ATTRIBUTE_PREFIX,
  GROUP_BY_CSS_SELECTOR,
  GROUP_BY_TAG_NAME,
  groupByAttribute,
  type ClickType,
} from '../../../common/click_map';
import { ApplicationTabToolbar } from '../../components/application_tab_toolbar';
import { LoadErrorPrompt } from '../../components/load_error_prompt';
import { CLICK_MAP_EBT_ELEMENTS, DIGITAL_EXPERIENCE_EBT_ACTIONS } from '../../ebt_constants';
import { useLastEnvironments } from '../../hooks/use_last_environments';
import { ClickMapElementsTable } from './click_map_elements_table';
import { ClickMapStage } from './click_map_stage';
import { useClickMap } from './use_click_map';

const FETCH_ERROR_TITLE = i18n.translate('xpack.digitalExperience.clickMap.fetchErrorTitle', {
  defaultMessage: 'Could not load the click map',
});

const CLICK_TYPE_LABELS: Record<ClickType, string> = {
  all: i18n.translate('xpack.digitalExperience.clickMap.clickType.all', {
    defaultMessage: 'All clicks',
  }),
  dead: i18n.translate('xpack.digitalExperience.clickMap.clickType.dead', {
    defaultMessage: 'Dead clicks',
  }),
  error: i18n.translate('xpack.digitalExperience.clickMap.clickType.error', {
    defaultMessage: 'Error clicks',
  }),
  rage: i18n.translate('xpack.digitalExperience.clickMap.clickType.rage', {
    defaultMessage: 'Rage clicks',
  }),
};

const groupByLabel = (groupBy: string): string => {
  if (groupBy === GROUP_BY_TAG_NAME) {
    return i18n.translate('xpack.digitalExperience.clickMap.groupBy.tagName', {
      defaultMessage: 'Tag name',
    });
  }
  if (groupBy.startsWith(GROUP_BY_ATTRIBUTE_PREFIX)) {
    return groupBy.slice(GROUP_BY_ATTRIBUTE_PREFIX.length);
  }
  return i18n.translate('xpack.digitalExperience.clickMap.groupBy.cssSelector', {
    defaultMessage: 'CSS selector',
  });
};

/** Where the users of one EDOT Browser application click on a page, and on which elements. */
export function ClickMapTab({ serviceName }: { serviceName: string }) {
  const [pagePath, setPagePath] = useState<string>();
  const [clickType, setClickType] = useState<ClickType>(DEFAULT_CLICK_TYPE);
  const [groupBy, setGroupBy] = useState<string>(DEFAULT_GROUP_BY);
  const { response, isLoading, error, refresh } = useClickMap(serviceName, {
    pagePath,
    clickType,
    groupBy,
  });
  const environments = useLastEnvironments(serviceName, response);
  const pages = response?.pages ?? [];
  const groupByOptions = [
    GROUP_BY_CSS_SELECTOR,
    GROUP_BY_TAG_NAME,
    ...(response?.groupByAttributes ?? []).map(groupByAttribute),
    ...(groupBy.startsWith(GROUP_BY_ATTRIBUTE_PREFIX) &&
    !response?.groupByAttributes.includes(groupBy.slice(GROUP_BY_ATTRIBUTE_PREFIX.length))
      ? [groupBy]
      : []),
  ];

  return (
    <>
      <EuiSpacer size="m" />
      <ApplicationTabToolbar
        environments={environments}
        isLoading={isLoading}
        onRefresh={refresh}
        filters={
          <>
          <EuiSelect
            compressed
            aria-label={i18n.translate('xpack.digitalExperience.clickMap.pagePickerLabel', {
              defaultMessage: 'Page',
            })}
            data-test-subj="digitalExperienceClickMapPagePicker"
            value={response?.pagePath ?? ''}
            options={pages.map(({ path, clicks }) => ({
              value: path,
              text: `${path} (${clicks})`,
            }))}
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
              element: CLICK_MAP_EBT_ELEMENTS.PAGE_PICKER,
            })}
            onChange={(event) => setPagePath(event.target.value)}
          />
          <EuiSelect
            compressed
            prepend={i18n.translate('xpack.digitalExperience.clickMap.clickTypePrepend', {
              defaultMessage: 'Click type',
            })}
            aria-label={i18n.translate('xpack.digitalExperience.clickMap.clickTypeLabel', {
              defaultMessage: 'Click type',
            })}
            data-test-subj="digitalExperienceClickMapClickTypePicker"
            value={clickType}
            options={CLICK_TYPES.map((type) => ({ value: type, text: CLICK_TYPE_LABELS[type] }))}
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
              element: CLICK_MAP_EBT_ELEMENTS.CLICK_TYPE_PICKER,
            })}
            onChange={(event) =>
              setClickType(
                CLICK_TYPES.find((type) => type === event.target.value) ?? DEFAULT_CLICK_TYPE
              )
            }
          />
          <EuiSelect
            compressed
            prepend={i18n.translate('xpack.digitalExperience.clickMap.groupByPrepend', {
              defaultMessage: 'Group by element property',
            })}
            aria-label={i18n.translate('xpack.digitalExperience.clickMap.groupByLabel', {
              defaultMessage: 'Group by element property',
            })}
            data-test-subj="digitalExperienceClickMapGroupByPicker"
            value={groupBy}
            options={groupByOptions.map((option) => ({
              value: option,
              text: groupByLabel(option),
            }))}
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
              element: CLICK_MAP_EBT_ELEMENTS.GROUP_BY_PICKER,
            })}
            onChange={(event) => setGroupBy(event.target.value)}
          />
          </>
        }
      />
      <EuiSpacer size="m" />
      {error ? (
        <LoadErrorPrompt
          data-test-subj="digitalExperienceClickMapError"
          retryDataTestSubj="digitalExperienceClickMapRetry"
          retryEbtElement={CLICK_MAP_EBT_ELEMENTS.RETRY}
          title={FETCH_ERROR_TITLE}
          error={error}
          onRetry={refresh}
        />
      ) : response && response.pagePath === null ? (
        <EuiEmptyPrompt
          iconType="waypoint"
          data-test-subj="digitalExperienceClickMapEmpty"
          title={
            <h2>
              {i18n.translate('xpack.digitalExperience.clickMap.emptyTitle', {
                defaultMessage: 'No clicks in this time range',
              })}
            </h2>
          }
          body={
            <p>
              {i18n.translate('xpack.digitalExperience.clickMap.emptyBody', {
                defaultMessage:
                  'Clicks are collected by EDOT Browser. Widen the time range or pick another environment.',
              })}
            </p>
          }
        />
      ) : (
        <EuiFlexGroup gutterSize="m" alignItems="flexStart" wrap>
          <EuiFlexItem grow={3} css={{ minWidth: 480 }}>
            <EuiPanel hasBorder paddingSize="m">
              <EuiTitle size="xs">
                <h3>
                  {i18n.translate('xpack.digitalExperience.clickMap.heading', {
                    defaultMessage: 'Click map of {page}',
                    values: { page: response?.pagePath ?? '…' },
                  })}
                </h3>
              </EuiTitle>
              <EuiText size="xs" color="subdued">
                {i18n.translate('xpack.digitalExperience.clickMap.totalClicks', {
                  defaultMessage:
                    '{clicks, plural, one {# click} other {# clicks}} • {type} • {users, plural, one {# user} other {# users}}',
                  values: {
                    clicks: response?.totalClicks ?? 0,
                    type: CLICK_TYPE_LABELS[clickType],
                    users: response?.totalUsers ?? 0,
                  },
                })}
              </EuiText>
              <EuiSpacer size="s" />
              {response && (
                <ClickMapStage
                  key={response.pagePath ?? ''}
                  bins={response.bins}
                  snapshot={response.snapshot}
                  clickType={clickType}
                />
              )}
            </EuiPanel>
          </EuiFlexItem>
          <EuiFlexItem grow={2} css={{ minWidth: 440 }}>
            <EuiPanel hasBorder paddingSize="m">
              <ClickMapElementsTable
                elements={response?.elements ?? []}
                totalClicks={response?.totalClicks ?? 0}
                totalUsers={response?.totalUsers ?? 0}
                totalSessions={response?.totalSessions ?? 0}
                groupByLabel={groupByLabel(groupBy)}
                isLoading={isLoading}
              />
            </EuiPanel>
          </EuiFlexItem>
        </EuiFlexGroup>
      )}
    </>
  );
}
