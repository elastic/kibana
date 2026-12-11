/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiCheckbox,
  EuiConfirmModal,
  EuiFieldNumber,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiIcon,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiForm,
  EuiFormRow,
  EuiRadioGroup,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useEffect, useState } from 'react';

export type SamplingAction = 'keep' | 'drop';
type PolicyType = 'status' | 'slow' | 'attribute' | 'share';

const STATUS_OPTIONS = ['ok', 'error', 'unset'] as const;
type TraceStatus = (typeof STATUS_OPTIONS)[number];

export interface PolicyDraft {
  type: PolicyType;
  statuses: Record<TraceStatus, boolean>;
  durationAtLeast: string;
  durationAtMost: string;
  attribute: string;
  value: string;
  useRegex: boolean;
  matchAction: SamplingAction;
  sharePercent: string;
}

export interface PolicyWarning {
  problemCount: number;
  detail: string;
}

export interface NewSamplingPolicy {
  id: string;
  name: string;
  detail: string;
  action: SamplingAction;
  draft: PolicyDraft;
  /** Absent or true means the policy is applied. */
  enabled?: boolean;
  warning?: PolicyWarning;
}

function createPolicyWarning(): PolicyWarning {
  return {
    problemCount: 1,
    detail: i18n.translate('xpack.apm.settings.tailBasedSampling.policyWarning.detail', {
      defaultMessage: 'lorem ipsum may impact XYZ. Try doing this to remediate',
    }),
  };
}

export function createPolicyDraft(overrides: Partial<PolicyDraft> = {}): PolicyDraft {
  return {
    type: 'status',
    statuses: { ok: false, error: true, unset: false, ...overrides.statuses },
    durationAtLeast: '1000',
    durationAtMost: '',
    attribute: '',
    value: '',
    useRegex: false,
    matchAction: 'keep',
    sharePercent: '10',
    ...overrides,
    statuses: { ok: false, error: true, unset: false, ...overrides.statuses },
  };
}

/** Builds a policy the same way the add-policy form does, including its suggested name. */
export function buildSamplingPolicy(input: {
  id: string;
  name?: string;
  enabled?: boolean;
  type: 'status' | 'slow' | 'attribute' | 'share';
  statuses?: Array<'ok' | 'error' | 'unset'>;
  durationAtLeast?: string;
  durationAtMost?: string;
  attribute?: string;
  value?: string;
  useRegex?: boolean;
  matchAction?: SamplingAction;
  sharePercent?: string;
  warning?: PolicyWarning;
}): NewSamplingPolicy {
  const durationAtLeast = input.durationAtLeast?.trim() || '1000';
  const durationAtMost = input.durationAtMost?.trim() ?? '';
  const attribute = input.attribute?.trim() ?? '';
  const value = input.value?.trim() ?? '';
  const useRegex = input.useRegex === true;
  const matchAction: SamplingAction = input.matchAction === 'drop' ? 'drop' : 'keep';
  const sharePercent = input.sharePercent?.trim() || '10';
  const selectedStatuses =
    input.type === 'status'
      ? STATUS_OPTIONS.filter((status) => input.statuses?.includes(status))
      : [];
  const statusSelection: TraceStatus[] =
    input.type === 'status' && selectedStatuses.length === 0 ? ['error'] : selectedStatuses;
  const draft = createPolicyDraft({
    type: input.type,
    statuses: {
      ok: statusSelection.includes('ok'),
      error: statusSelection.includes('error'),
      unset: statusSelection.includes('unset'),
    },
    durationAtLeast,
    durationAtMost,
    attribute,
    value,
    useRegex,
    matchAction,
    sharePercent,
  });
  return {
    id: input.id,
    name:
      input.name?.trim() ||
      suggestedPolicyName({
        type: input.type,
        selectedStatuses: statusSelection,
        durationAtLeast,
        durationAtMost,
        attribute,
        value,
        matchAction,
        sharePercent,
      }),
    detail: policyDetail({
      type: input.type,
      selectedStatuses: statusSelection,
      durationAtLeast,
      durationAtMost,
      attribute,
      value,
      useRegex,
      sharePercent,
    }),
    action: input.type === 'attribute' ? matchAction : 'keep',
    enabled: input.enabled !== false,
    draft,
    warning: input.warning,
  };
}

