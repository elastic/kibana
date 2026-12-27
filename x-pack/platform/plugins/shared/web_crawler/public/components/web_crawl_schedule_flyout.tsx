/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { FormEvent } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiDescriptionList,
  EuiFieldNumber,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiForm,
  EuiFormRow,
  EuiSelect,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { WEB_CRAWL_SCHEDULE_MAX_INTERVAL } from '../../common/constants';
import type {
  WebCrawl,
  WebCrawlSchedule,
  WebCrawlScheduleRequest,
  WebCrawlScheduleUnit,
  WebCrawlScheduleUpdateRequest,
} from '../../common/types';
import { toStartRequest } from '../hooks/use_web_crawls';
import { isIntegerInRange } from '../validation';

const UNIT_OPTIONS: Array<{ value: WebCrawlScheduleUnit; text: string }> = [
  {
    value: 'h',
    text: i18n.translate('xpack.webCrawler.schedules.flyout.hoursDropDownOptionLabel', {
      defaultMessage: 'hours',
    }),
  },
  {
    value: 'd',
    text: i18n.translate('xpack.webCrawler.schedules.flyout.daysDropDownOptionLabel', {
      defaultMessage: 'days',
    }),
  },
];

const EVERY_LABEL = i18n.translate('xpack.webCrawler.schedules.flyout.everyLabel', {
  defaultMessage: 'Crawl every',
});

export type WebCrawlScheduleFlyoutTarget =
  | { mode: 'create'; crawl: WebCrawl }
  | { mode: 'edit'; schedule: WebCrawlSchedule };

interface WebCrawlScheduleFlyoutProps {
  target: WebCrawlScheduleFlyoutTarget;
  isSaving: boolean;
  errorMessage?: string;
  onCreate: (request: WebCrawlScheduleRequest) => void;
  onUpdate: (id: string, request: WebCrawlScheduleUpdateRequest) => void;
  onClose: () => void;
}

const toScheduleStartRequest = (schedule: WebCrawlSchedule): WebCrawlScheduleRequest => ({
  url: schedule.url,
  indexName: schedule.indexName,
  inferenceId: schedule.inferenceId,
  maxDepth: schedule.maxDepth,
  maxDocuments: schedule.maxDocuments,
  includePaths: schedule.includePaths,
  excludePaths: schedule.excludePaths,
  seedUrls: schedule.seedUrls,
  sitemapUrls: schedule.sitemapUrls,
  fileExtensions: schedule.fileExtensions,
  every: schedule.every,
  unit: schedule.unit,
  enabled: schedule.enabled,
});

