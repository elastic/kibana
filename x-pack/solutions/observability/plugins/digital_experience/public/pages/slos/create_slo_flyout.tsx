/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiCallOut,
  EuiCodeBlock,
  EuiFieldNumber,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiFormRow,
  EuiSpacer,
  EuiSuperSelect,
  EuiSwitch,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import type { CreateSLOInput } from '@kbn/slo-schema';
import {
  DEFAULT_SLO_TARGET,
  SLO_GROUP_BY_PAGE_WARNING_COUNT,
  SLO_MAX_NAME_LENGTH,
  SLO_MAX_PAGE_TAG_LENGTH,
  SLO_SESSION_TEMPLATE_IDS,
  SLO_TARGETS,
  SLO_VITAL_TEMPLATE_IDS,
  buildSlo,
  canScopeSloToPage,
  getDefaultSloName,
  getSloTemplateLabel,
  getSloVitalDefaultThreshold,
  isMobileSloTemplate,
  isSloSessionTemplate,
  isSloVitalTemplate,
  type SloScope,
  type SloTarget,
  type SloTemplateId,
} from '../../../common/slo_templates';
import { useSessionsStatus } from '../../application/sessions_status_provider';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, SLOS_EBT_ELEMENTS } from '../../ebt_constants';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { createSlo } from './slo_api';
import { useSlos, type CreateSloPrefill } from './slo_context';

const WEB_TEMPLATES: readonly SloTemplateId[] = [
  ...SLO_VITAL_TEMPLATE_IDS,
  'error_free_page_views',
  ...SLO_SESSION_TEMPLATE_IDS.filter((id) => !isMobileSloTemplate(id)),
];
const MOBILE_TEMPLATES: readonly SloTemplateId[] = ['crash_free_sessions'];

const getTemplateDescription = (templateId: SloTemplateId): string => {
  if (isSloVitalTemplate(templateId)) {
    return i18n.translate('xpack.digitalExperience.slos.flyout.vitalDescription', {
      defaultMessage: 'Share of {vital} samples in the good range.',
      values: { vital: templateId.toUpperCase() },
    });
  }
  switch (templateId) {
    case 'error_free_page_views':
      return i18n.translate('xpack.digitalExperience.slos.flyout.errorFreePageViewsDescription', {
        defaultMessage: 'Share of page views without a JavaScript exception.',
      });
    case 'error_free_sessions':
      return i18n.translate('xpack.digitalExperience.slos.flyout.errorFreeSessionsDescription', {
        defaultMessage: 'Share of sessions without a JavaScript error, from the session summaries.',
      });
    case 'frustration_free_sessions':
      return i18n.translate(
        'xpack.digitalExperience.slos.flyout.frustrationFreeSessionsDescription',
        {
          defaultMessage:
            'Share of sessions without a rage, dead or error click, from the session summaries.',
        }
      );
    default:
      return i18n.translate('xpack.digitalExperience.slos.flyout.crashFreeSessionsDescription', {
        defaultMessage: 'Share of mobile sessions without a crash, from the session summaries.',
      });
  }
};

const SCOPE_OPTIONS = (isSession: boolean): Array<{ id: SloScope; label: string }> => [
  {
    id: 'application',
    label: i18n.translate('xpack.digitalExperience.slos.flyout.scopeApplication', {
      defaultMessage: 'Application',
    }),
  },
  {
    id: 'page',
    label: isSession
      ? i18n.translate('xpack.digitalExperience.slos.flyout.scopeEntryPage', {
          defaultMessage: 'One entry page',
        })
      : i18n.translate('xpack.digitalExperience.slos.flyout.scopePage', {
          defaultMessage: 'One page',
        }),
  },
  {
    id: 'groupByPage',
    label: isSession
      ? i18n.translate('xpack.digitalExperience.slos.flyout.scopeGroupByEntryPage', {
          defaultMessage: 'By entry page',
        })
      : i18n.translate('xpack.digitalExperience.slos.flyout.scopeGroupByPage', {
          defaultMessage: 'By page',
        }),
  },
];

/**
 * Writes an SLO of a template (a share of good vitals, error-free page views, or error-, frustration-
 * or crash-free sessions) with the occurrences budgeting method over 30 days, and a burn-rate rule on
 * it with the SLO plugin's default windows. The user never fills in the indicator.
 */
