/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import {
  Axis,
  BarSeries,
  Chart,
  niceTimeFormatter,
  Position,
  ScaleType,
  Settings,
} from '@elastic/charts';
import {
  EuiBadge,
  EuiBottomBar,
  EuiButton,
  EuiButtonGroup,
  EuiButtonIcon,
  EuiCallOut,
  EuiConfirmModal,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiIcon,
  EuiIconTip,
  EuiLink,
  EuiLoadingSpinner,
  EuiPanel,
  EuiPopover,
  EuiSpacer,
  EuiSuperDatePicker,
  EuiSwitch,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import { CodeEditor } from '@kbn/code-editor';
import { UI_SETTINGS } from '@kbn/data-plugin/common';
import datemath from '@kbn/datemath';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React, {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useHistory } from 'react-router-dom';
import type { TimePickerQuickRange } from '../../../shared/date_picker/typings';
import { getTimeZone } from '../../../shared/charts/helper/timezone';
import { fromQuery, isInactiveHistoryError, toQuery } from '../../../shared/links/url_helpers';
import { useApmPluginContext } from '../../../../context/apm_plugin/use_apm_plugin_context';
import {
  AddPolicyFlyout,
  createPolicyDraft,
  policiesFromYaml,
  policiesToYaml,
  type NewSamplingPolicy,
} from './add_policy_flyout';
import { MonitoringDashboard, MonitoringShowMore, MonitoringTabBar } from './monitoring';
import {
  PrototypeSwitcher,
  type MonitoringLayout,
  type SamplingScenario,
  type SamplingVariant,
} from './prototype_switcher';
import { useTailSamplingAiAgent, type AiSamplingChange } from './use_tail_sampling_ai_agent';

type Step = 'intro' | 'setup';
type PolicyView = 'list' | 'yaml';
type SamplingConfirmAction = 'enable' | 'disable';
type SamplingTransition = 'enabling' | 'disabling' | 'updating';

const SAMPLING_TRANSITION_MS = 10_000;

type SamplingPolicy = NewSamplingPolicy;

const RECOMMENDED_POLICIES: SamplingPolicy[] = [
  {
    id: 'keep-errors',
    name: 'keep-errors',
    detail: i18n.translate('xpack.apm.settings.tailBasedSampling.policy.errorsDetail', {
      defaultMessage: 'Status is ERROR',
    }),
    action: 'keep',
    draft: createPolicyDraft({ type: 'status' }),
  },
  {
    id: 'keep-slow',
    name: 'keep-slow',
    detail: i18n.translate('xpack.apm.settings.tailBasedSampling.policy.slowDetail', {
      defaultMessage: 'Duration is at least 1000ms',
    }),
    action: 'keep',
    draft: createPolicyDraft({ type: 'slow' }),
  },
  {
    id: 'random-sample-10-percent',
    name: 'random-sample-10-percent',
    detail: i18n.translate('xpack.apm.settings.tailBasedSampling.policy.randomDetail', {
      defaultMessage: 'Random 10% traces',
    }),
    action: 'keep',
    draft: createPolicyDraft({ type: 'share', sharePercent: '10' }),
  },
];

const setupButtonStyles = css`
  align-self: flex-start;
`;

const SAMPLING_QUERY = 'sampling';

interface TailSamplingPersistedState {
  step: Step;
  policies: SamplingPolicy[];
  samplingEnabled: boolean;
  policyView: PolicyView;
  appliedImpact: { signature: string; policyCount: number } | null;
  dismissedImpactKey: string | null;
  variant?: SamplingVariant;
  monitoring?: MonitoringLayout;
  editing?: boolean;
  appliedPolicies?: SamplingPolicy[];
  draftSamplingEnabled?: boolean;
}

function clonePolicies(policies: SamplingPolicy[]): SamplingPolicy[] {
  return policies.map((policy) => ({
    ...policy,
    draft: {
      ...policy.draft,
      statuses: { ...policy.draft.statuses },
    },
    warning: policy.warning ? { ...policy.warning } : undefined,
  }));
}

function initialVariant(restored: TailSamplingPersistedState | null): SamplingVariant {
  if (
    restored?.variant === 'current' ||
    restored?.variant === 'editMode' ||
    restored?.variant === 'toggleUpfront' ||
    restored?.variant === 'footerOnChange'
  ) {
    return restored.variant;
  }
  return 'footerOnChange';
}

function restoredAppliedPolicies(restored: TailSamplingPersistedState | null): SamplingPolicy[] {
  if (!restored) {
    return [];
  }
  if (Array.isArray(restored.appliedPolicies)) {
    return restored.appliedPolicies;
  }
  return restored.policies;
}

let tailSamplingSearch = '';
const tailSamplingSearchListeners = new Set<() => void>();

function setTailSamplingSearch(search: string) {
  if (tailSamplingSearch === search) {
    return;
  }
  tailSamplingSearch = search;
  tailSamplingSearchListeners.forEach((listener) => listener());
}

/** Search string for the settings tab, so returning to it keeps the URL state. */
export function useTailSamplingTabSearch(): string {
  return useSyncExternalStore(
    (listener) => {
      tailSamplingSearchListeners.add(listener);
      return () => {
        tailSamplingSearchListeners.delete(listener);
      };
    },
    () => tailSamplingSearch,
    () => tailSamplingSearch
  );
}

function samplingQuery(search: string): Record<string, string | undefined> {
  return toQuery(search) as Record<string, string | undefined>;
}

function encodeSamplingValue(state: TailSamplingPersistedState): string {
  return btoa(unescape(encodeURIComponent(JSON.stringify(state))))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function decodeSamplingValue(value: string): unknown {
  if (value.startsWith('{')) {
    return JSON.parse(value);
  }
  const padded =
    value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  return JSON.parse(decodeURIComponent(escape(atob(padded))));
}

function readTailSamplingState(search: string): TailSamplingPersistedState | null {
  try {
    const raw = samplingQuery(search)[SAMPLING_QUERY];
    if (typeof raw !== 'string' || raw.length === 0) {
      return null;
    }
    const parsed = decodeSamplingValue(raw) as TailSamplingPersistedState;
    if (parsed.step !== 'intro' && parsed.step !== 'setup') {
      return null;
    }
    if (!Array.isArray(parsed.policies)) {
      return null;
    }
    if (parsed.policyView !== 'list' && parsed.policyView !== 'yaml') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function searchForTailSamplingState(state: TailSamplingPersistedState): string {
  const search = fromQuery({ [SAMPLING_QUERY]: encodeSamplingValue(state) });
  return search ? `?${search}` : '';
}

export function TailSamplingPolicies() {
  const { core } = useApmPluginContext();
  const history = useHistory();
  const [restored] = useState(() => readTailSamplingState(history.location.search));
  const [step] = useState<Step>('setup');
  const [policies, setPolicies] = useState<SamplingPolicy[]>(restored?.policies ?? []);
  const [samplingEnabled, setSamplingEnabled] = useState(restored?.samplingEnabled ?? false);
  const [policyView, setPolicyView] = useState<PolicyView>(restored?.policyView ?? 'list');
  const [policyFlyout, setPolicyFlyout] = useState<SamplingPolicy | 'new' | null>(null);
  const [policyPendingDelete, setPolicyPendingDelete] = useState<SamplingPolicy | null>(null);
  const [confirmAction, setConfirmAction] = useState<SamplingConfirmAction | null>(null);
  const [suggestEnable, setSuggestEnable] = useState(false);
  const [useAi, setUseAi] = useState(true);
  const [aiOpen, setAiOpen] = useState(false);
  const [samplingTransition, setSamplingTransition] = useState<SamplingTransition | null>(null);
  const pendingEnableRef = useRef<{ signature: string; policyCount: number } | null>(null);
  const policiesBeforeUpdateRef = useRef<SamplingPolicy[] | null>(null);
  const [appliedImpact, setAppliedImpact] = useState<{
    signature: string;
    policyCount: number;
  } | null>(restored?.appliedImpact ?? null);
  const [dismissedImpactKey, setDismissedImpactKey] = useState<string | null>(
    restored?.dismissedImpactKey ?? null
  );
  const [variant, setVariant] = useState<SamplingVariant>(() => initialVariant(restored));
  const [monitoringLayout, setMonitoringLayout] = useState<MonitoringLayout>(
    restored?.monitoring === 'showMore' ? 'showMore' : 'tabs'
  );
  const [monitoringTab, setMonitoringTab] = useState<'policies' | 'monitoring'>('policies');
  const [monitoringFrom, setMonitoringFrom] = useState('now-30m');
  const [monitoringTo, setMonitoringTo] = useState('now');
  const [monitoringRefreshedAt, setMonitoringRefreshedAt] = useState(() => Date.now());
  const [appliedPolicies, setAppliedPolicies] = useState<SamplingPolicy[]>(() =>
    restoredAppliedPolicies(restored)
  );
  const [editing, setEditing] = useState(() => {
    if (restored?.variant !== 'editMode' && restored?.variant !== 'toggleUpfront') {
      return false;
    }
    const applied = restoredAppliedPolicies(restored);
    if (applied.length === 0 && restored.policies.length === 0) {
      return true;
    }
    return restored.editing === true;
  });
  const [draftSamplingEnabled, setDraftSamplingEnabled] = useState(() => {
    if (!restored) {
      return false;
    }
    const applied = restoredAppliedPolicies(restored);
    if (applied.length === 0 && restored.policies.length === 0) {
      return false;
    }
    return restored.draftSamplingEnabled ?? restored.samplingEnabled ?? false;
  });
  const editVariant = variant === 'editMode';
  const toggleVariant = variant === 'toggleUpfront';
  const footerOnChange = variant === 'footerOnChange';
  const policyEditVariant = editVariant || toggleVariant;
  const policiesChanged = policiesSignature(policies) !== policiesSignature(appliedPolicies);
  const switchDraftActive = (editVariant && editing) || footerOnChange;
  const draftChanged =
    policiesChanged || (switchDraftActive && draftSamplingEnabled !== samplingEnabled);
  const inEditMode = (policyEditVariant && editing) || (footerOnChange && draftChanged);
  const footerApplying = footerOnChange && samplingTransition !== null;
  const showEditFooter =
    policies.length > 0 &&
    ((editVariant && editing) || (footerOnChange && (draftChanged || footerApplying)));
  const livePolicyCount =
    policyEditVariant || footerOnChange ? appliedPolicies.length : policies.length;
  const samplingOn = samplingEnabled && livePolicyCount > 0;
  const showPoliciesPane =
    monitoringLayout !== 'tabs' || monitoringTab === 'policies' || policies.length === 0;
  const livePolicies = appliedPolicies.length > 0 ? appliedPolicies : policies;
  const showFooter = step === 'setup' && !samplingOn;
  const policiesLocked = variant === 'current' && samplingTransition !== null;
  const rowActionsDisabled = samplingTransition !== null;
  const rowActionsDisabledTooltip = rowActionsDisabled
    ? samplingTransition === 'disabling'
      ? i18n.translate('xpack.apm.settings.tailBasedSampling.policiesLocked.disabling', {
          defaultMessage: 'You cannot change policies while sampling is being disabled.',
        })
      : samplingTransition === 'updating'
        ? i18n.translate('xpack.apm.settings.tailBasedSampling.policiesLocked.updating', {
            defaultMessage: 'You cannot change policies while sampling is being updated.',
          })
        : i18n.translate('xpack.apm.settings.tailBasedSampling.policiesLocked.enabling', {
            defaultMessage: 'You cannot change policies while sampling is being enabled.',
          })
    : undefined;
  const samplingSwitchChecked = toggleVariant
    ? appliedPolicies.length > 0 &&
      (samplingTransition === 'enabling' || (samplingTransition !== 'disabling' && samplingOn))
    : policies.length > 0 && draftSamplingEnabled;
  const samplingSwitchDisabled = toggleVariant
    ? appliedPolicies.length === 0 || samplingTransition !== null || (inEditMode && policiesChanged)
    : policies.length === 0 || (footerOnChange && samplingTransition !== null);
  const samplingSwitchTooltip = (() => {
    if (!samplingSwitchDisabled || samplingTransition !== null) {
      return undefined;
    }
    if (toggleVariant && inEditMode && policiesChanged && appliedPolicies.length > 0) {
      return i18n.translate(
        'xpack.apm.settings.tailBasedSampling.toggleUpfront.switchBlockedByDraft',
        {
          defaultMessage: 'Apply or cancel your policy changes before changing sampling.',
        }
      );
    }
    if (toggleVariant && policies.length > 0 && appliedPolicies.length === 0) {
      return i18n.translate('xpack.apm.settings.tailBasedSampling.toggleUpfront.switchNeedsApply', {
        defaultMessage: 'Apply your policies before enabling sampling.',
      });
    }
    return i18n.translate('xpack.apm.settings.tailBasedSampling.enableButtonDisabled', {
      defaultMessage: 'You need to add at least one policy to enable sampling.',
    });
  })();
  const impactKey = policiesSignature(policies);
  const impactStale =
    samplingOn &&
    appliedImpact !== null &&
    appliedImpact.signature !== impactKey &&
    dismissedImpactKey !== impactKey;
  const chartPolicyCount =
    samplingOn && appliedImpact ? appliedImpact.policyCount : policies.length;

  const persistedState = useMemo<TailSamplingPersistedState>(
    () => ({
      step,
      policies,
      samplingEnabled,
      policyView,
      appliedImpact,
      dismissedImpactKey,
      variant,
      monitoring: monitoringLayout,
      editing: policyEditVariant ? editing : false,
      appliedPolicies,
      draftSamplingEnabled: inEditMode ? draftSamplingEnabled : samplingEnabled,
    }),
    [
      step,
      policies,
      samplingEnabled,
      policyView,
      appliedImpact,
      dismissedImpactKey,
      variant,
      monitoringLayout,
      policyEditVariant,
      editing,
      appliedPolicies,
      inEditMode,
      draftSamplingEnabled,
    ]
  );

  useLayoutEffect(() => {
    setTailSamplingSearch(searchForTailSamplingState(persistedState));
  }, [persistedState]);

  useEffect(() => {
    const nextSearch = searchForTailSamplingState(persistedState);
    try {
      const current = readTailSamplingState(history.location.search);
      if (JSON.stringify(current) === JSON.stringify(persistedState)) {
        return;
      }
      history.replace({ ...history.location, search: nextSearch });
    } catch (error) {
      if (isInactiveHistoryError(error) || error instanceof URIError) {
        return;
      }
      throw error;
    }
  }, [persistedState, history]);

  useEffect(() => {
    if (livePolicyCount > 0 || !samplingEnabled) {
      return;
    }
    setSamplingEnabled(false);
    setAppliedImpact(null);
    setConfirmAction(null);
    setPolicyFlyout(null);
  }, [livePolicyCount, samplingEnabled]);

  useEffect(() => {
    if (!policyEditVariant || appliedPolicies.length > 0 || policies.length > 0 || editing) {
      return;
    }
    setDraftSamplingEnabled(false);
    setEditing(true);
  }, [policyEditVariant, appliedPolicies.length, policies.length, editing]);

  const confirmSamplingChange = () => {
    if ((editVariant && editing) || footerOnChange) {
      const nextPolicies = clonePolicies(policies);
      setPolicies(nextPolicies);
      setAppliedPolicies(nextPolicies);
      setPolicyFlyout(null);
      setPolicyPendingDelete(null);
      setEditing(nextPolicies.length === 0);
      if (confirmAction === 'enable') {
        pendingEnableRef.current = {
          signature: policiesSignature(nextPolicies),
          policyCount: enabledPolicyCount(nextPolicies),
        };
        setSamplingTransition('enabling');
      }
      if (confirmAction === 'disable') {
        pendingEnableRef.current = null;
        setSamplingTransition('disabling');
      }
      setConfirmAction(null);
      return;
    }
    if (confirmAction === 'enable') {
      pendingEnableRef.current = {
        signature: policiesSignature(policies),
        policyCount: enabledPolicyCount(policies),
      };
      setSamplingTransition('enabling');
    }
    if (confirmAction === 'disable') {
      pendingEnableRef.current = null;
      setSamplingTransition('disabling');
    }
    setConfirmAction(null);
  };

  useEffect(() => {
    if (samplingTransition === null) {
      return;
    }
    const transition = samplingTransition;
    const pendingEnable = pendingEnableRef.current;
    const timeoutId = window.setTimeout(() => {
      if ((transition === 'enabling' || transition === 'updating') && pendingEnable) {
        if (transition === 'enabling') {
          setSamplingEnabled(true);
          core.notifications.toasts.addSuccess({
            title: i18n.translate('xpack.apm.settings.tailBasedSampling.enabledToast', {
              defaultMessage: 'Tail-based sampling enabled',
            }),
          });
        }
        setAppliedImpact({
          signature: pendingEnable.signature,
          policyCount: pendingEnable.policyCount,
        });
      }
      if (transition === 'disabling') {
        setSamplingEnabled(false);
        setAppliedImpact(null);
      }
      policiesBeforeUpdateRef.current = null;
      setSamplingTransition(null);
    }, SAMPLING_TRANSITION_MS);
    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [samplingTransition, core.notifications.toasts]);

  const openAddPolicy = () => {
    setPolicyFlyout('new');
  };

  const applyScenario = (scenario: SamplingScenario) => {
    setPolicyFlyout(null);
    setPolicyPendingDelete(null);
    setConfirmAction(null);
    setSamplingTransition(null);
    setDismissedImpactKey(null);
    if (scenario === 'empty') {
      setPolicies([]);
      setAppliedPolicies([]);
      setSamplingEnabled(false);
      setDraftSamplingEnabled(false);
      setAppliedImpact(null);
      setVariant('footerOnChange');
      setMonitoringLayout('tabs');
      setUseAi(true);
      setAiOpen(false);
      setEditing(false);
      return;
    }
    const nextPolicies = clonePolicies(RECOMMENDED_POLICIES);
    setPolicies(nextPolicies);
    setAppliedPolicies(nextPolicies);
    setDraftSamplingEnabled(scenario === 'active');
    setEditing(false);
    if (scenario === 'policies') {
      setSamplingEnabled(false);
      setAppliedImpact(null);
      return;
    }
    setSamplingEnabled(true);
    setAppliedImpact({
      signature: policiesSignature(nextPolicies),
      policyCount: enabledPolicyCount(nextPolicies),
    });
  };

  const changeVariant = (nextVariant: SamplingVariant) => {
    if (nextVariant === variant) {
      return;
    }
    setSuggestEnable(false);
    setConfirmAction(null);
    if (
      nextVariant === 'editMode' ||
      nextVariant === 'toggleUpfront' ||
      nextVariant === 'footerOnChange'
    ) {
      const snapshot = clonePolicies(policies);
      setAppliedPolicies(snapshot);
      setPolicies(snapshot);
      setDraftSamplingEnabled(samplingEnabled);
      setEditing(nextVariant !== 'footerOnChange' && snapshot.length === 0);
    } else {
      const snapshot = clonePolicies(
        editing || variant === 'footerOnChange' ? appliedPolicies : policies
      );
      setPolicies(snapshot);
      setAppliedPolicies(snapshot);
      setEditing(false);
      if (snapshot.length === 0) {
        setSamplingEnabled(false);
        setAppliedImpact(null);
      }
    }
    setVariant(nextVariant);
  };

  const startEditing = () => {
    setPolicies(clonePolicies(appliedPolicies));
    setDraftSamplingEnabled(samplingEnabled);
    setPolicyFlyout(null);
    setPolicyPendingDelete(null);
    setEditing(true);
  };

  const commitPolicyDraft = (nextPolicies: SamplingPolicy[]) => {
    setPolicies(nextPolicies);
    setAppliedPolicies(nextPolicies);
    setPolicyFlyout(null);
    setPolicyPendingDelete(null);
  };

  const noteCurrentLivePolicyChange = (nextPolicies: SamplingPolicy[]) => {
    if (variant !== 'current' || !samplingEnabled || nextPolicies.length === 0) {
      return;
    }
    if (samplingTransition === 'enabling' || samplingTransition === 'disabling') {
      return;
    }
    const signature = policiesSignature(nextPolicies);
    const liveSignature = appliedImpact?.signature ?? policiesSignature(policies);
    if (signature === liveSignature) {
      if (samplingTransition === 'updating') {
        pendingEnableRef.current = null;
        setSamplingTransition(null);
      }
      return;
    }
    if (samplingTransition !== 'updating') {
      policiesBeforeUpdateRef.current = clonePolicies(policies);
    }
    pendingEnableRef.current = {
      signature,
      policyCount: enabledPolicyCount(nextPolicies),
    };
    setSamplingTransition('updating');
  };

  const cancelSamplingTransition = () => {
    if (samplingTransition === 'updating' && policiesBeforeUpdateRef.current) {
      const previous = clonePolicies(policiesBeforeUpdateRef.current);
      setPolicies(previous);
      setAppliedPolicies(previous);
      policiesBeforeUpdateRef.current = null;
    }
    pendingEnableRef.current = null;
    setSamplingTransition(null);
  };

  const startEnabledPolicyApply = (nextPolicies: SamplingPolicy[]) => {
    if (samplingTransition !== 'updating') {
      policiesBeforeUpdateRef.current = clonePolicies(appliedPolicies);
    }
    pendingEnableRef.current = {
      signature: policiesSignature(nextPolicies),
      policyCount: enabledPolicyCount(nextPolicies),
    };
    setSamplingTransition('updating');
  };

  const applyEdits = () => {
    const nextPolicies = clonePolicies(policies);
    if (toggleVariant) {
      if (nextPolicies.length > 0 && !samplingEnabled && samplingTransition !== 'enabling') {
        setSuggestEnable(true);
        return;
      }
      commitPolicyDraft(nextPolicies);
      if (nextPolicies.length === 0) {
        setSamplingEnabled(false);
        setDraftSamplingEnabled(false);
        setAppliedImpact(null);
        setSamplingTransition(null);
        pendingEnableRef.current = null;
        setEditing(true);
        return;
      }
      setEditing(false);
      if (samplingEnabled) {
        startEnabledPolicyApply(nextPolicies);
        return;
      }
      return;
    }
    if (nextPolicies.length > 0 && draftSamplingEnabled !== samplingEnabled) {
      if (draftSamplingEnabled) {
        applyEditsAndEnable();
        return;
      }
      setConfirmAction('disable');
      return;
    }
    if (nextPolicies.length > 0 && !samplingEnabled) {
      setSuggestEnable(true);
      return;
    }
    commitPolicyDraft(nextPolicies);
    if (nextPolicies.length === 0) {
      setSamplingEnabled(false);
      setDraftSamplingEnabled(false);
      setAppliedImpact(null);
      setEditing(true);
      return;
    }
    setDraftSamplingEnabled(samplingEnabled);
    setEditing(false);
    if (samplingEnabled) {
      startEnabledPolicyApply(nextPolicies);
    }
  };

  const applyEditsAndEnable = () => {
    const nextPolicies = clonePolicies(policies);
    if (nextPolicies.length === 0) {
      return;
    }
    commitPolicyDraft(nextPolicies);
    setDraftSamplingEnabled(true);
    setEditing(false);
    if (samplingEnabled) {
      startEnabledPolicyApply(nextPolicies);
      return;
    }
    pendingEnableRef.current = {
      signature: policiesSignature(nextPolicies),
      policyCount: enabledPolicyCount(nextPolicies),
    };
    setSamplingTransition('enabling');
  };

  const applyWithoutEnabling = () => {
    const nextPolicies = clonePolicies(policies);
    commitPolicyDraft(nextPolicies);
    setSuggestEnable(false);
    setDraftSamplingEnabled(false);
    setEditing(nextPolicies.length === 0);
  };

  const confirmSuggestEnable = () => {
    setSuggestEnable(false);
    applyEditsAndEnable();
  };

  const cancelEdits = () => {
    const snapshot = clonePolicies(appliedPolicies);
    setPolicies(snapshot);
    setDraftSamplingEnabled(samplingEnabled);
    setPolicyFlyout(null);
    setPolicyPendingDelete(null);
    setEditing(snapshot.length === 0);
  };

  const useRecommendedPolicies = () => {
    setPolicies(clonePolicies(RECOMMENDED_POLICIES));
    if (policyEditVariant) {
      setDraftSamplingEnabled(samplingEnabled);
      setEditing(true);
    }
  };

  let scenario: SamplingScenario = 'policies';
  if (policies.length === 0) {
    scenario = 'empty';
  } else if (samplingOn) {
    scenario = 'active';
  }

  const savePolicy = (policy: SamplingPolicy) => {
    const nextPolicies = policies.some((item) => item.id === policy.id)
      ? policies.map((item) => (item.id === policy.id ? policy : item))
      : [...policies, policy];
    setPolicies(nextPolicies);
    noteCurrentLivePolicyChange(nextPolicies);
    setPolicyFlyout(null);
    if (policyEditVariant && policies.length === 0) {
      setEditing(true);
      return;
    }
    if (policyEditVariant && !editing) {
      setDraftSamplingEnabled(samplingEnabled);
      setEditing(true);
    }
  };

  const applyAiChange = (change: AiSamplingChange) => {
    const nextPolicies = clonePolicies(change.policies ?? policies);
    if (variant === 'current') {
      applyAiOnCurrent(nextPolicies, change);
      return;
    }
    if (!change.apply) {
      applyAiDraft(nextPolicies, change);
      return;
    }
    applyAiCommit(nextPolicies, change.samplingEnabled);
  };

  const applyAiOnCurrent = (nextPolicies: SamplingPolicy[], change: AiSamplingChange) => {
    if (change.policies) {
      setPolicies(nextPolicies);
    }
    if (change.samplingEnabled === true) {
      if (nextPolicies.length === 0) {
        return;
      }
      if (samplingEnabled) {
        if (change.policies) {
          noteCurrentLivePolicyChange(nextPolicies);
        }
        return;
      }
      setAppliedPolicies(nextPolicies);
      setPolicyFlyout(null);
      setPolicyPendingDelete(null);
      pendingEnableRef.current = {
        signature: policiesSignature(nextPolicies),
        policyCount: enabledPolicyCount(nextPolicies),
      };
      setSamplingTransition('enabling');
      return;
    }
    if (change.samplingEnabled === false) {
      if (change.policies) {
        setAppliedPolicies(nextPolicies);
      }
      if (!samplingEnabled) {
        return;
      }
      pendingEnableRef.current = null;
      setSamplingTransition('disabling');
      return;
    }
    if (change.policies) {
      noteCurrentLivePolicyChange(nextPolicies);
    }
  };

  const applyAiDraft = (nextPolicies: SamplingPolicy[], change: AiSamplingChange) => {
    if (toggleVariant && change.samplingEnabled !== undefined) {
      const toCommit = clonePolicies(change.policies ?? policies);
      if (change.policies || policiesSignature(policies) !== policiesSignature(appliedPolicies)) {
        setPolicies(toCommit);
        setAppliedPolicies(toCommit);
        setPolicyFlyout(null);
        setPolicyPendingDelete(null);
        setEditing(toCommit.length === 0);
      }
      if (change.samplingEnabled) {
        if (toCommit.length === 0) {
          return;
        }
        const signature = policiesSignature(toCommit);
        if (samplingEnabled) {
          if (appliedImpact?.signature === signature) {
            return;
          }
          if (samplingTransition !== 'updating') {
            policiesBeforeUpdateRef.current = clonePolicies(appliedPolicies);
          }
          pendingEnableRef.current = {
            signature,
            policyCount: enabledPolicyCount(toCommit),
          };
          setSamplingTransition('updating');
          return;
        }
        pendingEnableRef.current = {
          signature,
          policyCount: enabledPolicyCount(toCommit),
        };
        setSamplingTransition('enabling');
        return;
      }
      if (!samplingEnabled) {
        return;
      }
      pendingEnableRef.current = null;
      setSamplingTransition('disabling');
      return;
    }

    if (change.policies) {
      setPolicies(nextPolicies);
    }
    if (change.samplingEnabled !== undefined) {
      setDraftSamplingEnabled(change.samplingEnabled);
    }
    if (policyEditVariant && (change.policies || change.samplingEnabled !== undefined)) {
      if (change.samplingEnabled === undefined) {
        setDraftSamplingEnabled(samplingEnabled);
      }
      setEditing(true);
    }
  };

  const applyAiCommit = (nextPolicies: SamplingPolicy[], samplingChoice: boolean | undefined) => {
    const switchDraft = (editVariant && editing) || footerOnChange;
    const intendedOn = samplingChoice ?? (switchDraft ? draftSamplingEnabled : samplingEnabled);

    if (
      samplingChoice === undefined &&
      nextPolicies.length > 0 &&
      !samplingEnabled &&
      !intendedOn
    ) {
      setPolicies(nextPolicies);
      if (policyEditVariant) {
        setEditing(true);
      }
      setSuggestEnable(true);
      return;
    }

    if (samplingChoice === false && !samplingEnabled) {
      const saved = clonePolicies(nextPolicies);
      setPolicies(saved);
      setAppliedPolicies(saved);
      setPolicyFlyout(null);
      setPolicyPendingDelete(null);
      setDraftSamplingEnabled(false);
      setSuggestEnable(false);
      setEditing(policyEditVariant && saved.length === 0);
      if (saved.length === 0) {
        setAppliedImpact(null);
      }
      return;
    }

    const saved = clonePolicies(nextPolicies);
    const turnOn = intendedOn && saved.length > 0;
    setPolicies(saved);
    setAppliedPolicies(saved);
    setPolicyFlyout(null);
    setPolicyPendingDelete(null);
    setSuggestEnable(false);
    setConfirmAction(null);
    setDraftSamplingEnabled(turnOn);
    setEditing(policyEditVariant && saved.length === 0);

    if (!turnOn) {
      if (samplingEnabled) {
        pendingEnableRef.current = null;
        policiesBeforeUpdateRef.current = null;
        setSamplingTransition('disabling');
        return;
      }
      setSamplingEnabled(false);
      setAppliedImpact(null);
      setSamplingTransition(null);
      pendingEnableRef.current = null;
      return;
    }

    const signature = policiesSignature(saved);
    if (samplingEnabled && appliedImpact?.signature === signature) {
      setSamplingTransition(null);
      pendingEnableRef.current = null;
      return;
    }
    if (samplingEnabled) {
      if (samplingTransition !== 'updating') {
        policiesBeforeUpdateRef.current = clonePolicies(appliedPolicies);
      }
      pendingEnableRef.current = {
        signature,
        policyCount: enabledPolicyCount(saved),
      };
      setSamplingTransition('updating');
      return;
    }
    pendingEnableRef.current = {
      signature,
      policyCount: enabledPolicyCount(saved),
    };
    setSamplingTransition('enabling');
  };

  useTailSamplingAiAgent({
    active: useAi,
    open: aiOpen,
    policies,
    samplingOn,
    samplingSwitchOn:
      footerOnChange || (editVariant && inEditMode) ? draftSamplingEnabled : samplingEnabled,
    hasUnsavedChanges: variant === 'current' ? false : draftChanged,
    waitsToApply: variant !== 'current',
    onOpenChange: setAiOpen,
    onChange: applyAiChange,
  });

  const setPolicyEnabled = (policy: SamplingPolicy, enabled: boolean) => {
    const nextPolicies = policies.map((item) =>
      item.id === policy.id ? { ...item, enabled } : item
    );
    setPolicies(nextPolicies);
    noteCurrentLivePolicyChange(nextPolicies);
  };

  return (
    <div
      css={
        showEditFooter
          ? css`
              padding-bottom: 80px;
            `
          : undefined
      }
    >
      <EuiFlexGroup
        alignItems="flexStart"
        justifyContent="spaceBetween"
        gutterSize="xl"
        responsive={false}
      >
        <EuiFlexItem>
          <EuiFlexGroup
            alignItems="center"
            justifyContent="spaceBetween"
            gutterSize="m"
            responsive={false}
          >
            <EuiFlexItem grow={false}>
              <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiTitle size="s">
                    <h2>
                      {i18n.translate('xpack.apm.settings.tailBasedSampling.title', {
                        defaultMessage: 'Tail-based sampling',
                      })}
                    </h2>
                  </EuiTitle>
                </EuiFlexItem>
                {step === 'setup' &&
                  (toggleVariant || footerOnChange || !inEditMode || policies.length === 0) && (
                    <EuiFlexItem grow={false}>
                      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                        <EuiFlexItem grow={false}>
                          <SamplingStatus
                            policyCount={livePolicyCount}
                            samplingEnabled={samplingOn}
                            transition={samplingTransition}
                            unsaved={footerOnChange && draftChanged}
                          />
                        </EuiFlexItem>
                        {(editVariant ||
                          footerOnChange ||
                          (variant === 'current' && samplingTransition === 'updating')) &&
                          samplingTransition !== null && (
                            <EuiFlexItem grow={false}>
                              <TransitionCancelLink onCancel={cancelSamplingTransition} />
                            </EuiFlexItem>
                          )}
                      </EuiFlexGroup>
                    </EuiFlexItem>
                  )}
                {editVariant && inEditMode && policies.length > 0 && (
                  <EuiFlexItem grow={false}>
                    <EuiBadge color="primary" data-test-subj="apmTailBasedSamplingEditingBadge">
                      {i18n.translate('xpack.apm.settings.tailBasedSampling.status.editingBadge', {
                        defaultMessage: 'Editing',
                      })}
                    </EuiBadge>
                  </EuiFlexItem>
                )}
              </EuiFlexGroup>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
                {editVariant &&
                  !inEditMode &&
                  policies.length > 0 &&
                  samplingTransition === null && (
                    <EuiFlexItem grow={false}>
                      <EuiButton
                        data-test-subj="apmTailBasedSamplingEditButton"
                        iconType="pencil"
                        onClick={startEditing}
                      >
                        {i18n.translate(
                          'xpack.apm.settings.tailBasedSampling.editMode.editSamplingButton',
                          {
                            defaultMessage: 'Edit sampling',
                          }
                        )}
                      </EuiButton>
                    </EuiFlexItem>
                  )}
                {toggleVariant && (
                  <EuiFlexItem grow={false}>
                    <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
                      {samplingTransition !== null && (
                        <EuiFlexItem grow={false}>
                          <TransitionCancelLink onCancel={cancelSamplingTransition} />
                        </EuiFlexItem>
                      )}
                      <EuiFlexItem grow={false}>
                        <EnableSamplingSwitch
                          checked={samplingSwitchChecked}
                          disabled={samplingSwitchDisabled}
                          tooltip={samplingSwitchTooltip}
                          onChange={(checked) => setConfirmAction(checked ? 'enable' : 'disable')}
                        />
                      </EuiFlexItem>
                    </EuiFlexGroup>
                  </EuiFlexItem>
                )}
                {showEditFooter && !toggleVariant && !footerOnChange && (
                  <EuiFlexItem grow={false}>
                    <EuiButton
                      data-test-subj="apmTailBasedSamplingApplyButtonHeader"
                      fill
                      disabled={!draftChanged}
                      onClick={applyEdits}
                    >
                      {i18n.translate('xpack.apm.settings.tailBasedSampling.editMode.applyButton', {
                        defaultMessage: 'Apply changes',
                      })}
                    </EuiButton>
                  </EuiFlexItem>
                )}
                {variant === 'current' && samplingOn && (
                  <EuiFlexItem grow={false}>
                    <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                      {samplingTransition === 'disabling' && (
                        <EuiFlexItem grow={false}>
                          <TransitionCancelLink onCancel={cancelSamplingTransition} />
                        </EuiFlexItem>
                      )}
                      <EuiFlexItem grow={false}>
                        <EuiButton
                          color="danger"
                          data-test-subj="apmTailBasedSamplingDisableButton"
                          disabled={samplingTransition !== null}
                          isLoading={samplingTransition === 'disabling'}
                          onClick={() => setConfirmAction('disable')}
                        >
                          {i18n.translate('xpack.apm.settings.tailBasedSampling.disableButton', {
                            defaultMessage: 'Disable sampling',
                          })}
                        </EuiButton>
                      </EuiFlexItem>
                    </EuiFlexGroup>
                  </EuiFlexItem>
                )}
                {variant === 'current' && showFooter && (
                  <EuiFlexItem grow={false}>
                    <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
                      {samplingTransition !== 'enabling' && (
                        <EuiFlexItem grow={false}>
                          <EuiText
                            size="s"
                            color="subdued"
                            css={css`
                              text-align: right;
                              p {
                                margin-block-end: 0;
                              }
                            `}
                          >
                            <p>
                              {policies.length === 0 ? (
                                <FormattedMessage
                                  id="xpack.apm.settings.tailBasedSampling.footerEmpty"
                                  defaultMessage="Add a policy, then {enableSampling} to start dropping traces."
                                  values={{
                                    enableSampling: (
                                      <strong>
                                        {i18n.translate(
                                          'xpack.apm.settings.tailBasedSampling.enableButton',
                                          {
                                            defaultMessage: 'Enable sampling',
                                          }
                                        )}
                                      </strong>
                                    ),
                                  }}
                                />
                              ) : (
                                <FormattedMessage
                                  id="xpack.apm.settings.tailBasedSampling.footerReady"
                                  defaultMessage="Sampling won't go live until you {enableSampling}"
                                  values={{
                                    enableSampling: (
                                      <strong>
                                        {i18n.translate(
                                          'xpack.apm.settings.tailBasedSampling.enableButton',
                                          {
                                            defaultMessage: 'Enable sampling',
                                          }
                                        )}
                                      </strong>
                                    ),
                                  }}
                                />
                              )}
                            </p>
                          </EuiText>
                        </EuiFlexItem>
                      )}
                      {samplingTransition === 'enabling' && (
                        <EuiFlexItem grow={false}>
                          <TransitionCancelLink onCancel={cancelSamplingTransition} />
                        </EuiFlexItem>
                      )}
                      <EuiFlexItem grow={false}>
                        <EuiToolTip
                          content={
                            policies.length === 0
                              ? i18n.translate(
                                  'xpack.apm.settings.tailBasedSampling.enableButtonDisabled',
                                  {
                                    defaultMessage:
                                      'You need to add at least one policy to enable sampling.',
                                  }
                                )
                              : undefined
                          }
                        >
                          <span>
                            <EuiButton
                              data-test-subj="apmTailBasedSamplingEnableButton"
                              fill
                              disabled={policies.length === 0 || samplingTransition !== null}
                              isLoading={samplingTransition === 'enabling'}
                              onClick={() => setConfirmAction('enable')}
                            >
                              {i18n.translate('xpack.apm.settings.tailBasedSampling.enableButton', {
                                defaultMessage: 'Enable sampling',
                              })}
                            </EuiButton>
                          </span>
                        </EuiToolTip>
                      </EuiFlexItem>
                    </EuiFlexGroup>
                  </EuiFlexItem>
                )}
                {useAi && (
                  <EuiFlexItem grow={false}>
                    <EuiButton
                      data-test-subj="apmTailBasedSamplingAiButton"
                      iconType="sparkles"
                      fill={aiOpen}
                      onClick={() => setAiOpen((open) => !open)}
                    >
                      {i18n.translate('xpack.apm.settings.tailBasedSampling.aiAgent.button', {
                        defaultMessage: 'Manage sampling with AI',
                      })}
                    </EuiButton>
                  </EuiFlexItem>
                )}
              </EuiFlexGroup>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>

      {step === 'setup' && (
        <>
          <EuiFlexGroup direction="column" gutterSize="none">
            <EuiFlexItem grow={false}>
              <EuiSpacer size="l" />
              {monitoringLayout === 'tabs' && policies.length > 0 && (
                <>
                  <MonitoringTabBar
                    selected={monitoringTab}
                    onSelect={setMonitoringTab}
                    rangeFrom={monitoringFrom}
                    rangeTo={monitoringTo}
                    onTimeChange={(start, end) => {
                      setMonitoringFrom(start);
                      setMonitoringTo(end);
                    }}
                    onRefresh={() => setMonitoringRefreshedAt(Date.now())}
                    showRange={monitoringTab === 'monitoring' && samplingOn}
                  />
                  <EuiSpacer size="l" />
                </>
              )}
              {showPoliciesPane && ((editVariant && editing) || footerOnChange) && (
                <>
                  <EnableSamplingSwitch
                    checked={samplingSwitchChecked}
                    disabled={samplingSwitchDisabled}
                    tooltip={samplingSwitchTooltip}
                    onChange={setDraftSamplingEnabled}
                  />
                  <EuiSpacer size="l" />
                </>
              )}
              {showPoliciesPane && (
                <EuiFlexGroup
                  alignItems="center"
                  justifyContent="spaceBetween"
                  gutterSize="m"
                  responsive={false}
                >
                  <EuiFlexItem grow={false}>
                    <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
                      <EuiFlexItem grow={false}>
                        <EuiTitle size="xs">
                          <h3>
                            <PoliciesHeading
                              policies={policies}
                              samplingOn={samplingOn}
                              editing={inEditMode}
                            />
                          </h3>
                        </EuiTitle>
                      </EuiFlexItem>
                      {toggleVariant && inEditMode && policies.length > 0 && (
                        <EuiFlexItem grow={false}>
                          <EuiBadge
                            color="primary"
                            data-test-subj="apmTailBasedSamplingEditingBadge"
                          >
                            {i18n.translate(
                              'xpack.apm.settings.tailBasedSampling.status.editingBadge',
                              {
                                defaultMessage: 'Editing',
                              }
                            )}
                          </EuiBadge>
                        </EuiFlexItem>
                      )}
                      {policies.length > 0 && (
                        <EuiFlexItem grow={false}>
                          <EuiIconTip
                            content={
                              samplingOn
                                ? i18n.translate(
                                    'xpack.apm.settings.tailBasedSampling.policiesTipActive',
                                    {
                                      defaultMessage:
                                        'These policies are applied to new traces. A trace is kept if any of the keep policies matches. A trace that matches a drop policy is not kept, even if a keep policy also matches.',
                                    }
                                  )
                                : i18n.translate(
                                    'xpack.apm.settings.tailBasedSampling.policiesTip',
                                    {
                                      defaultMessage:
                                        'Policies stay inactive until you enable sampling.',
                                    }
                                  )
                            }
                            position="right"
                          />
                        </EuiFlexItem>
                      )}
                    </EuiFlexGroup>
                  </EuiFlexItem>
                  {policies.length > 0 && (
                    <EuiFlexItem grow={false}>
                      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                        {toggleVariant &&
                          inEditMode &&
                          (appliedPolicies.length > 0 || draftChanged) && (
                            <EuiFlexItem grow={false}>
                              <EuiButton
                                data-test-subj="apmTailBasedSamplingCancelButton"
                                color="text"
                                size="s"
                                onClick={cancelEdits}
                              >
                                {i18n.translate(
                                  'xpack.apm.settings.tailBasedSampling.editMode.cancelButton',
                                  {
                                    defaultMessage: 'Cancel',
                                  }
                                )}
                              </EuiButton>
                            </EuiFlexItem>
                          )}
                        {toggleVariant && inEditMode && (
                          <EuiFlexItem grow={false}>
                            <EuiButton
                              data-test-subj="apmTailBasedSamplingApplyButton"
                              fill
                              size="s"
                              disabled={!draftChanged}
                              onClick={applyEdits}
                            >
                              {i18n.translate(
                                'xpack.apm.settings.tailBasedSampling.editMode.applyButton',
                                {
                                  defaultMessage: 'Apply changes',
                                }
                              )}
                            </EuiButton>
                          </EuiFlexItem>
                        )}
                        {toggleVariant && !inEditMode && samplingTransition === null && (
                          <EuiFlexItem grow={false}>
                            <EuiButton
                              data-test-subj="apmTailBasedSamplingEditPoliciesButton"
                              iconType="pencil"
                              size="s"
                              onClick={startEditing}
                            >
                              {i18n.translate(
                                'xpack.apm.settings.tailBasedSampling.toggleUpfront.editPoliciesButton',
                                {
                                  defaultMessage: 'Edit policies',
                                }
                              )}
                            </EuiButton>
                          </EuiFlexItem>
                        )}
                        <EuiFlexItem grow={false}>
                          <PolicyViewSwitch
                            policyView={policyView}
                            onPolicyViewChange={setPolicyView}
                          />
                        </EuiFlexItem>
                      </EuiFlexGroup>
                    </EuiFlexItem>
                  )}
                </EuiFlexGroup>
              )}
            </EuiFlexItem>

            <EuiFlexItem>
              {showPoliciesPane && policies.length === 0 ? (
                <EmptyPolicies
                  onUseRecommended={useRecommendedPolicies}
                  onAddCustom={openAddPolicy}
                />
              ) : showPoliciesPane && policyView === 'yaml' ? (
                <>
                  <PolicyYaml
                    policies={policies}
                    onChange={setPolicies}
                    readOnly={
                      (policyEditVariant && !inEditMode) ||
                      policiesLocked ||
                      (footerOnChange && samplingTransition !== null)
                    }
                  />
                  <EuiSpacer size="m" />
                  <EstimatedImpact
                    samplingEnabled={samplingOn}
                    policyCount={enabledPolicyCount(policies)}
                    chartPolicyCount={inEditMode ? enabledPolicyCount(policies) : chartPolicyCount}
                    impactStale={inEditMode || samplingTransition !== null ? false : impactStale}
                    preview={inEditMode}
                    summary={monitoringLayout === 'tabs'}
                    livePolicies={livePolicies}
                    onDismissImpactLag={() => setDismissedImpactKey(impactKey)}
                  />
                </>
              ) : showPoliciesPane ? (
                <>
                  <PolicyList
                    policies={policies}
                    readOnly={policyEditVariant && !inEditMode && samplingTransition === null}
                    actionsDisabled={rowActionsDisabled}
                    actionsDisabledTooltip={rowActionsDisabledTooltip}
                    onAddCustom={openAddPolicy}
                    onEdit={(policy) => setPolicyFlyout(policy)}
                    onRemove={(policy) => setPolicyPendingDelete(policy)}
                    onEnabledChange={(policy, enabled) => setPolicyEnabled(policy, enabled)}
                  />
                  <EuiSpacer size="l" />
                  <EstimatedImpact
                    samplingEnabled={samplingOn}
                    policyCount={enabledPolicyCount(policies)}
                    chartPolicyCount={inEditMode ? enabledPolicyCount(policies) : chartPolicyCount}
                    impactStale={inEditMode || samplingTransition !== null ? false : impactStale}
                    preview={inEditMode}
                    summary={monitoringLayout === 'tabs'}
                    livePolicies={livePolicies}
                    onDismissImpactLag={() => setDismissedImpactKey(impactKey)}
                  />
                </>
              ) : (
                <MonitoringDashboard
                  samplingOn={samplingOn}
                  policies={livePolicies}
                  rangeFrom={monitoringFrom}
                  rangeTo={monitoringTo}
                  refreshedAt={monitoringRefreshedAt}
                  impactStale={impactStale}
                  estimatePercent={keptPercent(enabledPolicyCount(livePolicies))}
                  onDismissImpactLag={() => setDismissedImpactKey(impactKey)}
                />
              )}
            </EuiFlexItem>
          </EuiFlexGroup>
        </>
      )}
      {policyFlyout && (
        <AddPolicyFlyout
          policy={policyFlyout === 'new' ? undefined : policyFlyout}
          estimatedKeptPercent={keptPercent(
            policyFlyout === 'new' ? enabledPolicyCount(policies) + 1 : enabledPolicyCount(policies)
          )}
          goesLive={variant === 'current' && samplingOn}
          onClose={() => setPolicyFlyout(null)}
          onSubmit={savePolicy}
        />
      )}
      {suggestEnable && (
        <EuiConfirmModal
          aria-labelledby="apmTailBasedSamplingSuggestEnableTitle"
          title={i18n.translate('xpack.apm.settings.tailBasedSampling.suggestEnable.title', {
            defaultMessage: 'Enable sampling?',
          })}
          titleProps={{ id: 'apmTailBasedSamplingSuggestEnableTitle' }}
          onCancel={applyWithoutEnabling}
          onConfirm={confirmSuggestEnable}
          cancelButtonText={i18n.translate(
            'xpack.apm.settings.tailBasedSampling.suggestEnable.notNow',
            { defaultMessage: 'Not now' }
          )}
          confirmButtonText={i18n.translate(
            'xpack.apm.settings.tailBasedSampling.suggestEnable.confirm',
            { defaultMessage: 'Enable sampling' }
          )}
          defaultFocusedButton="confirm"
          data-test-subj="apmTailBasedSamplingSuggestEnableModal"
        >
          <p>
            {i18n.translate('xpack.apm.settings.tailBasedSampling.suggestEnable.body', {
              defaultMessage:
                'Your changes will be saved with sampling off. Enable sampling to start applying these policies to new traces.',
            })}
          </p>
        </EuiConfirmModal>
      )}
      {confirmAction && (
        <SamplingConfirmModal
          action={confirmAction}
          policyCount={enabledPolicyCount(policies)}
          onCancel={() => setConfirmAction(null)}
          onConfirm={confirmSamplingChange}
        />
      )}
      {policyPendingDelete && (
        <DeletePolicyModal
          policyName={policyPendingDelete.name}
          estimatedKeptPercent={keptPercent(
            enabledPolicyCount(policies.filter((policy) => policy.id !== policyPendingDelete.id))
          )}
          disablesSampling={policies.length === 1}
          goesLive={variant === 'current' && samplingOn}
          onCancel={() => setPolicyPendingDelete(null)}
          onConfirm={() => {
            const id = policyPendingDelete.id;
            const turningOff = policies.length === 1;
            if (turningOff) {
              setPolicies([]);
              setAppliedPolicies([]);
              setSamplingEnabled(false);
              setDraftSamplingEnabled(false);
              setAppliedImpact(null);
              setSamplingTransition(null);
              pendingEnableRef.current = null;
              setPolicyFlyout(null);
              setPolicyPendingDelete(null);
              setEditing(policyEditVariant);
              return;
            }
            const nextPolicies = policies.filter((policy) => policy.id !== id);
            setPolicies(nextPolicies);
            noteCurrentLivePolicyChange(nextPolicies);
            setPolicyPendingDelete(null);
          }}
        />
      )}
      {showEditFooter && (
        <EuiBottomBar paddingSize="s" data-test-subj="apmTailBasedSamplingEditBar">
          <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" gutterSize="m">
            <EuiFlexItem grow={false}>
              <EuiText
                size="s"
                color="subdued"
                css={css`
                  p {
                    margin-block-end: 0;
                  }
                `}
              >
                <p>
                  {i18n.translate('xpack.apm.settings.tailBasedSampling.editMode.estimate', {
                    defaultMessage: 'The estimated share of traces kept will be {percent}%.',
                    values: { percent: keptPercent(enabledPolicyCount(policies)) },
                  })}
                </p>
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
                {(appliedPolicies.length > 0 || draftChanged) && (
                  <EuiFlexItem grow={false}>
                    <EuiButton
                      data-test-subj="apmTailBasedSamplingCancelButton"
                      color="text"
                      disabled={footerApplying}
                      onClick={cancelEdits}
                    >
                      {i18n.translate(
                        'xpack.apm.settings.tailBasedSampling.editMode.cancelButton',
                        {
                          defaultMessage: 'Cancel',
                        }
                      )}
                    </EuiButton>
                  </EuiFlexItem>
                )}
                <EuiFlexItem grow={false}>
                  <EuiButton
                    data-test-subj="apmTailBasedSamplingApplyButton"
                    fill
                    isLoading={footerApplying}
                    disabled={!draftChanged && !footerApplying}
                    onClick={applyEdits}
                  >
                    {i18n.translate('xpack.apm.settings.tailBasedSampling.editMode.applyButton', {
                      defaultMessage: 'Apply changes',
                    })}
                  </EuiButton>
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiBottomBar>
      )}
      <PrototypeSwitcher
        scenario={scenario}
        onScenarioChange={applyScenario}
        variant={variant}
        onVariantChange={changeVariant}
        monitoringLayout={monitoringLayout}
        onMonitoringLayoutChange={setMonitoringLayout}
        aiEnabled={useAi}
        onAiEnabledChange={(enabled) => {
          setUseAi(enabled);
          if (!enabled) {
            setAiOpen(false);
          }
        }}
        aboveFooter={showEditFooter}
      />
    </div>
  );
}

const headingWarningButtonStyles = css`
  vertical-align: text-bottom;
`;

function PoliciesHeading({
  policies,
  samplingOn,
  editing,
}: {
  policies: SamplingPolicy[];
  samplingOn: boolean;
  editing: boolean;
}) {
  const policyCount = policies.length;
  const warnedPolicies = policies.filter(
    (policy): policy is SamplingPolicy & { warning: NonNullable<SamplingPolicy['warning']> } =>
      policy.warning !== undefined
  );

  if (policyCount === 0) {
    return i18n.translate('xpack.apm.settings.tailBasedSampling.policiesEmptyTitle', {
      defaultMessage: 'Sampling policies (0)',
    });
  }
  if (editing) {
    if (warnedPolicies.length === 0) {
      return i18n.translate('xpack.apm.settings.tailBasedSampling.policiesTitleEditing', {
        defaultMessage: 'Sampling policies ({count})',
        values: { count: policyCount },
      });
    }
    return (
      <FormattedMessage
        id="xpack.apm.settings.tailBasedSampling.policiesTitleEditingWarning"
        defaultMessage="Sampling policies ({count}, {warnings})"
        values={{
          count: policyCount,
          warnings: <PoliciesHeadingWarning policies={warnedPolicies} />,
        }}
      />
    );
  }
  if (warnedPolicies.length === 0) {
    return samplingOn
      ? i18n.translate('xpack.apm.settings.tailBasedSampling.policiesTitleActive', {
          defaultMessage:
            'Sampling policies ({count} {count, plural, one {active} other {active}})',
          values: { count: policyCount },
        })
      : i18n.translate('xpack.apm.settings.tailBasedSampling.policiesTitle', {
          defaultMessage:
            'Sampling policies ({count} {count, plural, one {inactive} other {inactive}})',
          values: { count: policyCount },
        });
  }
  const warnings = <PoliciesHeadingWarning policies={warnedPolicies} />;
  return samplingOn ? (
    <FormattedMessage
      id="xpack.apm.settings.tailBasedSampling.policiesTitleActiveWarning"
      defaultMessage="Sampling policies ({count} active, {warnings})"
      values={{ count: policyCount, warnings }}
    />
  ) : (
    <FormattedMessage
      id="xpack.apm.settings.tailBasedSampling.policiesTitleInactiveWarning"
      defaultMessage="Sampling policies ({count} inactive, {warnings})"
      values={{ count: policyCount, warnings }}
    />
  );
}

function PoliciesHeadingWarning({
  policies,
}: {
  policies: Array<SamplingPolicy & { warning: NonNullable<SamplingPolicy['warning']> }>;
}) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      {i18n.translate('xpack.apm.settings.tailBasedSampling.policiesTitleWarningCount', {
        defaultMessage: '{count} {count, plural, one {warning} other {warnings}}',
        values: { count: policies.length },
      })}{' '}
      <EuiPopover
        button={
          <EuiButtonIcon
            css={headingWarningButtonStyles}
            iconType="warning"
            color="warning"
            iconSize="m"
            aria-label={i18n.translate(
              'xpack.apm.settings.tailBasedSampling.policiesWarning.open',
              {
                defaultMessage: 'Show policy warnings',
              }
            )}
            onClick={() => setIsOpen((open) => !open)}
          />
        }
        isOpen={isOpen}
        closePopover={() => setIsOpen(false)}
        panelPaddingSize="m"
      >
        <EuiText size="s">
          <p>
            {i18n.translate('xpack.apm.settings.tailBasedSampling.policiesWarning.summary', {
              defaultMessage:
                '{count} {count, plural, one {policy has an issue} other {policies have issues}} that may impact your experience',
              values: { count: policies.length },
            })}
          </p>
          <ul>
            {policies.map((policy) => (
              <li key={policy.id}>
                <strong>{policy.name}</strong>
                {`: ${policy.warning.detail}`}
              </li>
            ))}
          </ul>
        </EuiText>
      </EuiPopover>
    </>
  );
}

function PolicyViewSwitch({
  policyView,
  onPolicyViewChange,
}: {
  policyView: PolicyView;
  onPolicyViewChange: (view: PolicyView) => void;
}) {
  return (
    <EuiButtonGroup
      legend={i18n.translate('xpack.apm.settings.tailBasedSampling.view.legend', {
        defaultMessage: 'Policy view',
      })}
      buttonSize="compressed"
      color="text"
      idSelected={policyView}
      onChange={(id) => {
        if (id === 'list' || id === 'yaml') {
          onPolicyViewChange(id);
        }
      }}
      options={[
        {
          id: 'list',
          label: i18n.translate('xpack.apm.settings.tailBasedSampling.view.list', {
            defaultMessage: 'List',
          }),
          iconType: 'listBullet',
        },
        {
          id: 'yaml',
          label: i18n.translate('xpack.apm.settings.tailBasedSampling.view.yaml', {
            defaultMessage: 'Yaml',
          }),
          iconType: 'code',
        },
      ]}
    />
  );
}

function DeletePolicyModal({
  policyName,
  estimatedKeptPercent,
  disablesSampling,
  goesLive = false,
  onCancel,
  onConfirm,
}: {
  policyName: string;
  estimatedKeptPercent: number;
  disablesSampling: boolean;
  goesLive?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const modalTitleId = useGeneratedHtmlId();

  return (
    <EuiConfirmModal
      aria-labelledby={modalTitleId}
      title={i18n.translate('xpack.apm.settings.tailBasedSampling.confirmDelete.title', {
        defaultMessage: 'Delete policy?',
      })}
      titleProps={{ id: modalTitleId }}
      onCancel={onCancel}
      onConfirm={onConfirm}
      cancelButtonText={i18n.translate('xpack.apm.settings.tailBasedSampling.confirm.cancel', {
        defaultMessage: 'Cancel',
      })}
      confirmButtonText={i18n.translate(
        'xpack.apm.settings.tailBasedSampling.confirmDelete.confirm',
        {
          defaultMessage: 'Delete policy',
        }
      )}
      buttonColor="danger"
      defaultFocusedButton="cancel"
    >
      <p>
        {i18n.translate('xpack.apm.settings.tailBasedSampling.confirmDelete.body', {
          defaultMessage:
            "Deleting {name} can't be undone. The estimated share of traces kept will be {percent}.",
          values: { name: policyName, percent: `${estimatedKeptPercent}%` },
        })}
      </p>
      {goesLive && !disablesSampling && (
        <EuiFlexGroup alignItems="flexStart" gutterSize="s" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiIcon type="warning" color="warning" />
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiText size="s">
              <p>
                <strong>
                  {i18n.translate('xpack.apm.settings.tailBasedSampling.confirmDelete.goesLive', {
                    defaultMessage:
                      'Sampling is on. This will go live for new traces as soon as you delete it.',
                  })}
                </strong>
              </p>
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
      )}
      {disablesSampling && (
        <EuiFlexGroup alignItems="flexStart" gutterSize="s" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiIcon type="warning" color="warning" />
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiText size="s">
              <p>
                <strong>
                  {i18n.translate(
                    'xpack.apm.settings.tailBasedSampling.confirmDelete.turnsSamplingOff',
                    {
                      defaultMessage: 'Sampling will be turned off automatically.',
                    }
                  )}
                </strong>
              </p>
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
      )}
    </EuiConfirmModal>
  );
}

function SamplingConfirmModal({
  action,
  policyCount,
  onCancel,
  onConfirm,
}: {
  action: SamplingConfirmAction;
  policyCount: number;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const modalTitleId = useGeneratedHtmlId();
  const enabling = action === 'enable';
  const title = enabling
    ? i18n.translate('xpack.apm.settings.tailBasedSampling.confirmEnable.title', {
        defaultMessage: 'Enable sampling?',
      })
    : i18n.translate('xpack.apm.settings.tailBasedSampling.confirmDisable.title', {
        defaultMessage: 'Disable sampling?',
      });
  const confirmButtonText = enabling
    ? i18n.translate('xpack.apm.settings.tailBasedSampling.confirmEnable.confirm', {
        defaultMessage: 'Enable',
      })
    : i18n.translate('xpack.apm.settings.tailBasedSampling.confirmDisable.confirm', {
        defaultMessage: 'Disable',
      });
  const body = enabling
    ? i18n.translate('xpack.apm.settings.tailBasedSampling.confirmEnable.body', {
        defaultMessage:
          "Sampling based on your {count} {count, plural, one {policy} other {policies}} will keep about {percent} of your newly ingested traces (estimation). The dropped traces can't be recovered.",
        values: { count: policyCount, percent: `${keptPercent(policyCount)}%` },
      })
    : i18n.translate('xpack.apm.settings.tailBasedSampling.confirmDisable.body', {
        defaultMessage:
          'Sampling based on your {count} {count, plural, one {policy} other {policies}} will be disabled. All your traces will be kept again. Your policies are saved.',
        values: { count: policyCount },
      });

  return (
    <EuiConfirmModal
      aria-labelledby={modalTitleId}
      title={title}
      titleProps={{ id: modalTitleId }}
      onCancel={onCancel}
      onConfirm={onConfirm}
      cancelButtonText={i18n.translate('xpack.apm.settings.tailBasedSampling.confirm.cancel', {
        defaultMessage: 'Cancel',
      })}
      confirmButtonText={confirmButtonText}
      defaultFocusedButton="confirm"
    >
      <p>{body}</p>
    </EuiConfirmModal>
  );
}

function EnableSamplingSwitch({
  checked,
  disabled,
  tooltip,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  tooltip: string | undefined;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div
      css={css`
        align-self: flex-start;
        width: fit-content;
      `}
    >
      <EuiToolTip display="inlineBlock" position="top" content={tooltip}>
        <span>
          <EuiSwitch
            data-test-subj="apmTailBasedSamplingEnableSwitch"
            label={i18n.translate('xpack.apm.settings.tailBasedSampling.editMode.samplingSwitch', {
              defaultMessage: 'Enable sampling',
            })}
            checked={checked}
            disabled={disabled}
            onChange={(event) => onChange(event.target.checked)}
          />
        </span>
      </EuiToolTip>
    </div>
  );
}

function TransitionCancelLink({ onCancel }: { onCancel: () => void }) {
  return (
    <EuiText
      size="xs"
      css={css`
        p {
          margin-block-end: 0;
        }
      `}
    >
      <p>
        <EuiLink
          color="primary"
          data-test-subj="apmTailBasedSamplingCancelTransition"
          onClick={onCancel}
        >
          {i18n.translate('xpack.apm.settings.tailBasedSampling.status.cancelTransition', {
            defaultMessage: 'Cancel',
          })}
        </EuiLink>
      </p>
    </EuiText>
  );
}

function SamplingStatus({
  policyCount,
  samplingEnabled,
  transition,
  unsaved = false,
}: {
  policyCount: number;
  samplingEnabled: boolean;
  transition: SamplingTransition | null;
  unsaved?: boolean;
}) {
  if (transition !== null) {
    return (
      <EuiBadge color="default" data-test-subj="apmTailBasedSamplingTransitionBadge">
        <span
          css={css`
            display: inline-flex;
            align-items: center;
            gap: 6px;
          `}
        >
          <EuiLoadingSpinner size="s" />
          {transition === 'enabling'
            ? i18n.translate('xpack.apm.settings.tailBasedSampling.status.enablingBadge', {
                defaultMessage: 'Sampling being enabled...',
              })
            : transition === 'updating'
              ? i18n.translate('xpack.apm.settings.tailBasedSampling.status.updatingBadge', {
                  defaultMessage: 'Sampling being updated...',
                })
              : i18n.translate('xpack.apm.settings.tailBasedSampling.status.disablingBadge', {
                  defaultMessage: 'Sampling being disabled...',
                })}
        </span>
      </EuiBadge>
    );
  }

  if (unsaved) {
    return (
      <EuiBadge color="primary" data-test-subj="apmTailBasedSamplingUnsavedBadge">
        {i18n.translate('xpack.apm.settings.tailBasedSampling.status.unsavedBadge', {
          defaultMessage: 'Editing - Unsaved changes',
        })}
      </EuiBadge>
    );
  }

  return (
    <EuiBadge color={samplingEnabled ? 'success' : 'default'}>
      {samplingEnabled
        ? i18n.translate('xpack.apm.settings.tailBasedSampling.status.activeBadge', {
            defaultMessage:
              'Active - {count} {count, plural, one {policy} other {policies}} applied',
            values: { count: policyCount },
          })
        : i18n.translate('xpack.apm.settings.tailBasedSampling.status.offBadge', {
            defaultMessage: 'Off - all traces kept',
          })}
    </EuiBadge>
  );
}

const yamlEditorStyles = css`
  display: flex;
  flex-direction: column;
`;

function PolicyYaml({
  policies,
  onChange,
  readOnly = false,
}: {
  policies: SamplingPolicy[];
  onChange: (policies: SamplingPolicy[]) => void;
  readOnly?: boolean;
}) {
  const [text, setText] = useState(() => policiesToYaml(policies));
  const serialized = policiesToYaml(policies);
  const [error, setError] = useState<string | undefined>();
  const warnedPolicies = policies.filter((policy) => policy.warning);
  const warningKey = warnedPolicies.map((policy) => policy.id).join('|');
  const [dismissedWarningKey, setDismissedWarningKey] = useState<string | null>(null);
  const showPolicyWarnings = warnedPolicies.length > 0 && dismissedWarningKey !== warningKey;

  useEffect(() => {
    if (readOnly) {
      setText(serialized);
      setError(undefined);
    }
  }, [readOnly, serialized]);

  return (
    <div css={yamlEditorStyles}>
      <EuiSpacer size="m" />
      {showPolicyWarnings && (
        <>
          <EuiCallOut
            color="warning"
            size="s"
            iconType="warning"
            title={i18n.translate('xpack.apm.settings.tailBasedSampling.yaml.warningTitle', {
              defaultMessage:
                '{count} {count, plural, one {policy has an issue} other {policies have issues}} that may impact your experience',
              values: { count: warnedPolicies.length },
            })}
            onDismiss={() => setDismissedWarningKey(warningKey)}
          >
            <ul>
              {warnedPolicies.map((policy) => (
                <li key={policy.id}>
                  <strong>{policy.name}</strong>
                  {`: ${policy.warning?.detail}`}
                </li>
              ))}
            </ul>
          </EuiCallOut>
          <EuiSpacer size="s" />
        </>
      )}
      {error && (
        <>
          <EuiCallOut color="danger" size="s" title={error} iconType="error" />
          <EuiSpacer size="s" />
        </>
      )}
      <EuiPanel color="subdued" hasShadow={false} paddingSize="s">
        <CodeEditor
          languageId="yaml"
          width="100%"
          transparentBackground
          fitToContent={{ minLines: 8, maxLines: 24 }}
          value={text}
          onChange={(value) => {
            if (readOnly) {
              return;
            }
            setText(value);
            try {
              onChange(policiesFromYaml(value, policies));
              setError(undefined);
            } catch (yamlError) {
              setError(yamlError instanceof Error ? yamlError.message : String(yamlError));
            }
          }}
          options={{
            ariaLabel: i18n.translate('xpack.apm.settings.tailBasedSampling.yaml.editor', {
              defaultMessage: 'Sampling policies YAML',
            }),
            wordWrap: 'off',
            tabSize: 2,
            lineNumbers: 'on',
            minimap: { enabled: false },
            readOnly,
          }}
        />
      </EuiPanel>
    </div>
  );
}

function EmptyPolicies({
  onUseRecommended,
  onAddCustom,
}: {
  onUseRecommended: () => void;
  onAddCustom: () => void;
}) {
  return (
    <EuiEmptyPrompt
      title={
        <h2>
          {i18n.translate('xpack.apm.settings.tailBasedSampling.emptyStateTitle', {
            defaultMessage: 'Keep the traces that matter. Drop the rest.',
          })}
        </h2>
      }
      body={
        <>
          <EuiText color="subdued" size="s">
            <p>
              {i18n.translate('xpack.apm.settings.tailBasedSampling.emptyTitle', {
                defaultMessage:
                  "Cut storage cost and noise, and find problems faster. Add sampling policies to define which traces to keep and which to drop. Each trace is judged once it's complete, so the decision is based on what actually happened.",
              })}
            </p>
          </EuiText>
          <EuiSpacer size="l" />
          <SamplingDiagram />
        </>
      }
      actions={
        <EuiFlexGroup
          gutterSize="s"
          responsive={false}
          justifyContent="center"
          alignItems="flexStart"
        >
          <EuiFlexItem
            grow={false}
            css={css`
              align-items: flex-start;
            `}
          >
            <EuiButton
              css={setupButtonStyles}
              data-test-subj="apmTailBasedSamplingRecommendedButton"
              fill
              iconType="plusCircle"
              onClick={onUseRecommended}
            >
              {i18n.translate('xpack.apm.settings.tailBasedSampling.recommendedButton', {
                defaultMessage: 'Use recommended policies',
              })}
            </EuiButton>
            <EuiSpacer size="s" />
            <EuiText
              size="xs"
              color="subdued"
              css={css`
                width: 0;
                min-width: 100%;
              `}
            >
              <p>
                {i18n.translate('xpack.apm.settings.tailBasedSampling.recommendedSummary', {
                  defaultMessage:
                    'Keeps traces with error or over 1s, and a random 10% of the rest.',
                })}
              </p>
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              css={setupButtonStyles}
              data-test-subj="apmTailBasedSamplingCustomButton"
              iconType="plusCircle"
              onClick={onAddCustom}
            >
              {i18n.translate('xpack.apm.settings.tailBasedSampling.customButton', {
                defaultMessage: 'Add custom policy',
              })}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      }
    />
  );
}

function PolicyList({
  policies,
  onAddCustom,
  onEdit,
  onRemove,
  onEnabledChange,
  readOnly = false,
  actionsDisabled = false,
  actionsDisabledTooltip,
}: {
  policies: SamplingPolicy[];
  onAddCustom: () => void;
  onEdit: (policy: SamplingPolicy) => void;
  onRemove: (policy: SamplingPolicy) => void;
  onEnabledChange: (policy: SamplingPolicy, enabled: boolean) => void;
  readOnly?: boolean;
  actionsDisabled?: boolean;
  actionsDisabledTooltip?: string;
}) {
  const addPolicyButton = (
    <EuiButton
      css={setupButtonStyles}
      data-test-subj="apmTailBasedSamplingAddPolicyButton"
      color="primary"
      fill={false}
      iconType="plusCircle"
      disabled={actionsDisabled}
      onClick={onAddCustom}
    >
      {i18n.translate('xpack.apm.settings.tailBasedSampling.addPolicyButton', {
        defaultMessage: 'Add custom policy',
      })}
    </EuiButton>
  );

  return (
    <>
      <EuiSpacer size="m" />
      {policies.map((policy) => (
        <Fragment key={policy.id}>
          <PolicyRow
            policy={policy}
            readOnly={readOnly}
            actionsDisabled={actionsDisabled}
            actionsDisabledTooltip={actionsDisabledTooltip}
            onEdit={() => onEdit(policy)}
            onRemove={() => onRemove(policy)}
            onEnabledChange={(enabled) => onEnabledChange(policy, enabled)}
          />
          <EuiSpacer size="s" />
        </Fragment>
      ))}
      {!readOnly &&
        (actionsDisabled ? (
          <EuiToolTip content={actionsDisabledTooltip}>
            <span css={setupButtonStyles}>{addPolicyButton}</span>
          </EuiToolTip>
        ) : (
          addPolicyButton
        ))}
    </>
  );
}

function PolicyWarningPopover({
  name,
  warning,
}: {
  name: string;
  warning: NonNullable<SamplingPolicy['warning']>;
}) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <EuiPopover
      button={
        <EuiButtonIcon
          iconType="warning"
          color="warning"
          aria-label={i18n.translate('xpack.apm.settings.tailBasedSampling.policyWarning.open', {
            defaultMessage: 'Warning for {name}',
            values: { name },
          })}
          onClick={() => setIsOpen((open) => !open)}
        />
      }
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="m"
    >
      <EuiText size="s">
        <p>
          {i18n.translate('xpack.apm.settings.tailBasedSampling.policyWarning.summary', {
            defaultMessage:
              '{count} {count, plural, one {problem} other {problems}} with this policy may impact your experience:',
            values: { count: warning.problemCount },
          })}
        </p>
        <ul>
          <li>{warning.detail}</li>
        </ul>
      </EuiText>
    </EuiPopover>
  );
}

function PolicyRow({
  policy,
  onEdit,
  onRemove,
  onEnabledChange,
  readOnly = false,
  actionsDisabled = false,
  actionsDisabledTooltip,
}: {
  policy: SamplingPolicy;
  onEdit: () => void;
  onRemove: () => void;
  onEnabledChange: (enabled: boolean) => void;
  readOnly?: boolean;
  actionsDisabled?: boolean;
  actionsDisabledTooltip?: string;
}) {
  const policyEnabled = policy.enabled !== false;
  const switchDisabled = readOnly || actionsDisabled;
  return (
    <EuiPanel paddingSize="m" hasBorder hasShadow={false}>
      <EuiFlexGroup alignItems="center" gutterSize="l" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiBadge color={policy.action === 'drop' ? 'danger' : 'hollow'}>
            {policy.action === 'drop'
              ? i18n.translate('xpack.apm.settings.tailBasedSampling.dropBadge', {
                  defaultMessage: 'Drop',
                })
              : i18n.translate('xpack.apm.settings.tailBasedSampling.keepBadge', {
                  defaultMessage: 'Keep',
                })}
          </EuiBadge>
        </EuiFlexItem>
        <EuiFlexItem grow={2}>
          <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiText size="s" color={policyEnabled ? undefined : 'subdued'}>
                <strong>{policy.name}</strong>
              </EuiText>
            </EuiFlexItem>
            {policy.warning && (
              <EuiFlexItem grow={false}>
                <PolicyWarningPopover name={policy.name} warning={policy.warning} />
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        </EuiFlexItem>
        <EuiFlexItem grow={3}>
          <EuiText size="s" color={policyEnabled ? undefined : 'subdued'}>
            <p>{policy.detail}</p>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiToolTip content={switchDisabled ? actionsDisabledTooltip : undefined}>
            <span>
              <EuiSwitch
                data-test-subj="apmTailBasedSamplingPolicyEnabledSwitch"
                label={i18n.translate('xpack.apm.settings.tailBasedSampling.policyEnabled', {
                  defaultMessage: 'Enabled',
                })}
                checked={policyEnabled}
                compressed
                disabled={switchDisabled}
                onChange={(event) => onEnabledChange(event.target.checked)}
              />
            </span>
          </EuiToolTip>
        </EuiFlexItem>
        {!readOnly && (
          <EuiFlexItem grow={false}>
            <EuiFlexGroup gutterSize="xs" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiToolTip content={actionsDisabled ? actionsDisabledTooltip : undefined}>
                  <span>
                    <EuiButtonIcon
                      iconType="pencil"
                      color="primary"
                      isDisabled={actionsDisabled}
                      onClick={onEdit}
                      aria-label={i18n.translate(
                        'xpack.apm.settings.tailBasedSampling.editPolicy',
                        {
                          defaultMessage: 'Edit {name}',
                          values: { name: policy.name },
                        }
                      )}
                    />
                  </span>
                </EuiToolTip>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiToolTip content={actionsDisabled ? actionsDisabledTooltip : undefined}>
                  <span>
                    <EuiButtonIcon
                      iconType="trash"
                      color="danger"
                      isDisabled={actionsDisabled}
                      aria-label={i18n.translate(
                        'xpack.apm.settings.tailBasedSampling.removePolicy',
                        {
                          defaultMessage: 'Remove {name}',
                          values: { name: policy.name },
                        }
                      )}
                      onClick={onRemove}
                    />
                  </span>
                </EuiToolTip>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    </EuiPanel>
  );
}

const KEPT_COLOR = '#00bfb3';
const NOT_KEPT_COLOR = '#d3dae6';

const TRACE_TOTAL = 482082;

function policiesSignature(policies: SamplingPolicy[]): string {
  return policies
    .map(
      (policy) =>
        `${policy.id}\u0000${policy.name}\u0000${policy.action}\u0000${policy.detail}\u0000${
          policy.enabled === false ? 'off' : 'on'
        }`
    )
    .join('\n');
}

function enabledPolicyCount(policies: SamplingPolicy[]): number {
  return policies.filter((policy) => policy.enabled !== false).length;
}

function keptPercent(policyCount: number): number {
  if (policyCount <= 0) {
    return 100;
  }
  return Math.max(10, 85 - (policyCount - 1) * 15);
}

function formatTraceCount(value: number): string {
  return new Intl.NumberFormat('en-US').format(value);
}

function EstimatedImpact({
  samplingEnabled,
  policyCount,
  chartPolicyCount,
  impactStale,
  preview = false,
  summary = false,
  livePolicies = [],
  onDismissImpactLag,
}: {
  samplingEnabled: boolean;
  policyCount: number;
  chartPolicyCount: number;
  impactStale: boolean;
  preview?: boolean;
  summary?: boolean;
  livePolicies?: SamplingPolicy[];
  onDismissImpactLag: () => void;
}) {
  const percent = keptPercent(chartPolicyCount);
  const estimatePercent = keptPercent(policyCount);
  const notKeptPercent = 100 - percent;
  const keptCount = formatTraceCount(Math.round((TRACE_TOTAL * percent) / 100));
  const totalCount = formatTraceCount(TRACE_TOTAL);
  const showCurrent = samplingEnabled && !preview;
  const { core } = useApmPluginContext();
  const [rangeFrom, setRangeFrom] = useState('now-1h');
  const [rangeTo, setRangeTo] = useState('now');
  const [refreshedAt, setRefreshedAt] = useState(() => Date.now());
  const commonlyUsedRanges = useMemo(() => {
    const quickRanges =
      core?.uiSettings?.get<TimePickerQuickRange[]>(UI_SETTINGS.TIMEPICKER_QUICK_RANGES) ?? [];
    return quickRanges.map(({ from, to, display }) => ({
      start: from,
      end: to,
      label: display,
    }));
  }, [core?.uiSettings]);

  return (
    <>
      <EuiFlexGroup
        alignItems="center"
        justifyContent="spaceBetween"
        gutterSize="m"
        responsive={false}
      >
        <EuiFlexItem grow={false}>
          <EuiTitle size="xs">
            <h3>
              {showCurrent
                ? i18n.translate('xpack.apm.settings.tailBasedSampling.impactTitleCurrent', {
                    defaultMessage: 'Current impact',
                  })
                : i18n.translate('xpack.apm.settings.tailBasedSampling.impactTitle', {
                    defaultMessage: 'Estimated impact',
                  })}
            </h3>
          </EuiTitle>
        </EuiFlexItem>
        {samplingEnabled && !summary && (
          <EuiFlexItem grow={false}>
            <EuiSuperDatePicker
              compressed
              start={rangeFrom}
              end={rangeTo}
              onTimeChange={({ start, end }) => {
                setRangeFrom(start);
                setRangeTo(end);
              }}
              onRefresh={() => setRefreshedAt(Date.now())}
              showUpdateButton
              updateButtonProps={{ color: 'text', fill: false, iconOnly: true }}
              commonlyUsedRanges={commonlyUsedRanges}
            />
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <EuiPanel color="subdued" paddingSize="m" hasShadow={false}>
        {showCurrent && impactStale && !summary && (
          <>
            <EuiCallOut color="warning" size="s" iconType="info" onDismiss={onDismissImpactLag}>
              {i18n.translate('xpack.apm.settings.tailBasedSampling.impactLag', {
                defaultMessage:
                  'We estimate {percent} of traces will be kept. The latest changes may not be reflected on the graph yet.',
                values: { percent: `${estimatePercent}%` },
              })}
            </EuiCallOut>
            <EuiSpacer size="m" />
          </>
        )}
        <EuiFlexGroup alignItems="center" gutterSize="xl">
          <EuiFlexItem grow={false}>
            <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
              <EuiFlexItem grow={false}>
                <ImpactDonut percent={percent} />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiHealth color={KEPT_COLOR}>
                  {i18n.translate('xpack.apm.settings.tailBasedSampling.impact.kept', {
                    defaultMessage: '{percent}% traces kept',
                    values: { percent },
                  })}
                </EuiHealth>
                <EuiHealth color={NOT_KEPT_COLOR}>
                  {i18n.translate('xpack.apm.settings.tailBasedSampling.impact.dropped', {
                    defaultMessage: '{percent}% traces not kept',
                    values: { percent: notKeptPercent },
                  })}
                </EuiHealth>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiText
              size="s"
              css={css`
                p {
                  margin-block-end: 0;
                }
              `}
            >
              <p>
                {showCurrent ? (
                  <FormattedMessage
                    id="xpack.apm.settings.tailBasedSampling.impactBodyCurrent"
                    defaultMessage="In the last hour, {keptOfTotal} were kept. This lowered costs by approximately X% and reduced loading time by approximately X%."
                    values={{
                      keptOfTotal: (
                        <strong>
                          {i18n.translate(
                            'xpack.apm.settings.tailBasedSampling.impactBodyCurrent.keptOfTotal',
                            {
                              defaultMessage: '{kept} of {total} traces ({percent})',
                              values: {
                                kept: keptCount,
                                total: totalCount,
                                percent: `${percent}%`,
                              },
                            }
                          )}
                        </strong>
                      ),
                    }}
                  />
                ) : (
                  <FormattedMessage
                    id="xpack.apm.settings.tailBasedSampling.impactBody"
                    defaultMessage="Based on the last hour, about {kept} of {total} traces ({percent}) would have been kept, lowering costs by approximately X% and reducing loading time by approximately X%. Sampling applies only to traces ingested after you click {enableSampling}."
                    values={{
                      kept: keptCount,
                      total: totalCount,
                      percent: `${percent}%`,
                      enableSampling: (
                        <strong>
                          {i18n.translate('xpack.apm.settings.tailBasedSampling.enableButton', {
                            defaultMessage: 'Enable sampling',
                          })}
                        </strong>
                      ),
                    }}
                  />
                )}
              </p>
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
        {samplingEnabled && !summary && (
          <>
            <EuiSpacer size="l" />
            <ImpactChart
              rangeFrom={rangeFrom}
              rangeTo={rangeTo}
              refreshedAt={refreshedAt}
              keptPercent={percent}
            />
          </>
        )}
        {showCurrent && !summary && (
          <MonitoringShowMore
            policies={livePolicies}
            rangeFrom={rangeFrom}
            rangeTo={rangeTo}
            refreshedAt={refreshedAt}
          />
        )}
      </EuiPanel>
    </>
  );
}

const FIVE_MINUTES_MS = 5 * 60 * 1000;
const IMPACT_SHAPE: Array<[number, number]> = [
  [0, 0],
  [0, 0],
  [0, 0],
  [0, 0],
  [52000, 30000],
  [64000, 36000],
  [38000, 27000],
  [25000, 17000],
  [22000, 16000],
  [22000, 16000],
  [24000, 16000],
  [23000, 17000],
  [11500, 6500],
];

const impactChartStyles = css`
  height: 260px;
`;

function ImpactChart({
  rangeFrom,
  rangeTo,
  refreshedAt,
  keptPercent: keptShare,
}: {
  rangeFrom: string;
  rangeTo: string;
  refreshedAt: number;
  keptPercent: number;
}) {
  const { core } = useApmPluginContext();
  const baseTheme = useElasticChartsTheme();
  const series = useMemo(
    () => buildImpactSeries(rangeFrom, rangeTo, refreshedAt, keptShare),
    [rangeFrom, rangeTo, refreshedAt, keptShare]
  );
  const xFormatter = niceTimeFormatter([series.min, series.max]);
  const timeZone = getTimeZone(core?.uiSettings);

  return (
    <div css={impactChartStyles}>
      <Chart>
        <Settings
          baseTheme={baseTheme}
          theme={{ background: { color: 'transparent' } }}
          showLegend
          legendPosition={Position.Right}
          locale={i18n.getLocale()}
          xDomain={{ min: series.min, max: series.max }}
        />
        <Axis
          id="impact-x-axis"
          position={Position.Bottom}
          tickFormat={xFormatter}
          gridLine={{ visible: false }}
        />
        <Axis
          id="impact-y-axis"
          title={i18n.translate('xpack.apm.settings.tailBasedSampling.impact.tracesAxis', {
            defaultMessage: 'Traces',
          })}
          position={Position.Left}
          domain={{ min: 0, max: 100000 }}
          ticks={6}
          tickFormat={(value) => String(Math.round(value))}
          gridLine={{ visible: true }}
        />
        <BarSeries
          id="traces-kept"
          name={i18n.translate('xpack.apm.settings.tailBasedSampling.impact.tracesKept', {
            defaultMessage: 'Traces kept',
          })}
          timeZone={timeZone}
          xScaleType={ScaleType.Time}
          yScaleType={ScaleType.Linear}
          xAccessor="x"
          yAccessors={['y']}
          stackAccessors={['x']}
          data={series.kept}
          color={KEPT_COLOR}
        />
        <BarSeries
          id="traces-not-kept"
          name={i18n.translate('xpack.apm.settings.tailBasedSampling.impact.tracesNotKept', {
            defaultMessage: 'Traces not kept',
          })}
          timeZone={timeZone}
          xScaleType={ScaleType.Time}
          yScaleType={ScaleType.Linear}
          xAccessor="x"
          yAccessors={['y']}
          stackAccessors={['x']}
          data={series.notKept}
          color={NOT_KEPT_COLOR}
        />
      </Chart>
    </div>
  );
}

function scaleImpactShape(shape: [number, number], percent: number): [number, number] {
  const [kept, notKept] = shape;
  const total = kept + notKept;
  if (total === 0) {
    return shape;
  }
  const keptTarget = Math.round((total * percent) / 100);
  return [keptTarget, total - keptTarget];
}

function buildImpactSeries(
  rangeFrom: string,
  rangeTo: string,
  refreshedAt: number,
  percent: number
) {
  const now = new Date(refreshedAt);
  const min =
    datemath.parse(rangeFrom, { forceNow: now })?.valueOf() ?? now.valueOf() - 60 * 60 * 1000;
  const max = datemath.parse(rangeTo, { roundUp: true, forceNow: now })?.valueOf() ?? now.valueOf();
  const duration = Math.max(max - min, FIVE_MINUTES_MS);
  const useFiveMinutes = duration >= 45 * 60 * 1000 && duration <= 75 * 60 * 1000;
  const step = useFiveMinutes ? FIVE_MINUTES_MS : duration / (IMPACT_SHAPE.length - 1);
  const start = useFiveMinutes ? Math.floor(min / step) * step : min;
  const bucketCount = useFiveMinutes
    ? Math.round((Math.floor(max / step) * step - start) / step) + 1
    : IMPACT_SHAPE.length;

  const kept: Array<{ x: number; y: number }> = [];
  const notKept: Array<{ x: number; y: number }> = [];
  for (let index = 0; index < bucketCount; index++) {
    const progress = bucketCount === 1 ? 1 : index / (bucketCount - 1);
    const shape = scaleImpactShape(
      IMPACT_SHAPE[Math.round(progress * (IMPACT_SHAPE.length - 1))],
      percent
    );
    const x = start + index * step;
    kept.push({ x, y: shape[0] });
    notKept.push({ x, y: shape[1] });
  }

  const end = kept[kept.length - 1]?.x ?? start;
  return { kept, notKept, min: start, max: end };
}

function ImpactDonut({ percent }: { percent: number }) {
  const keptLabel = `${percent}% traces kept`;
  return (
    <svg width="88" height="88" viewBox="0 0 36 36" role="img" aria-label={keptLabel}>
      <circle cx="18" cy="18" r="14" fill="none" stroke={NOT_KEPT_COLOR} strokeWidth="5" />
      <circle
        cx="18"
        cy="18"
        r="14"
        fill="none"
        stroke={KEPT_COLOR}
        strokeWidth="5"
        pathLength="100"
        strokeDasharray={`${percent} ${100 - percent}`}
        transform="rotate(-90 18 18)"
      />
    </svg>
  );
}

const ERROR = '#ee7d8c';
const SLOW = '#f0b034';
const ROUTINE = '#d5dbe3';
const DIAGRAM_INK = '#343741';
const DIAGRAM_MUTED = '#98a2b3';
const DOT_GAP = 18;
const DOT_RADIUS = 6;

const diagramStyles = css`
  display: block;
  width: 100%;
  height: auto;
`;

function SamplingDiagram() {
  const { euiTheme } = useEuiTheme();
  const fontFamily = euiTheme.font.family;
  const incoming = [
    ERROR,
    SLOW,
    ROUTINE,
    ROUTINE,
    ROUTINE,
    SLOW,
    ROUTINE,
    ERROR,
    ROUTINE,
    ROUTINE,
    ROUTINE,
    ROUTINE,
    SLOW,
    ROUTINE,
    ERROR,
    ROUTINE,
    ROUTINE,
    ROUTINE,
    SLOW,
    ROUTINE,
  ];
  const kept = [ERROR, SLOW, SLOW, ROUTINE, SLOW, ERROR, SLOW, ROUTINE, SLOW, ERROR, SLOW, ERROR];
  const dropped = Array.from({ length: 8 }, () => ROUTINE);

  return (
    <EuiPanel paddingSize="m" color="subdued" hasShadow={false}>
      <svg
        css={diagramStyles}
        viewBox="0 0 680 236"
        role="img"
        aria-label={i18n.translate('xpack.apm.settings.tailBasedSampling.diagram.ariaLabel', {
          defaultMessage: 'Tail-based sampling diagram',
        })}
      >
        <defs>
          <marker
            id="tailSamplingArrow"
            markerWidth="8"
            markerHeight="8"
            refX="7"
            refY="4"
            orient="auto"
          >
            <path d="M0,0 L8,4 L0,8 Z" fill={DIAGRAM_MUTED} />
          </marker>
        </defs>

        <DiagramLabel
          x={72}
          y={28}
          text={i18n.translate('xpack.apm.settings.tailBasedSampling.diagram.everyTrace', {
            defaultMessage: 'Every trace',
          })}
          anchor="middle"
          size="16"
          fontFamily={fontFamily}
        />
        <DotGrid x={36} y={42} columns={5} dots={incoming} />

        <Arrow x1={148} y1={86} x2={196} y2={86} />

        <rect
          x="208"
          y="36"
          width="196"
          height="124"
          rx="16"
          fill="#fcfcff"
          stroke="#c9cdf2"
          strokeWidth="1.5"
        />
        <DiagramLabel
          x={306}
          y={68}
          text={i18n.translate('xpack.apm.settings.tailBasedSampling.diagram.policies', {
            defaultMessage: 'Policies',
          })}
          anchor="middle"
          size="17"
          weight="600"
          fontFamily={fontFamily}
        />
        <DiagramLabel
          x={306}
          y={94}
          text={i18n.translate('xpack.apm.settings.tailBasedSampling.diagram.errorKeep', {
            defaultMessage: 'Error: keep',
          })}
          anchor="middle"
          size="15"
          fontFamily={fontFamily}
        />
        <DiagramLabel
          x={306}
          y={114}
          text={i18n.translate('xpack.apm.settings.tailBasedSampling.diagram.slowKeep', {
            defaultMessage: 'Slow: keep',
          })}
          anchor="middle"
          size="15"
          fontFamily={fontFamily}
        />
        <DiagramLabel
          x={306}
          y={134}
          text={i18n.translate('xpack.apm.settings.tailBasedSampling.diagram.randomKeep', {
            defaultMessage: 'Random 10%: keep',
          })}
          anchor="middle"
          size="15"
          fontFamily={fontFamily}
        />

        <Arrow x1={416} y1={78} x2={470} y2={64} />
        <DiagramLabel
          x={546}
          y={28}
          text={i18n.translate('xpack.apm.settings.tailBasedSampling.diagram.kept', {
            defaultMessage: 'Kept',
          })}
          anchor="middle"
          size="16"
          fontFamily={fontFamily}
        />
        <DotGrid x={492} y={42} columns={4} dots={kept} />

        <Arrow x1={416} y1={128} x2={478} y2={156} />
        <DiagramLabel
          x={546}
          y={128}
          text={i18n.translate('xpack.apm.settings.tailBasedSampling.diagram.dropped', {
            defaultMessage: 'Dropped',
          })}
          anchor="middle"
          size="16"
          fontFamily={fontFamily}
        />
        <DotGrid x={492} y={146} columns={4} dots={dropped} />

        <Legend fontFamily={fontFamily} />
      </svg>
    </EuiPanel>
  );
}

function DotGrid({
  x,
  y,
  columns,
  dots,
}: {
  x: number;
  y: number;
  columns: number;
  dots: string[];
}) {
  return (
    <>
      {dots.map((color, index) => (
        <circle
          key={`${x}-${y}-${index}`}
          cx={x + (index % columns) * DOT_GAP}
          cy={y + Math.floor(index / columns) * DOT_GAP}
          r={DOT_RADIUS}
          fill={color}
        />
      ))}
    </>
  );
}

function Arrow({ x1, y1, x2, y2 }: { x1: number; y1: number; x2: number; y2: number }) {
  return (
    <line
      x1={x1}
      y1={y1}
      x2={x2}
      y2={y2}
      stroke={DIAGRAM_MUTED}
      strokeWidth="1.25"
      markerEnd="url(#tailSamplingArrow)"
    />
  );
}

function DiagramLabel({
  x,
  y,
  text,
  anchor = 'start',
  size = '13',
  weight = '400',
  fill = DIAGRAM_INK,
  fontFamily,
}: {
  x: number;
  y: number;
  text: string;
  anchor?: 'start' | 'middle';
  size?: string;
  weight?: string;
  fill?: string;
  fontFamily: string;
}) {
  return (
    <text
      x={x}
      y={y}
      textAnchor={anchor}
      fontSize={size}
      fontWeight={weight}
      fontFamily={fontFamily}
      fill={fill}
    >
      {text}
    </text>
  );
}

function Legend({ fontFamily }: { fontFamily: string }) {
  const items = [
    {
      color: ERROR,
      label: i18n.translate('xpack.apm.settings.tailBasedSampling.diagram.error', {
        defaultMessage: 'Error',
      }),
    },
    {
      color: SLOW,
      label: i18n.translate('xpack.apm.settings.tailBasedSampling.diagram.slow', {
        defaultMessage: 'Slow',
      }),
    },
    {
      color: ROUTINE,
      label: i18n.translate('xpack.apm.settings.tailBasedSampling.diagram.routine', {
        defaultMessage: 'Routine',
      }),
    },
  ];

  return (
    <>
      {items.map((item, index) => {
        const x = 36 + index * 92;
        return (
          <Fragment key={item.label}>
            <circle cx={x} cy={214} r={DOT_RADIUS} fill={item.color} />
            <DiagramLabel
              x={x + 14}
              y={219}
              text={item.label}
              size="15"
              fill="#69707d"
              fontFamily={fontFamily}
            />
          </Fragment>
        );
      })}
    </>
  );
}