export const WebCrawlScheduleFlyout = ({
  target,
  isSaving,
  errorMessage,
  onCreate,
  onUpdate,
  onClose,
}: WebCrawlScheduleFlyoutProps) => {
  const titleId = useGeneratedHtmlId({ prefix: 'webCrawlScheduleFlyoutTitle' });
  const formId = useGeneratedHtmlId({ prefix: 'webCrawlScheduleFlyoutForm' });
  const isEdit = target.mode === 'edit';
  const [every, setEvery] = useState(isEdit ? target.schedule.every : 1);
  const [unit, setUnit] = useState<WebCrawlScheduleUnit>(isEdit ? target.schedule.unit : 'd');
  const [enabled, setEnabled] = useState(isEdit ? target.schedule.enabled : true);
  const isEveryInvalid = !isIntegerInRange(every, 1, WEB_CRAWL_SCHEDULE_MAX_INTERVAL);

  const siteUrl = isEdit ? target.schedule.url : target.crawl.url;
  const indexName = isEdit ? target.schedule.indexName : target.crawl.indexName;

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (isEveryInvalid) {
      return;
    }
    if (target.mode === 'create') {
      onCreate({ ...toStartRequest(target.crawl), every, unit, enabled });
    } else {
      onUpdate(target.schedule.id, {
        ...toScheduleStartRequest(target.schedule),
        every,
        unit,
        enabled,
        ...(target.schedule.version !== undefined
          ? { expectedVersion: target.schedule.version }
          : {}),
      });
    }
  };

  return (
    <EuiFlyout
      ownFocus
      size="s"
      onClose={onClose}
      aria-labelledby={titleId}
      data-test-subj="webCrawlScheduleFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id={titleId}>
            {isEdit
              ? i18n.translate('xpack.webCrawler.schedules.flyout.editTitle', {
                  defaultMessage: 'Edit scheduled crawl',
                })
              : i18n.translate('xpack.webCrawler.schedules.flyout.createTitle', {
                  defaultMessage: 'Schedule a recurring crawl',
                })}
          </h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <EuiForm id={formId} component="form" onSubmit={handleSubmit}>
          <EuiText size="s" color="subdued">
            <p>
              {isEdit
                ? i18n.translate('xpack.webCrawler.schedules.flyout.editDescription', {
                    defaultMessage: 'Change how often this site is crawled or pause the schedule.',
                  })
                : i18n.translate('xpack.webCrawler.schedules.flyout.createDescription', {
                    defaultMessage:
                      'Crawls this site again on the chosen interval, into the same index and with the same crawl options.',
                  })}
            </p>
          </EuiText>
          <EuiSpacer size="m" />
          <EuiDescriptionList
            compressed
            listItems={[
              {
                title: i18n.translate('xpack.webCrawler.schedules.flyout.siteLabel', {
                  defaultMessage: 'Site',
                }),
                description: siteUrl,
              },
              {
                title: i18n.translate('xpack.webCrawler.schedules.flyout.indexLabel', {
                  defaultMessage: 'Index',
                }),
                description: indexName,
              },
            ]}
          />
          <EuiSpacer size="m" />
          <EuiFormRow
            label={EVERY_LABEL}
            isInvalid={isEveryInvalid}
            error={
              isEveryInvalid
                ? i18n.translate('xpack.webCrawler.schedules.flyout.invalidEveryErrorMessage', {
                    defaultMessage: 'Enter a whole number from 1 to {max}.',
                    values: { max: WEB_CRAWL_SCHEDULE_MAX_INTERVAL },
                  })
                : undefined
            }
          >
            <EuiFlexGroup gutterSize="s" responsive={false}>
              <EuiFlexItem>
                <EuiFieldNumber
                  min={1}
                  max={WEB_CRAWL_SCHEDULE_MAX_INTERVAL}
                  step={1}
                  value={Number.isNaN(every) ? '' : every}
                  aria-label={EVERY_LABEL}
                  onChange={(event) => setEvery(event.target.valueAsNumber)}
                  isInvalid={isEveryInvalid}
                  disabled={isSaving}
                  data-test-subj="webCrawlScheduleEvery"
                />
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiSelect
                  options={UNIT_OPTIONS}
                  value={unit}
                  onChange={(event) => setUnit(event.target.value as WebCrawlScheduleUnit)}
                  aria-label={i18n.translate('xpack.webCrawler.schedules.flyout.unitAriaLabel', {
                    defaultMessage: 'Interval unit',
                  })}
                  disabled={isSaving}
                  data-test-subj="webCrawlScheduleUnit"
                />
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFormRow>
          <EuiFormRow>
            <EuiSwitch
              label={i18n.translate('xpack.webCrawler.schedules.flyout.enabledToggleSwitch', {
                defaultMessage: 'Enabled',
              })}
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
              disabled={isSaving}
              data-test-subj="webCrawlScheduleEnabled"
            />
          </EuiFormRow>
          {errorMessage && (
            <>
              <EuiSpacer size="m" />
              <KbnDangerCallout
                announceOnMount
                size="s"
                title={errorMessage}
                data-test-subj="webCrawlScheduleSaveError"
              />
            </>
          )}
        </EuiForm>
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              flush="left"
              onClick={onClose}
              isDisabled={isSaving}
              data-test-subj="webCrawlScheduleCancel"
            >
              {i18n.translate('xpack.webCrawler.schedules.flyout.cancelButtonLabel', {
                defaultMessage: 'Cancel',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              type="submit"
              form={formId}
              fill
              isLoading={isSaving}
              isDisabled={isEveryInvalid}
              data-test-subj="webCrawlScheduleConfirm"
              data-telemetry-id="webCrawler-webCrawls-saveSchedule"
            >
              {isEdit
                ? i18n.translate('xpack.webCrawler.schedules.flyout.saveButtonLabel', {
                    defaultMessage: 'Save changes',
                  })
                : i18n.translate('xpack.webCrawler.schedules.flyout.createButtonLabel', {
                    defaultMessage: 'Create schedule',
                  })}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
};