export function CreateSloFlyout({
  prefill,
  onClose,
  onCreated,
  onEditInSloEditor,
}: {
  prefill: CreateSloPrefill;
  onClose: () => void;
  onCreated: () => void;
  /** Takes the SLO as filled in on to the SLO plugin's editor; the button is there with it. */
  onEditInSloEditor?: (slo: CreateSLOInput) => void;
}) {
  const { http, notifications } = useKibanaServices();
  const { status: sessionsStatus } = useSessionsStatus();
  const { pageCounts } = useSlos();
  const flyoutTitleId = useGeneratedHtmlId({ prefix: 'digitalExperienceCreateSloTitle' });
  const isMobile = prefill.isMobile === true;
  const templates = isMobile ? MOBILE_TEMPLATES : WEB_TEMPLATES;

  const [templateId, setTemplateId] = useState<SloTemplateId>(
    prefill.templateId && templates.includes(prefill.templateId) ? prefill.templateId : templates[0]
  );
  const [target, setTarget] = useState<SloTarget>(prefill.target ?? DEFAULT_SLO_TARGET);
  const [scope, setScope] = useState<SloScope>(
    isMobile ? 'application' : (prefill.scope ?? 'application')
  );
  const [pageUrl, setPageUrl] = useState(prefill.pageUrl ?? '');
  const [thresholdText, setThresholdText] = useState<string | undefined>(undefined);
  const [name, setName] = useState('');
  const [withBurnRateRule, setWithBurnRateRule] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const isVital = isSloVitalTemplate(templateId);
  const isSession = isSloSessionTemplate(templateId);
  const defaultThreshold = isVital ? getSloVitalDefaultThreshold(templateId) : undefined;
  const threshold =
    thresholdText === undefined || thresholdText === '' ? defaultThreshold : Number(thresholdText);
  const isThresholdValid =
    !isVital || (threshold !== undefined && Number.isFinite(threshold) && threshold > 0);
  const isPageValid = scope !== 'page' || canScopeSloToPage(pageUrl.trim());
  const isValid = isThresholdValid && isPageValid;
  // The mobile sessions are summarized apart from the browser's, and set up apart.
  const summariesStatus = isMobile ? sessionsStatus?.mobile : sessionsStatus;
  const showSessionsNotice =
    isSession && summariesStatus !== undefined && !summariesStatus.installed;
  const groupedPageCount = prefill.pageCount ?? pageCounts[prefill.serviceName] ?? 0;

  const input = useMemo(
    () => ({
      templateId,
      serviceName: prefill.serviceName,
      target,
      scope,
      pageUrl: pageUrl.trim() || undefined,
      threshold: isVital ? threshold : undefined,
      name: name.trim() || undefined,
    }),
    [templateId, prefill.serviceName, target, scope, pageUrl, isVital, threshold, name]
  );
  const defaultName = getDefaultSloName({
    templateId,
    serviceName: prefill.serviceName,
    scope,
    pageUrl: pageUrl.trim(),
  });
  const indicator = useMemo(() => {
    const { slo } = buildSlo(input);
    return slo.indicator.type === 'sli.kql.custom' ? slo.indicator.params : undefined;
  }, [input]);

  const handleSubmit = async () => {
    if (!isValid) {
      return;
    }
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const created = await createSlo(http, input, { withBurnRateRule });
      notifications.toasts.addSuccess({
        title: i18n.translate('xpack.digitalExperience.slos.create.successTitle', {
          defaultMessage: 'SLO created',
        }),
        text: created.ruleCreated
          ? i18n.translate('xpack.digitalExperience.slos.create.successWithRuleText', {
              defaultMessage:
                '"{name}" is tracked, and a burn rate rule alerts when it burns fast.',
              values: { name: created.name },
            })
          : i18n.translate('xpack.digitalExperience.slos.create.successText', {
              defaultMessage: '"{name}" is tracked.',
              values: { name: created.name },
            }),
      });
      if (withBurnRateRule && !created.ruleCreated) {
        notifications.toasts.addWarning({
          title: i18n.translate('xpack.digitalExperience.slos.create.ruleFailedTitle', {
            defaultMessage: 'The burn rate rule was not created',
          }),
          text: i18n.translate('xpack.digitalExperience.slos.create.ruleFailedText', {
            defaultMessage:
              'The SLO exists. Add a burn rate rule to it from the SLO details. {reason}',
            values: {
              reason:
                created.ruleError ??
                i18n.translate('xpack.digitalExperience.slos.create.ruleFailedUnknown', {
                  defaultMessage: 'You may need the privilege to create rules.',
                }),
            },
          }),
        });
      }
      onCreated();
    } catch (error: unknown) {
      setSubmitError(
        error instanceof Error
          ? error.message
          : i18n.translate('xpack.digitalExperience.slos.create.errorFallback', {
              defaultMessage: 'Could not create the SLO.',
            })
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <EuiFlyout
      onClose={onClose}
      ownFocus
      size="m"
      aria-labelledby={flyoutTitleId}
      data-test-subj="digitalExperienceCreateSloFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id={flyoutTitleId}>
            {i18n.translate('xpack.digitalExperience.slos.flyout.title', {
              defaultMessage: 'Create SLO',
            })}
          </h2>
        </EuiTitle>
        <EuiSpacer size="xs" />
        <EuiBadge color="primary">{prefill.serviceName}</EuiBadge>
      </EuiFlyoutHeader>

      <EuiFlyoutBody>
        {submitError && (
          <>
            <EuiCallOut
              announceOnMount
              title={i18n.translate('xpack.digitalExperience.slos.flyout.errorTitle', {
                defaultMessage: 'Could not create the SLO',
              })}
              color="danger"
              iconType="alert"
              data-test-subj="digitalExperienceCreateSloError"
            >
              <p>{submitError}</p>
            </EuiCallOut>
            <EuiSpacer size="m" />
          </>
        )}

        <EuiFormRow
          label={i18n.translate('xpack.digitalExperience.slos.flyout.templateLabel', {
            defaultMessage: 'Objective',
          })}
          helpText={getTemplateDescription(templateId)}
          fullWidth
        >
          <EuiSuperSelect
            fullWidth
            data-test-subj="digitalExperienceCreateSloTemplate"
            valueOfSelected={templateId}
            onChange={(value) => {
              setTemplateId(value);
              setThresholdText(undefined);
            }}
            options={templates.map((id) => ({
              value: id,
              inputDisplay: getSloTemplateLabel(id),
              dropdownDisplay: (
                <>
                  <strong>{getSloTemplateLabel(id)}</strong>
                  <EuiText size="xs" color="subdued">
                    {getTemplateDescription(id)}
                  </EuiText>
                </>
              ),
              'data-test-subj': `digitalExperienceCreateSloTemplate-${id}`,
            }))}
          />
        </EuiFormRow>

        {showSessionsNotice && (
          <>
            <EuiSpacer size="s" />
            <EuiCallOut
              announceOnMount
              size="s"
              color="warning"
              iconType="warning"
              title={i18n.translate('xpack.digitalExperience.slos.flyout.sessionsNoticeTitle', {
                defaultMessage: 'Session summaries are not set up',
              })}
              data-test-subj="digitalExperienceCreateSloSessionsNotice"
            >
              <p>
                {i18n.translate('xpack.digitalExperience.slos.flyout.sessionsNotice', {
                  defaultMessage:
                    'This SLO reads the session summaries. It has no data until they are set up from the Sessions tab.',
                })}
              </p>
            </EuiCallOut>
          </>
        )}

        <EuiSpacer size="m" />

        {isVital && (
          <>
            <EuiFormRow
              label={i18n.translate('xpack.digitalExperience.slos.flyout.thresholdLabel', {
                defaultMessage: 'A sample is good at or under',
              })}
              helpText={i18n.translate('xpack.digitalExperience.slos.flyout.thresholdHelp', {
                defaultMessage: 'Google’s good value of the vital by default.',
              })}
              isInvalid={!isThresholdValid}
              error={i18n.translate('xpack.digitalExperience.slos.flyout.thresholdError', {
                defaultMessage: 'Enter a number above zero.',
              })}
            >
              <EuiFieldNumber
                data-test-subj="digitalExperienceCreateSloThreshold"
                min={0}
                step={templateId === 'cls' ? 0.01 : 1}
                value={thresholdText ?? String(defaultThreshold ?? '')}
                append={templateId === 'cls' ? undefined : 'ms'}
                isInvalid={!isThresholdValid}
                onChange={(event) => setThresholdText(event.target.value)}
              />
            </EuiFormRow>
            <EuiSpacer size="m" />
          </>
        )}

        <EuiFormRow
          label={i18n.translate('xpack.digitalExperience.slos.flyout.targetLabel', {
            defaultMessage: 'Target, over 30 days',
          })}
        >
          <EuiButtonGroup
            isFullWidth
            legend={i18n.translate('xpack.digitalExperience.slos.flyout.targetLegend', {
              defaultMessage: 'Target over a rolling 30 days',
            })}
            options={SLO_TARGETS.map((value) => ({
              id: String(value),
              label: `${value * 100}%`,
              'data-test-subj': `digitalExperienceCreateSloTarget-${value * 100}`,
            }))}
            idSelected={String(target)}
            onChange={(id) => setTarget(Number(id) as SloTarget)}
          />
        </EuiFormRow>

        {!isMobile && (
          <>
            <EuiSpacer size="m" />
            <EuiFormRow
              label={i18n.translate('xpack.digitalExperience.slos.flyout.scopeLabel', {
                defaultMessage: 'Scope',
              })}
              helpText={
                scope === 'groupByPage'
                  ? isSession
                    ? i18n.translate('xpack.digitalExperience.slos.flyout.groupBySessionsHelp', {
                        defaultMessage: 'One SLO instance for each entry page of the sessions.',
                      })
                    : i18n.translate('xpack.digitalExperience.slos.flyout.groupByHelp', {
                        defaultMessage:
                          'One SLO instance for each page route. Page views without a route are not counted.',
                      })
                  : undefined
              }
              fullWidth
            >
              <EuiButtonGroup
                isFullWidth
                legend={i18n.translate('xpack.digitalExperience.slos.flyout.scopeLegend', {
                  defaultMessage: 'What the SLO covers',
                })}
                options={SCOPE_OPTIONS(isSession).map((option) => ({
                  ...option,
                  'data-test-subj': `digitalExperienceCreateSloScope-${option.id}`,
                }))}
                idSelected={scope}
                onChange={(id) => setScope(id as SloScope)}
              />
            </EuiFormRow>
            {scope === 'page' && (
              <>
                <EuiSpacer size="s" />
                <EuiFormRow
                  label={i18n.translate('xpack.digitalExperience.slos.flyout.pageLabel', {
                    defaultMessage: 'Page',
                  })}
                  helpText={
                    isSession
                      ? i18n.translate('xpack.digitalExperience.slos.flyout.sessionPageHelp', {
                          defaultMessage:
                            'The path of the first page of the sessions, such as /products/123. A route with parameters matches none.',
                        })
                      : i18n.translate('xpack.digitalExperience.slos.flyout.pageHelp', {
                          defaultMessage:
                            'The route the application reports, such as /products/:id, or the URL.',
                        })
                  }
                  isInvalid={!isPageValid}
                  error={i18n.translate('xpack.digitalExperience.slos.flyout.pageError', {
                    defaultMessage: 'Enter a page of at most {max} characters.',
                    values: { max: SLO_MAX_PAGE_TAG_LENGTH },
                  })}
                  fullWidth
                >
                  <EuiFieldText
                    fullWidth
                    data-test-subj="digitalExperienceCreateSloPage"
                    value={pageUrl}
                    isInvalid={!isPageValid}
                    onChange={(event) => setPageUrl(event.target.value)}
                  />
                </EuiFormRow>
              </>
            )}
            {scope === 'groupByPage' && groupedPageCount >= SLO_GROUP_BY_PAGE_WARNING_COUNT && (
              <>
                <EuiSpacer size="s" />
                <EuiCallOut
                  announceOnMount
                  size="s"
                  color="warning"
                  iconType="warning"
                  title={i18n.translate('xpack.digitalExperience.slos.flyout.manyPagesTitle', {
                    defaultMessage: 'This application has many pages',
                  })}
                  data-test-subj="digitalExperienceCreateSloManyPages"
                >
                  <p>
                    {i18n.translate('xpack.digitalExperience.slos.flyout.manyPages', {
                      defaultMessage:
                        'This application has at least {count} pages. Each would get an SLO instance, with its own state and time series. Scope the SLO to the pages that matter instead.',
                      values: { count: groupedPageCount },
                    })}
                  </p>
                </EuiCallOut>
              </>
            )}
          </>
        )}

        <EuiSpacer size="m" />

        <EuiFormRow
          label={i18n.translate('xpack.digitalExperience.slos.flyout.nameLabel', {
            defaultMessage: 'Name',
          })}
          fullWidth
        >
          <EuiFieldText
            fullWidth
            data-test-subj="digitalExperienceCreateSloName"
            placeholder={defaultName}
            value={name}
            maxLength={SLO_MAX_NAME_LENGTH}
            onChange={(event) => setName(event.target.value)}
          />
        </EuiFormRow>

        <EuiSpacer size="m" />

        <EuiFormRow
          helpText={i18n.translate('xpack.digitalExperience.slos.flyout.burnRateHelp', {
            defaultMessage:
              'Alerts when the error budget burns faster than it can sustain, with the SLO plugin’s default windows. Add a connector to its rule to be notified.',
          })}
          fullWidth
        >
          <EuiSwitch
            data-test-subj="digitalExperienceCreateSloBurnRate"
            label={i18n.translate('xpack.digitalExperience.slos.flyout.burnRateLabel', {
              defaultMessage: 'Create a burn rate alert',
            })}
            checked={withBurnRateRule}
            onChange={(event) => setWithBurnRateRule(event.target.checked)}
          />
        </EuiFormRow>

        {indicator && (
          <>
            <EuiSpacer size="l" />
            <EuiText size="s">
              <h4>
                {i18n.translate('xpack.digitalExperience.slos.flyout.indicatorTitle', {
                  defaultMessage: 'What it counts',
                })}
              </h4>
            </EuiText>
            <EuiSpacer size="xs" />
            <EuiCodeBlock
              language="text"
              fontSize="s"
              paddingSize="s"
              isCopyable
              data-test-subj="digitalExperienceCreateSloIndicator"
            >
              {[
                `index: ${indicator.index}`,
                `timestamp: ${indicator.timestampField}`,
                `filter: ${indicator.filter}`,
                `good: ${indicator.good}`,
              ].join('\n')}
            </EuiCodeBlock>
          </>
        )}
      </EuiFlyoutBody>

      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              flush="left"
              iconType="cross"
              onClick={onClose}
              data-test-subj="digitalExperienceCreateSloCancel"
            >
              {i18n.translate('xpack.digitalExperience.slos.flyout.cancel', {
                defaultMessage: 'Cancel',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
              {onEditInSloEditor && (
                <EuiFlexItem grow={false}>
                  <EuiToolTip
                    content={i18n.translate('xpack.digitalExperience.slos.flyout.editInEditorTip', {
                      defaultMessage:
                        'Change the index, filter, time window and other settings in the SLO editor. Saving there also creates a burn rate alert with the default windows, whatever the switch here says.',
                    })}
                  >
                    <EuiButtonEmpty
                      iconType="pencil"
                      isDisabled={!isValid || isSubmitting}
                      onClick={() => onEditInSloEditor(buildSlo(input).slo)}
                      {...getEbtProps({
                        action: DIGITAL_EXPERIENCE_EBT_ACTIONS.OPEN_SLO_EDITOR,
                        element: SLOS_EBT_ELEMENTS.EDIT_IN_SLO_EDITOR,
                      })}
                      data-test-subj="digitalExperienceCreateSloEditInEditor"
                    >
                      {i18n.translate('xpack.digitalExperience.slos.flyout.editInEditor', {
                        defaultMessage: 'Edit in SLO editor',
                      })}
                    </EuiButtonEmpty>
                  </EuiToolTip>
                </EuiFlexItem>
              )}
              <EuiFlexItem grow={false}>
                <EuiButton
                  fill
                  onClick={handleSubmit}
                  isLoading={isSubmitting}
                  isDisabled={!isValid}
                  data-test-subj="digitalExperienceCreateSloSubmit"
                >
                  {i18n.translate('xpack.digitalExperience.slos.flyout.submit', {
                    defaultMessage: 'Create SLO',
                  })}
                </EuiButton>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
}