export function AddPolicyFlyout({
  policy,
  estimatedKeptPercent,
  goesLive = false,
  onClose,
  onSubmit,
}: {
  policy?: NewSamplingPolicy;
  estimatedKeptPercent: number;
  goesLive?: boolean;
  onClose: () => void;
  onSubmit: (policy: NewSamplingPolicy) => void;
}) {
  const titleId = useGeneratedHtmlId();
  const formId = useGeneratedHtmlId({ prefix: 'apmTailSamplingAddPolicy' });
  const initialDraft = policy?.draft ?? createPolicyDraft();
  const isEditing = Boolean(policy);
  const [type, setType] = useState<PolicyType>(initialDraft.type);
  const [name, setName] = useState(policy?.name ?? 'keep-errors');
  const [nameEdited, setNameEdited] = useState(isEditing);
  const [statuses, setStatuses] = useState<Record<TraceStatus, boolean>>(initialDraft.statuses);
  const [durationAtLeast, setDurationAtLeast] = useState(initialDraft.durationAtLeast);
  const [durationAtMost, setDurationAtMost] = useState(initialDraft.durationAtMost);
  const [attribute, setAttribute] = useState(initialDraft.attribute);
  const [value, setValue] = useState(initialDraft.value);
  const [useRegex, setUseRegex] = useState(initialDraft.useRegex);
  const [matchAction, setMatchAction] = useState<SamplingAction>(initialDraft.matchAction);
  const [sharePercent, setSharePercent] = useState(initialDraft.sharePercent);
  const [policyWarning, setPolicyWarning] = useState<PolicyWarning | null>(null);
  const warningTitleId = useGeneratedHtmlId();

  const selectedStatuses = STATUS_OPTIONS.filter((status) => statuses[status]);
  const suggested = suggestedPolicyName({
    type,
    selectedStatuses,
    durationAtLeast,
    durationAtMost,
    attribute,
    value,
    matchAction,
    sharePercent,
  });

  useEffect(() => {
    if (!nameEdited) {
      setName(suggested);
    }
  }, [nameEdited, suggested]);

  const trimmedName = name.trim();
  const canAdd =
    trimmedName.length > 0 &&
    (type === 'status'
      ? selectedStatuses.length > 0
      : type === 'slow'
        ? durationAtLeast.trim().length > 0
        : type === 'attribute'
          ? attribute.trim().length > 0 && value.trim().length > 0
          : sharePercent.trim().length > 0);

  const buildPolicy = (warning?: PolicyWarning): NewSamplingPolicy => ({
    id: policy?.id ?? `custom-${Date.now()}`,
    name: trimmedName,
    detail: policyDetail({
      type,
      selectedStatuses,
      durationAtLeast,
      durationAtMost,
      attribute,
      value,
      useRegex,
      sharePercent,
    }),
    action: type === 'attribute' ? matchAction : 'keep',
    draft: {
      type,
      statuses,
      durationAtLeast,
      durationAtMost,
      attribute,
      value,
      useRegex,
      matchAction,
      sharePercent,
    },
    enabled: policy?.enabled !== false,
    warning: warning ?? policy?.warning,
  });

  const addPolicy = () => {
    if (!canAdd) {
      return;
    }
    if (!isEditing && Math.random() < 0.5) {
      setPolicyWarning(createPolicyWarning());
      return;
    }
    onSubmit(buildPolicy());
  };

  return (
    <EuiFlyout ownFocus={!policyWarning} onClose={onClose} size="s" aria-labelledby={titleId}>
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id={titleId}>
            {isEditing
              ? i18n.translate('xpack.apm.settings.tailBasedSampling.editPolicy.title', {
                  defaultMessage: 'Edit policy',
                })
              : i18n.translate('xpack.apm.settings.tailBasedSampling.addPolicy.title', {
                  defaultMessage: 'Add policy',
                })}
          </h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <EuiForm id={formId} component="form">
          <EuiFormRow
            label={i18n.translate('xpack.apm.settings.tailBasedSampling.addPolicy.typeLabel', {
              defaultMessage: 'Type',
            })}
          >
            <EuiRadioGroup
              name="apmTailSamplingPolicyType"
              idSelected={type}
              onChange={(id) => {
                if (id === 'status' || id === 'slow' || id === 'attribute' || id === 'share') {
                  setType(id);
                  setNameEdited(false);
                }
              }}
              options={[
                {
                  id: 'status',
                  label: i18n.translate(
                    'xpack.apm.settings.tailBasedSampling.addPolicy.type.status',
                    {
                      defaultMessage: 'Status',
                    }
                  ),
                },
                {
                  id: 'slow',
                  label: i18n.translate(
                    'xpack.apm.settings.tailBasedSampling.addPolicy.type.slow',
                    {
                      defaultMessage: 'Slow traces',
                    }
                  ),
                },
                {
                  id: 'attribute',
                  label: i18n.translate(
                    'xpack.apm.settings.tailBasedSampling.addPolicy.type.attribute',
                    {
                      defaultMessage: 'Attribute',
                    }
                  ),
                },
                {
                  id: 'share',
                  label: i18n.translate(
                    'xpack.apm.settings.tailBasedSampling.addPolicy.type.share',
                    {
                      defaultMessage: 'Share of all traces',
                    }
                  ),
                },
              ]}
            />
          </EuiFormRow>
          <EuiFormRow
            label={i18n.translate('xpack.apm.settings.tailBasedSampling.addPolicy.nameLabel', {
              defaultMessage: 'Policy name',
            })}
          >
            <EuiFieldText
              data-test-subj="apmTailBasedSamplingPolicyName"
              value={name}
              fullWidth
              onChange={(event) => {
                setName(event.target.value);
                setNameEdited(true);
              }}
            />
          </EuiFormRow>
          {type === 'status' && (
            <StatusFields formId={formId} statuses={statuses} onChange={setStatuses} />
          )}
          {type === 'slow' && (
            <>
              <EuiFormRow
                label={i18n.translate(
                  'xpack.apm.settings.tailBasedSampling.addPolicy.durationAtLeast',
                  {
                    defaultMessage: 'Traces duration at least',
                  }
                )}
              >
                <EuiFieldNumber
                  value={durationAtLeast}
                  min={0}
                  append="ms"
                  onChange={(event) => setDurationAtLeast(event.target.value)}
                />
              </EuiFormRow>
              <EuiFormRow
                label={i18n.translate(
                  'xpack.apm.settings.tailBasedSampling.addPolicy.durationAtMost',
                  {
                    defaultMessage: 'Traces duration at most (optional)',
                  }
                )}
              >
                <EuiFieldNumber
                  value={durationAtMost}
                  min={0}
                  append="ms"
                  onChange={(event) => setDurationAtMost(event.target.value)}
                />
              </EuiFormRow>
            </>
          )}
          {type === 'attribute' && (
            <>
              <EuiFormRow
                label={i18n.translate(
                  'xpack.apm.settings.tailBasedSampling.addPolicy.attributeLabel',
                  {
                    defaultMessage: 'Attribute',
                  }
                )}
              >
                <EuiFieldText
                  fullWidth
                  value={attribute}
                  onChange={(event) => setAttribute(event.target.value)}
                />
              </EuiFormRow>
              <EuiFormRow
                label={i18n.translate('xpack.apm.settings.tailBasedSampling.addPolicy.valueLabel', {
                  defaultMessage: 'Value',
                })}
              >
                <EuiFieldText
                  fullWidth
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                />
              </EuiFormRow>
              <EuiFormRow>
                <EuiSwitch
                  label={i18n.translate(
                    'xpack.apm.settings.tailBasedSampling.addPolicy.regexLabel',
                    {
                      defaultMessage: 'Regular expressions',
                    }
                  )}
                  checked={useRegex}
                  onChange={(event) => setUseRegex(event.target.checked)}
                />
              </EuiFormRow>
              <EuiFormRow
                label={i18n.translate('xpack.apm.settings.tailBasedSampling.addPolicy.matchLabel', {
                  defaultMessage: 'When a trace matches',
                })}
              >
                <EuiButtonGroup
                  legend={i18n.translate(
                    'xpack.apm.settings.tailBasedSampling.addPolicy.matchLegend',
                    {
                      defaultMessage: 'When a trace matches',
                    }
                  )}
                  buttonSize="compressed"
                  color="text"
                  idSelected={matchAction}
                  onChange={(id) => {
                    if (id === 'keep' || id === 'drop') {
                      setMatchAction(id);
                    }
                  }}
                  options={[
                    {
                      id: 'keep',
                      label: i18n.translate('xpack.apm.settings.tailBasedSampling.keepBadge', {
                        defaultMessage: 'Keep',
                      }),
                    },
                    {
                      id: 'drop',
                      label: i18n.translate('xpack.apm.settings.tailBasedSampling.dropBadge', {
                        defaultMessage: 'Drop',
                      }),
                    },
                  ]}
                />
              </EuiFormRow>
            </>
          )}
          {type === 'share' && (
            <EuiFormRow
              label={i18n.translate('xpack.apm.settings.tailBasedSampling.addPolicy.shareLabel', {
                defaultMessage: 'Share of all traces',
              })}
              helpText={i18n.translate('xpack.apm.settings.tailBasedSampling.addPolicy.shareHelp', {
                defaultMessage: 'Percentage of random traces that will be kept',
              })}
            >
              <EuiFieldNumber
                value={sharePercent}
                min={0}
                max={100}
                append="%"
                onChange={(event) => setSharePercent(event.target.value)}
              />
            </EuiFormRow>
          )}
        </EuiForm>
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        {canAdd && (
          <>
            {goesLive && (
              <>
                <EuiFlexGroup alignItems="flexStart" gutterSize="s" responsive={false}>
                  <EuiFlexItem grow={false}>
                    <EuiIcon type="warning" color="warning" />
                  </EuiFlexItem>
                  <EuiFlexItem>
                    <EuiText size="s">
                      <p>
                        <strong>
                          {isEditing
                            ? i18n.translate(
                                'xpack.apm.settings.tailBasedSampling.editPolicy.goesLive',
                                {
                                  defaultMessage:
                                    'Sampling is on. This will go live for new traces as soon as you save it.',
                                }
                              )
                            : i18n.translate(
                                'xpack.apm.settings.tailBasedSampling.addPolicy.goesLive',
                                {
                                  defaultMessage:
                                    'Sampling is on. This will go live for new traces as soon as you add it.',
                                }
                              )}
                        </strong>
                      </p>
                    </EuiText>
                  </EuiFlexItem>
                </EuiFlexGroup>
                <EuiSpacer size="s" />
              </>
            )}
            <EuiText size="s" color="subdued">
              <p>
                {isEditing
                  ? i18n.translate('xpack.apm.settings.tailBasedSampling.editPolicy.estimate', {
                      defaultMessage:
                        'With this policy, the estimated share of traces kept will be {percent}.',
                      values: { percent: `${estimatedKeptPercent}%` },
                    })
                  : i18n.translate('xpack.apm.settings.tailBasedSampling.addPolicy.estimate', {
                      defaultMessage:
                        'By adding this policy, the estimated share of traces kept will be {percent}.',
                      values: { percent: `${estimatedKeptPercent}%` },
                    })}
              </p>
            </EuiText>
            <EuiSpacer size="s" />
          </>
        )}
        <EuiFlexGroup justifyContent="spaceBetween" alignItems="center">
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty data-test-subj="apmTailBasedSamplingAddPolicyCancel" onClick={onClose}>
              {i18n.translate('xpack.apm.settings.tailBasedSampling.cancelButton', {
                defaultMessage: 'Cancel',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              data-test-subj="apmTailBasedSamplingAddPolicySubmit"
              fill
              disabled={!canAdd}
              onClick={addPolicy}
            >
              {isEditing
                ? i18n.translate('xpack.apm.settings.tailBasedSampling.editPolicy.submit', {
                    defaultMessage: 'Save',
                  })
                : i18n.translate('xpack.apm.settings.tailBasedSampling.addPolicy.submit', {
                    defaultMessage: 'Add',
                  })}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
      {policyWarning && (
        <EuiConfirmModal
          aria-labelledby={warningTitleId}
          title={
            <EuiFlexGroup component="span" alignItems="center" gutterSize="s" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiIcon type="warning" color="warning" size="l" />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <span>
                  {i18n.translate('xpack.apm.settings.tailBasedSampling.policyWarning.title', {
                    defaultMessage: 'Policies warning',
                  })}
                </span>
              </EuiFlexItem>
            </EuiFlexGroup>
          }
          titleProps={{ id: warningTitleId }}
          onCancel={() => setPolicyWarning(null)}
          onConfirm={() => {
            onSubmit(buildPolicy(policyWarning));
            setPolicyWarning(null);
          }}
          cancelButtonText={i18n.translate('xpack.apm.settings.tailBasedSampling.cancelButton', {
            defaultMessage: 'Cancel',
          })}
          confirmButtonText={i18n.translate(
            'xpack.apm.settings.tailBasedSampling.policyWarning.confirm',
            {
              defaultMessage: 'Enable anyway',
            }
          )}
          defaultFocusedButton="confirm"
        >
          <EuiText size="s">
            {goesLive && (
              <EuiFlexGroup alignItems="flexStart" gutterSize="s" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiIcon type="warning" color="warning" />
                </EuiFlexItem>
                <EuiFlexItem>
                  <p>
                    <strong>
                      {i18n.translate('xpack.apm.settings.tailBasedSampling.addPolicy.goesLive', {
                        defaultMessage:
                          'Sampling is on. This will go live for new traces as soon as you add it.',
                      })}
                    </strong>
                  </p>
                </EuiFlexItem>
              </EuiFlexGroup>
            )}
            <p>
              {i18n.translate('xpack.apm.settings.tailBasedSampling.policyWarning.summary', {
                defaultMessage:
                  '{count} {count, plural, one {problem} other {problems}} with this policy may impact your experience:',
                values: { count: policyWarning.problemCount },
              })}
            </p>
            <ul>
              <li>{policyWarning.detail}</li>
            </ul>
          </EuiText>
        </EuiConfirmModal>
      )}
    </EuiFlyout>
  );
}

function StatusFields({
  formId,
  statuses,
  onChange,
}: {
  formId: string;
  statuses: Record<TraceStatus, boolean>;
  onChange: (statuses: Record<TraceStatus, boolean>) => void;
}) {
  return (
    <EuiFormRow
      label={i18n.translate('xpack.apm.settings.tailBasedSampling.addPolicy.statusHelp', {
        defaultMessage: 'Keep traces with a span in status',
      })}
    >
      <EuiFlexGroup direction="column" gutterSize="s">
        {STATUS_OPTIONS.map((status) => (
          <EuiFlexItem key={status} grow={false}>
            <EuiCheckbox
              id={`${formId}-${status}`}
              label={statusLabel(status)}
              checked={statuses[status]}
              onChange={(event) => onChange({ ...statuses, [status]: event.target.checked })}
            />
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
    </EuiFormRow>
  );
}

function suggestedPolicyName({
  type,
  selectedStatuses,
  durationAtLeast,
  durationAtMost,
  attribute,
  value,
  matchAction,
  sharePercent,
}: {
  type: PolicyType;
  selectedStatuses: TraceStatus[];
  durationAtLeast: string;
  durationAtMost: string;
  attribute: string;
  value: string;
  matchAction: SamplingAction;
  sharePercent: string;
}): string {
  if (type === 'status') {
    const parts = selectedStatuses.map((status) => (status === 'error' ? 'errors' : status));
    if (parts.length === 0) {
      return 'keep-status';
    }
    if (parts.length === 1) {
      return `keep-${parts[0]}`;
    }
    const last = parts[parts.length - 1];
    return `keep-${parts.slice(0, -1).join('-')}-and-${last}`;
  }
  if (type === 'slow') {
    const min = durationAtLeast.trim();
    const max = durationAtMost.trim();
    if (max) {
      return `keep-${min || '0'}-to-${max}ms`;
    }
    if (!min || min === '1000') {
      return 'keep-slow';
    }
    return `keep-over-${min}ms`;
  }
  if (type === 'attribute') {
    const token = policySlug(value) || policySlug(attribute) || 'attribute';
    return `${matchAction}-${token}`;
  }
  return `random-sample-${sharePercent.trim() || '10'}-percent`;
}

function policySlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^\/+|\/+$/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function statusLabel(status: TraceStatus): string {
  if (status === 'ok') {
    return i18n.translate('xpack.apm.settings.tailBasedSampling.addPolicy.status.ok', {
      defaultMessage: 'OK',
    });
  }
  if (status === 'error') {
    return i18n.translate('xpack.apm.settings.tailBasedSampling.addPolicy.status.error', {
      defaultMessage: 'Error',
    });
  }
  return i18n.translate('xpack.apm.settings.tailBasedSampling.addPolicy.status.unset', {
    defaultMessage: 'Unset',
  });
}

function policyDetail({
  type,
  selectedStatuses,
  durationAtLeast,
  durationAtMost,
  attribute,
  value,
  useRegex,
  sharePercent,
}: {
  type: PolicyType;
  selectedStatuses: TraceStatus[];
  durationAtLeast: string;
  durationAtMost: string;
  attribute: string;
  value: string;
  useRegex: boolean;
  sharePercent: string;
}): string {
  if (type === 'status') {
    return i18n.translate('xpack.apm.settings.tailBasedSampling.addPolicy.detail.status', {
      defaultMessage: 'Status is {statuses}',
      values: { statuses: selectedStatuses.map(statusCode).join(', ') },
    });
  }
  if (type === 'slow') {
    const atMost = durationAtMost.trim();
    if (atMost) {
      return i18n.translate('xpack.apm.settings.tailBasedSampling.addPolicy.detail.slowRange', {
        defaultMessage: 'Duration is at least {min}ms and at most {max}ms',
        values: { min: durationAtLeast.trim(), max: atMost },
      });
    }
    return i18n.translate('xpack.apm.settings.tailBasedSampling.addPolicy.detail.slowMin', {
      defaultMessage: 'Duration is at least {min}ms',
      values: { min: durationAtLeast.trim() },
    });
  }
  if (type === 'attribute') {
    return useRegex
      ? i18n.translate('xpack.apm.settings.tailBasedSampling.addPolicy.detail.attributeRegex', {
          defaultMessage: '{attribute} matches {value}',
          values: { attribute: attribute.trim(), value: value.trim() },
        })
      : i18n.translate('xpack.apm.settings.tailBasedSampling.addPolicy.detail.attribute', {
          defaultMessage: '{attribute} is {value}',
          values: { attribute: attribute.trim(), value: value.trim() },
        });
  }
  return i18n.translate('xpack.apm.settings.tailBasedSampling.addPolicy.detail.share', {
    defaultMessage: 'Random {percent}% traces',
    values: { percent: sharePercent.trim() },
  });
}

export function policiesToYaml(policies: NewSamplingPolicy[]): string {
  const lines = ['policies:'];
  for (const policy of policies) {
    const { draft } = policy;
    lines.push(`  - name: ${yamlScalar(policy.name)}`);
    lines.push(`    type: ${draft.type}`);
    if (policy.enabled === false) {
      lines.push('    enabled: false');
    }
    if (draft.type === 'status') {
      const selected = STATUS_OPTIONS.filter((status) => draft.statuses[status]);
      lines.push(`    statuses: ${selected.join(', ')}`);
    } else if (draft.type === 'slow') {
      lines.push(`    durationAtLeast: ${draft.durationAtLeast}`);
      if (draft.durationAtMost.trim()) {
        lines.push(`    durationAtMost: ${draft.durationAtMost.trim()}`);
      }
    } else if (draft.type === 'attribute') {
      lines.push(`    action: ${draft.matchAction}`);
      lines.push(`    attribute: ${yamlScalar(draft.attribute)}`);
      lines.push(`    value: ${yamlScalar(draft.value)}`);
      lines.push(`    regex: ${draft.useRegex}`);
    } else {
      lines.push(`    percent: ${draft.sharePercent}`);
    }
  }
  return lines.join('\n');
}

export function policiesFromYaml(
  source: string,
  existing: NewSamplingPolicy[]
): NewSamplingPolicy[] {
  const records: Array<Record<string, string>> = [];
  let current: Record<string, string> | undefined;

  for (const line of source.replace(/\r\n/g, '\n').split('\n')) {
    if (
      !line.trim() ||
      line.trim().startsWith('#') ||
      line.trim() === 'rules:' ||
      line.trim() === 'policies:'
    ) {
      continue;
    }
    const item = line.match(/^\s*-\s+name:\s*(.*)$/);
    if (item) {
      current = { name: parseYamlScalar(item[1]) };
      records.push(current);
      continue;
    }
    const field = line.match(/^\s+([A-Za-z]+):\s*(.*)$/);
    if (field && current) {
      current[field[1]] = parseYamlScalar(field[2]);
      continue;
    }
    throw new Error(
      i18n.translate('xpack.apm.settings.tailBasedSampling.yaml.invalidLine', {
        defaultMessage: 'Could not read "{line}"',
        values: { line: line.trim() },
      })
    );
  }

  if (records.length === 0) {
    throw new Error(
      i18n.translate('xpack.apm.settings.tailBasedSampling.yaml.empty', {
        defaultMessage: 'Add at least one policy',
      })
    );
  }

  const usedIds = new Set<string>();
  return records.map((record, index) => {
    const name = record.name?.trim() ?? '';
    if (!name) {
      throw new Error(
        i18n.translate('xpack.apm.settings.tailBasedSampling.yaml.missingName', {
          defaultMessage: 'Each policy needs a name',
        })
      );
    }
    const draft = draftFromYaml(name, record);
    const match = existing.find((policy) => policy.name === name && !usedIds.has(policy.id));
    const id = match?.id ?? `custom-${Date.now()}-${index}`;
    usedIds.add(id);
    const selectedStatuses = STATUS_OPTIONS.filter((status) => draft.statuses[status]);
    return {
      id,
      name,
      action: draft.type === 'attribute' ? draft.matchAction : 'keep',
      enabled: record.enabled !== 'false',
      draft,
      warning: match?.warning,
      detail: policyDetail({
        type: draft.type,
        selectedStatuses,
        durationAtLeast: draft.durationAtLeast,
        durationAtMost: draft.durationAtMost,
        attribute: draft.attribute,
        value: draft.value,
        useRegex: draft.useRegex,
        sharePercent: draft.sharePercent,
      }),
    };
  });
}

function draftFromYaml(name: string, record: Record<string, string>): PolicyDraft {
  const type = record.type;
  if (type !== 'status' && type !== 'slow' && type !== 'attribute' && type !== 'share') {
    throw new Error(
      i18n.translate('xpack.apm.settings.tailBasedSampling.yaml.unknownType', {
        defaultMessage: '{name} needs a type of status, slow, attribute, or share',
        values: { name },
      })
    );
  }
  if (type === 'status') {
    const statuses: Record<TraceStatus, boolean> = { ok: false, error: false, unset: false };
    for (const part of (record.statuses ?? '')
      .split(',')
      .map((status) => status.trim().toLowerCase())) {
      if (!part) {
        continue;
      }
      if (part !== 'ok' && part !== 'error' && part !== 'unset') {
        throw new Error(
          i18n.translate('xpack.apm.settings.tailBasedSampling.yaml.badStatus', {
            defaultMessage: '{name} has an unknown status "{status}"',
            values: { name, status: part },
          })
        );
      }
      statuses[part] = true;
    }
    if (!statuses.ok && !statuses.error && !statuses.unset) {
      throw new Error(
        i18n.translate('xpack.apm.settings.tailBasedSampling.yaml.missingStatus', {
          defaultMessage: '{name} needs at least one status',
          values: { name },
        })
      );
    }
    return createPolicyDraft({ type, statuses });
  }
  if (type === 'slow') {
    const durationAtLeast = record.durationAtLeast?.trim() ?? '';
    if (!durationAtLeast) {
      throw new Error(
        i18n.translate('xpack.apm.settings.tailBasedSampling.yaml.missingDuration', {
          defaultMessage: '{name} needs durationAtLeast',
          values: { name },
        })
      );
    }
    return createPolicyDraft({
      type,
      durationAtLeast,
      durationAtMost: record.durationAtMost?.trim() ?? '',
    });
  }
  if (type === 'attribute') {
    const attribute = record.attribute?.trim() ?? '';
    const value = record.value?.trim() ?? '';
    if (!attribute || !value) {
      throw new Error(
        i18n.translate('xpack.apm.settings.tailBasedSampling.yaml.missingAttribute', {
          defaultMessage: '{name} needs an attribute and a value',
          values: { name },
        })
      );
    }
    const matchAction = record.action === 'drop' ? 'drop' : 'keep';
    return createPolicyDraft({
      type,
      attribute,
      value,
      useRegex: record.regex === 'true',
      matchAction,
    });
  }
  const sharePercent = record.percent?.trim() ?? '';
  if (!sharePercent) {
    throw new Error(
      i18n.translate('xpack.apm.settings.tailBasedSampling.yaml.missingPercent', {
        defaultMessage: '{name} needs a percent',
        values: { name },
      })
    );
  }
  return createPolicyDraft({ type, sharePercent });
}

function yamlScalar(value: string): string {
  if (value === '' || /[:#{}[\],&*!|>'"%@`]|^\s|\s$/.test(value)) {
    return JSON.stringify(value);
  }
  return value;
}

function parseYamlScalar(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function statusCode(status: TraceStatus): string {
  if (status === 'ok') {
    return 'OK';
  }
  if (status === 'error') {
    return 'ERROR';
  }
  return 'UNSET';
}
