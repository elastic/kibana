/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiButton,
  EuiButtonGroup,
  EuiCallOut,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiSpacer,
  EuiText,
  EuiTitle,
  euiFullHeight,
  EuiToolTip,
  getFlyoutManagerStore,
} from '@elastic/eui';
import type { EuiFlyoutProps } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { useDebounceFn } from '@kbn/react-hooks';
import type { ESQLControlVariable } from '@kbn/esql-types';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FormProvider, useForm, useWatch } from 'react-hook-form';
import type { CreateRuleData, RuleResponse } from '@kbn/alerting-v2-schemas';
import { recoveryStrategy } from '@kbn/alerting-v2-schemas';
import { inlineEsqlVariables } from '../../utils/esql_rule_utils';
import type { RuleFormServices } from '../../form/contexts/rule_form_context';
import { RuleFormProvider } from '../../form/contexts/rule_form_context';
import { ConfirmRuleClose } from '../confirm_rule_close';
import type { FormValues, RecoveryStrategy, RuleQuery, RuleRecovery } from '../../form/types';
import { getBreachQuery } from '../../form/utils/query_helpers';
import { enterManualSplitQuery, exitManualSplitQuery } from './manual_split_query';
import { parseYamlToFormValues, serializeFormToYaml } from '../../form/utils/yaml_form_utils';
import {
  isNonRepresentableRule,
  isNonRepresentableFormState,
} from '../../form/utils/is_non_representable';
import { DEFAULT_NO_DATA_STRATEGY } from '../../form/fields/no_data_strategy_select';
import {
  formatReasonTemplateError,
  parseReasonTemplate,
} from '../../form/fields/parse_reason_template';
import { ComposeDiscoverFooter } from './compose_discover_footer';
import { ComposeDiscoverForm, getSteps } from './compose_discover_form';
import {
  composeFormToCreateRequest,
  composeFormToUpdateRequest,
  mapRuleToComposeFormValues,
  mapYamlFormValuesToComposeFormValues,
} from './compose_mappers';
import { HorizontalMinimalStepper, type MinimalStep } from './horizontal_minimal_stepper';
import { QuerySandboxFlyout } from './query_sandbox_flyout';
import { SandboxSettingsMenu } from './sandbox_settings_menu';
import { isAlertTabDisabled } from './compose_discover_tabs';
import {
  BuilderStateProvider,
  type BuilderState,
  type BuilderStateUpdateOptions,
  type RuleBuilderDefinition,
  type RuleBuilderRegistryContract,
} from './rule_builder';
import { useEuiFlyoutReregister } from './use_eui_flyout_reregister';
import type { ComposeDiscoverAction, ComposeDiscoverMode, QueryTab } from './types';
import { isBuilderConditionStepId } from './types';
import { validateStep, evaluateStepValidation } from './validate_step';
import {
  getSandboxTabs,
  getStepIds,
  getBuilderStepIds,
  getDefaultOpenTab,
  useComposeDiscoverState,
} from './use_compose_discover_state';
import { useEsqlAutocomplete } from './use_esql_providers';
import {
  guessRecoveryBlock,
  discoverQueryToRuleQuery,
  splitResultToRuleQuery,
} from './use_heuristic_split';
import { useSandboxEditorMounts } from './use_sandbox_editor_mounts';
import { getTimeFieldResolutionQuery } from './get_time_field_resolution_query';
import { useResolveTimeField } from './use_resolve_time_field';

const VALIDATION_ERRORS_TITLE = i18n.translate('xpack.alertingV2.ruleForm.validationErrors.title', {
  defaultMessage: 'Resolve issues before saving',
});

const LazyYamlRuleForm = React.lazy(() =>
  import('../../form/yaml_rule_form').then((m) => ({ default: m.YamlRuleForm }))
);

// ── Translated phrases ────────────────────────────────────────────────────────

const FORM_VIEW_LABEL = i18n.translate('xpack.alertingV2.composeDiscover.editMode.form', {
  defaultMessage: 'Form view',
});

const FORM_VIEW_TOOLTIP = i18n.translate('xpack.alertingV2.composeDiscover.editMode.formTooltip', {
  defaultMessage: 'Edit in the form',
});

const YAML_VIEW_LABEL = i18n.translate('xpack.alertingV2.composeDiscover.editMode.yaml', {
  defaultMessage: 'YAML view',
});

const YAML_VIEW_TOOLTIP = i18n.translate('xpack.alertingV2.composeDiscover.editMode.yamlTooltip', {
  defaultMessage: 'Edit in YAML',
});

const YAML_MODE_BADGE_LABEL = i18n.translate('xpack.alertingV2.composeDiscover.yamlMode.badge', {
  defaultMessage: 'YAML MODE',
});

const QUERY_SANDBOX_LABEL = i18n.translate(
  'xpack.alertingV2.composeDiscover.yamlMode.querySandbox',
  {
    defaultMessage: 'Query sandbox',
  }
);

const PREVIEW_BUTTON_LABEL = i18n.translate(
  'xpack.alertingV2.composeDiscover.builderMode.previewButtonLabel',
  { defaultMessage: 'Preview' }
);

const EDIT_MODE_LEGEND = i18n.translate('xpack.alertingV2.composeDiscover.editMode.legend', {
  defaultMessage: 'Edit mode selection',
});

const CLONE_TITLE = i18n.translate('xpack.alertingV2.composeDiscover.flyout.cloneTitleLabel', {
  defaultMessage: 'Clone rule',
});

const CREATE_ESQL_TITLE = i18n.translate(
  'xpack.alertingV2.composeDiscover.flyout.createEsqlTitleLabel',
  { defaultMessage: 'Create ES|QL rule' }
);

const CREATE_RULE_FALLBACK_TITLE = i18n.translate(
  'xpack.alertingV2.composeDiscover.flyout.createTitleLabel',
  { defaultMessage: 'Create rule' }
);

const EDIT_RULE_FALLBACK_TITLE = i18n.translate(
  'xpack.alertingV2.composeDiscover.flyout.editTitleLabel',
  { defaultMessage: 'Edit rule' }
);

const YAML_ONLY_TOOLTIP = i18n.translate(
  'xpack.alertingV2.composeDiscover.editMode.yamlOnlyTooltip',
  {
    defaultMessage:
      'The current YAML configuration contains features that cannot be represented in the GUI.',
  }
);

const SANDBOX_OPEN_MODE_TOGGLE_TOOLTIP = i18n.translate(
  'xpack.alertingV2.composeDiscover.editMode.sandboxOpenTooltip',
  { defaultMessage: 'Close the query editor to switch views' }
);

const BUILDER_VIEW_LABEL = i18n.translate(
  'xpack.alertingV2.composeDiscover.builderMode.builderView',
  { defaultMessage: 'Builder view' }
);

const BUILDER_VIEW_TOOLTIP = i18n.translate(
  'xpack.alertingV2.composeDiscover.builderMode.builderViewTooltip',
  { defaultMessage: 'Editing in the builder' }
);

const ESQL_VIEW_LABEL = i18n.translate('xpack.alertingV2.composeDiscover.builderMode.esqlView', {
  defaultMessage: 'ES|QL view',
});

// Permanence is confirmed in ConfirmBuilderToEsqlModal; keep the tooltip short.
const ESQL_VIEW_TOOLTIP = i18n.translate(
  'xpack.alertingV2.composeDiscover.builderMode.esqlViewTooltip',
  { defaultMessage: 'Switch to raw ES|QL' }
);

const BUILDER_MODE_LEGEND = i18n.translate('xpack.alertingV2.composeDiscover.builderMode.legend', {
  defaultMessage: 'Edit mode selection',
});

const BUILDER_MODE_OPTIONS = [
  {
    id: 'builder',
    label: BUILDER_VIEW_LABEL,
    iconType: 'table',
    toolTipContent: BUILDER_VIEW_TOOLTIP,
  },
  {
    id: 'esql',
    label: ESQL_VIEW_LABEL,
    iconType: 'kqlFunction',
    toolTipContent: ESQL_VIEW_TOOLTIP,
  },
];

const EDIT_MODE_OPTIONS = [
  {
    id: 'form',
    label: FORM_VIEW_LABEL,
    iconType: 'table',
    toolTipContent: FORM_VIEW_TOOLTIP,
  },
  {
    id: 'yaml',
    label: YAML_VIEW_LABEL,
    iconType: 'code',
    toolTipContent: YAML_VIEW_TOOLTIP,
  },
];

const getQuerySandboxTitle = (isBuilderMode: boolean) =>
  isBuilderMode
    ? i18n.translate('xpack.alertingV2.composeDiscover.querySandbox.builderContextualTitle', {
        defaultMessage: 'Query sandbox: Preview results',
      })
    : i18n.translate('xpack.alertingV2.composeDiscover.querySandbox.editorContextualTitle', {
        defaultMessage: 'Query sandbox: Edit queries',
      });

const getFlyoutTitle = ({
  mode,
  builderType,
  builderDefinition,
  ruleName,
}: {
  mode: ComposeDiscoverMode;
  builderType?: string;
  builderDefinition?: RuleBuilderDefinition;
  ruleName?: string;
}): string => {
  if (mode === 'clone') {
    return CLONE_TITLE;
  }
  if (mode === 'edit') {
    const trimmedName = ruleName?.trim();
    if (!trimmedName) {
      return EDIT_RULE_FALLBACK_TITLE;
    }
    return i18n.translate('xpack.alertingV2.composeDiscover.flyout.editNamedTitleLabel', {
      defaultMessage: 'Edit {ruleName}',
      values: { ruleName: trimmedName },
    });
  }
  if (builderType) {
    return builderDefinition?.createOption?.flyoutTitle ?? CREATE_RULE_FALLBACK_TITLE;
  }
  return CREATE_ESQL_TITLE;
};

/** Shared with the create-options picker so stacking the form on top does not resize the panel. */
export const STACKED_FLYOUT_SIZE = 540;
export const STACKED_FLYOUT_MIN_WIDTH = 480;

type InitialRule = CreateRuleData & {
  id?: never;
  enabled?: never;
  metadata: { builder?: never };
};

/*
 * These hooks live in the plugin, not the package — imported via the plugin's hook layer
 * when this flyout is rendered in the rules list page.
 * For now they are passed as props to keep the package boundary clean.
 */
export interface ComposeDiscoverFlyoutProps {
  historyKey: symbol;
  mode?: ComposeDiscoverMode;
  rule?: RuleResponse;
  /** Structured defaults for a new ES|QL rule. */
  initialRule?: InitialRule;
  /** The ID of the rule being edited. Required when mode === 'edit'. */
  ruleId?: string;
  onClose: () => void;
  /**
   * Called when EUI navigates Back in a stacked session (or after the user confirms
   * discard on that path). Must unmount this flyout without dismissing the parent
   * picker, so the same create path can be opened again. Required because this
   * flyout always joins an EUI history session via `historyKey`.
   */
  onHistoryBack: () => void;
  services: RuleFormServices;
  /**
   * Called with the create payload when the user submits in create mode.
   */
  onCreateRule: (payload: ReturnType<typeof composeFormToCreateRequest>) => void;
  /**
   * Called with id + update payload when the user submits in edit mode.
   */
  onUpdateRule?: (id: string, payload: ReturnType<typeof composeFormToUpdateRequest>) => void;
  /** True while a create/update mutation is in flight. */
  isSaving?: boolean;
  builderType?: string;
  ruleBuilderRegistry: RuleBuilderRegistryContract;
  initialBuilderState?: BuilderState;
  /** Pre-populated ES|QL query (e.g. from Discover). Seeds the base query in create mode. */
  initialQuery?: string;
  /** ES|QL control variables from Discover — inlined into initialQuery when provided. */
  esqlVariables?: ESQLControlVariable[];
  /** Callback to switch from builder mode to ES|QL mode. */
  onSwitchToEsql?: () => void;
  /**
   * Imperative close from a stacked picker. The picker's X is not an EUI close,
   * so this shows the confirm dialog without remounting the flyout. EUI-originated
   * closes still arrive through `onClose` and must reregister.
   */
  closeRequestRef?: React.MutableRefObject<(() => void) | null>;
  /**
   * The option picker is open behind this form. A dirty cascade then confirms
   * instead of closing, because that cascade is the picker's close tearing the
   * shared history down. Without a picker, a cascade means the session is
   * leaving and the form closes.
   */
  stackedOnPicker?: boolean;
}

const FLYOUT_TITLE_ID = 'composeDiscoverFlyoutTitle';
const YAML_PARSE_DEBOUNCE_OPTIONS = { wait: 300 } as const;

const composeDiscoverYamlFlyoutBodyCss = css`
  ${euiFullHeight()}
  .euiFlyoutBody__overflow {
    ${euiFullHeight()}
    min-height: 0;
    overflow: hidden;
  }

  .euiFlyoutBody__overflowContent {
    ${euiFullHeight()}
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
`;

const flyoutTitleCss = css`
  min-width: 0;
`;

const flyoutTitleTextCss = css`
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const getStepStatus = (currentStep: number, stepIndex: number): MinimalStep['status'] => {
  if (stepIndex < currentStep) return 'complete';
  if (stepIndex === currentStep) return 'current';
  return 'incomplete';
};

const EMPTY_FORM_VALUES: FormValues = {
  kind: 'alert',
  metadata: { name: '', enabled: true, description: '', tags: [] },
  timeField: '@timestamp',
  schedule: { every: '1m', lookback: '5m' },
  query: { base: '', breach: { segment: '' } },
  recovery: { strategy: recoveryStrategy.no_breach },
  grouping: undefined,
  noData: { strategy: DEFAULT_NO_DATA_STRATEGY },
  stateTransition: undefined,
  stateTransitionAlertDelayMode: 'immediate',
  stateTransitionRecoveryDelayMode: 'immediate',
  artifacts: [],
  runbookArtifacts: [],
  dashboardArtifacts: [],
};

export function ComposeDiscoverFlyout({
  historyKey,
  mode = 'create',
  rule: existingRule,
  initialRule: createDefaults,
  ruleId,
  onClose,
  onHistoryBack,
  services,
  onCreateRule,
  onUpdateRule,
  isSaving = false,
  builderType,
  ruleBuilderRegistry,
  initialBuilderState,
  initialQuery,
  esqlVariables,
  onSwitchToEsql,
  closeRequestRef,
  stackedOnPicker = false,
}: ComposeDiscoverFlyoutProps): React.ReactElement | null {
  const isBuilderMode = Boolean(builderType);
  const builderDefinition = builderType ? ruleBuilderRegistry.get(builderType) : undefined;
  /*
   * ── UI state (step navigation, sandbox open/close, tab selection, etc.) ──
   * In edit mode, seed the sandbox draft with the rule's existing query so the
   * Alert Condition step shows the current query summary instead of "No query defined".
   * When the persisted rule has a custom recovery query, the initial state
   * infers that tracking was active and reconstructs the split.
   */
  const baseServices = services;

  const initialRule = mode === 'create' && !existingRule ? createDefaults : undefined;
  const rule = existingRule ?? initialRule;
  const initialMapped = useMemo(() => rule && mapRuleToComposeFormValues(rule), [rule]);
  const initialKind = initialMapped?.kind ?? 'alert';

  /*
   * Seeds the initial view only. A saved rule the form cannot show opens in
   * YAML, but the toggle follows the live form state: once the YAML parses
   * back into a representable shape, the user can return to the form.
   */
  const forceYamlMode = Boolean(rule && isNonRepresentableRule(rule));

  const inlineResult = useMemo(
    () =>
      initialQuery !== undefined
        ? inlineEsqlVariables(initialQuery, esqlVariables)
        : { query: '', unresolved: [] as string[] },
    [initialQuery, esqlVariables]
  );

  const discoverSplitQuery = useMemo(
    () => (initialQuery !== undefined ? discoverQueryToRuleQuery(inlineResult.query) : undefined),
    [initialQuery, inlineResult.query]
  );

  const isDiscoverQueryPopulated = Boolean(
    discoverSplitQuery && getBreachQuery(discoverSplitQuery).trim()
  );
  const isRuleQueryPopulated = Boolean(
    initialMapped?.query && getBreachQuery(initialMapped.query).trim()
  );

  const [uiState, rawDispatch] = useComposeDiscoverState({
    mode,
    initialKind,
    isQueryPrePopulated: isDiscoverQueryPopulated || (mode === 'create' && isRuleQueryPopulated),
    forceYamlMode,
  });

  const lastFocusedRef = useRef<HTMLElement | null>(null);
  /* Wraps rawDispatch to snapshot the focused trigger before the sandbox opens so focus can be restored when it closes. */
  const dispatch = useCallback(
    (action: ComposeDiscoverAction) => {
      if (!uiState.childOpen) {
        lastFocusedRef.current = document.activeElement as HTMLElement;
      }
      rawDispatch(action);
    },
    [rawDispatch, uiState.childOpen]
  );

  const wasChildOpenRef = useRef(uiState.childOpen);
  useEffect(() => {
    if (wasChildOpenRef.current && !uiState.childOpen) {
      const raf = requestAnimationFrame(() => lastFocusedRef.current?.focus());
      wasChildOpenRef.current = uiState.childOpen;
      return () => cancelAnimationFrame(raf);
    }
    wasChildOpenRef.current = uiState.childOpen;
  }, [uiState.childOpen]);

  const [initialParsedState] = useState<BuilderState | null>(() => {
    if (
      !builderDefinition?.seedFromQuery ||
      initialBuilderState !== undefined ||
      !inlineResult.query
    ) {
      return null;
    }
    return builderDefinition.seedFromQuery(inlineResult.query);
  });

  const builderParsedFromDiscover = initialParsedState !== null;

  const [builderState, setBuilderState] = useState<BuilderState>(() => {
    if (!builderType) return undefined;
    if (initialBuilderState !== undefined) return initialBuilderState;
    if (initialParsedState !== null) return initialParsedState;
    return builderDefinition ? builderDefinition.createDefaultState() : undefined;
  });

  const validationErrors = inlineResult.unresolved;
  const hasValidationErrors = validationErrors.length > 0;

  // ── Form values (submitted to the API) ──
  const defaultValues = useMemo<FormValues>(() => {
    if (initialMapped) {
      if (mode === 'clone') {
        return {
          ...initialMapped,
          metadata: {
            ...initialMapped.metadata,
            name: `${initialMapped.metadata.name} (clone)`,
          },
        };
      }
      return initialMapped;
    }
    const shouldSeedFromDiscover =
      initialQuery !== undefined && (!builderType || builderParsedFromDiscover);
    if (shouldSeedFromDiscover) {
      return {
        ...EMPTY_FORM_VALUES,
        query: discoverSplitQuery ?? discoverQueryToRuleQuery(''),
      };
    }
    return EMPTY_FORM_VALUES;
  }, [
    initialMapped,
    mode,
    initialQuery,
    discoverSplitQuery,
    builderType,
    builderParsedFromDiscover,
  ]);

  const methods = useForm<FormValues>({ mode: 'onBlur', defaultValues });
  const [isConfirmCloseVisible, setIsConfirmCloseVisible] = useState(false);
  /*
   * Every mode joins an EUI session. Create stacks on the option picker.
   * Edit and clone need the same session so the query sandbox inherits it:
   * an unmanaged sandbox is a second overlay and covers the YAML editor.
   * The session calls closeAllFlyouts() before onClose, so the flyout has to
   * remount to stay up while the unsaved-changes modal is open.
   */
  const { flyoutKey, reregister } = useEuiFlyoutReregister();
  /*
   * A reregister remount of a sole session replays EUI's opening slide-in, which
   * reads as the flyout closing and reopening behind the confirm modal. The first
   * mount keeps the default animation; every remount skips it.
   */
  const isReregistered = flyoutKey > 0;
  const isDirtyRef = useRef(false);
  isDirtyRef.current = methods.formState.isDirty;

  /*
   * methods.reset() (used by YAML sync and mode-toggle) clears isDirty because
   * it establishes new default values. Two extra refs compensate:
   * - yamlBaselineRef/yamlTextRef: detect edits while in YAML mode.
   * - hasBeenEditedRef: survives reset() calls so exiting YAML mode after
   *   editing still shows the confirmation dialog. Also set when builder
   *   state (threshold form) changes, because those fields live outside RHF
   *   and do not set formState.isDirty. Intentionally sticky for the
   *   flyout's lifetime — resets only on unmount (close/discard).
   */
  const yamlBaselineRef = useRef<string | null>(null);
  const yamlTextRef = useRef('');
  const hasBeenEditedRef = useRef(false);

  const handleBuilderStateChange = useCallback(
    (next: BuilderState, options?: BuilderStateUpdateOptions) => {
      if (options?.origin !== 'init') {
        hasBeenEditedRef.current = true;
      }
      setBuilderState(next);
    },
    []
  );

  /*
   * After unsaved-changes confirm remounts the EuiFlyout, the sandbox may have
   * been cascade-closed. This ref tells the subsequent effect whether to
   * re-dispatch OPEN_CHILD to restore it.
   */
  const reopenChildRef = useRef(false);

  /*
   * True after ENABLE_MANUAL_SPLIT until the user Applies, merges back to unified,
   * or closes the sandbox — used to revert manual split mode when a draft split
   * is discarded on close without Apply.
   */
  const manualSplitUncommittedRef = useRef(false);

  const prevExternalQueryRef = useRef<
    { query: string | undefined; esqlVariables: ESQLControlVariable[] | undefined } | undefined
  >();

  /*
   * True when the confirm dialog was opened from EUI Back. Discard then unmounts
   * this flyout only (`onHistoryBack`); X/ESC still dismisses the whole session.
   */
  const pendingHistoryBackRef = useRef(false);
  /*
   * Set before popping this session on discard. Unmount then reports another
   * navigation-back; that must not reopen the confirm dialog.
   */
  const discardingToPickerRef = useRef(false);
  /*
   * Set in the same turn as the confirm, before React re-renders. A picker
   * remount can cascade this flyout while `isConfirmCloseVisible` is still
   * false in the closure. The ref is what that cascade has to read.
   */
  const confirmPendingRef = useRef(false);

  const yamlModeRef = useRef(uiState.yamlMode);
  yamlModeRef.current = uiState.yamlMode;
  const childOpenRef = useRef(uiState.childOpen);
  childOpenRef.current = uiState.childOpen;

  /*
   * True while this flyout is remounting to stay registered after an EUI close.
   * A cascade that arrives in that window is from our own reregister, not from
   * the user dismissing the session.
   */
  const suspendingCloseRef = useRef(false);

  const restoreFlyoutAfterEuiClose = useCallback(() => {
    suspendingCloseRef.current = true;
    reopenChildRef.current = yamlModeRef.current || childOpenRef.current;
    reregister();
  }, [reregister]);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      suspendingCloseRef.current = false;
    }, 0);
    return () => window.clearTimeout(timeoutId);
  }, [flyoutKey]);

  const readHasUnsavedChanges = useCallback(() => {
    const yamlDirty =
      yamlBaselineRef.current !== null && yamlTextRef.current !== yamlBaselineRef.current;
    return isDirtyRef.current || yamlDirty || hasBeenEditedRef.current;
  }, []);

  const beginConfirm = useCallback((leaveToPicker: boolean) => {
    confirmPendingRef.current = true;
    pendingHistoryBackRef.current = leaveToPicker;
    setIsConfirmCloseVisible(true);
  }, []);

  const handleRequestClose: EuiFlyoutProps['onClose'] = useCallback(
    (_event, meta) => {
      if (discardingToPickerRef.current) {
        return;
      }
      const leaveToPicker = meta?.reason === 'navigation-back';
      const hasUnsavedChanges = readHasUnsavedChanges();

      /*
       * EUI already unregistered this flyout before calling onClose. A cascade
       * while the confirm is pending is the picker remounting after its own
       * close — do not reregister again. A cascade with no picker behind us
       * is the session leaving (route change, another closeAllFlyouts).
       */
      if (meta?.reason === 'navigation-cascade') {
        if (confirmPendingRef.current || suspendingCloseRef.current) {
          return;
        }
        if (!hasUnsavedChanges || !stackedOnPicker) {
          pendingHistoryBackRef.current = false;
          onClose();
          return;
        }
        beginConfirm(false);
        restoreFlyoutAfterEuiClose();
        return;
      }

      if (confirmPendingRef.current) {
        restoreFlyoutAfterEuiClose();
        return;
      }

      if (!hasUnsavedChanges) {
        if (leaveToPicker) {
          onHistoryBack();
        } else {
          onClose();
        }
        return;
      }

      beginConfirm(leaveToPicker);
      restoreFlyoutAfterEuiClose();
    },
    [
      beginConfirm,
      onClose,
      onHistoryBack,
      readHasUnsavedChanges,
      restoreFlyoutAfterEuiClose,
      stackedOnPicker,
    ]
  );

  /*
   * Picker X calls this directly. EUI has not unregistered the form, so showing
   * the confirm must not reregister — that remount cascade-closes the sandbox.
   * The pending ref is set before the picker's own remount can cascade back here.
   */
  const requestImperativeClose = useCallback(() => {
    if (confirmPendingRef.current) {
      return;
    }
    if (!readHasUnsavedChanges()) {
      onClose();
      return;
    }
    beginConfirm(false);
  }, [beginConfirm, onClose, readHasUnsavedChanges]);

  useEffect(() => {
    if (!closeRequestRef) {
      return;
    }
    closeRequestRef.current = requestImperativeClose;
    return () => {
      if (closeRequestRef.current === requestImperativeClose) {
        closeRequestRef.current = null;
      }
    };
  }, [closeRequestRef, requestImperativeClose]);

  /*
   * Back remounts this flyout on top of the picker so the confirm can show.
   * Unmounting that managed flyout calls closeAllFlyouts and dismisses the
   * picker. Pop this session first; the picker's session stays registered.
   */
  const releaseAuthoringSession = useCallback(() => {
    const store = getFlyoutManagerStore();
    const topSession = () => {
      const { sessions } = store.getState();
      return sessions[sessions.length - 1];
    };
    const current = topSession();
    if (current?.historyKey !== historyKey) {
      return;
    }
    discardingToPickerRef.current = true;
    const authoringMainId = current.mainFlyoutId;
    // Pop a leftover child (the query sandbox) first, then this form.
    // The picker shares historyKey but has a different main id, so it stays.
    store.goBack();
    const after = topSession();
    if (after?.historyKey === historyKey && after.mainFlyoutId === authoringMainId) {
      store.goBack();
    }
  }, [historyKey]);

  const handleConfirmDiscard = useCallback(() => {
    confirmPendingRef.current = false;
    reopenChildRef.current = false;
    setIsConfirmCloseVisible(false);
    if (pendingHistoryBackRef.current) {
      pendingHistoryBackRef.current = false;
      releaseAuthoringSession();
      onHistoryBack();
      return;
    }
    onClose();
  }, [onClose, onHistoryBack, releaseAuthoringSession]);

  const handleCancelDiscard = useCallback(() => {
    confirmPendingRef.current = false;
    setIsConfirmCloseVisible(false);
    pendingHistoryBackRef.current = false;
  }, []);

  const [sandboxQuery, setSandboxQuery] = useState<RuleQuery>(() => methods.getValues('query'));
  const [sandboxRecovery, setSandboxRecovery] = useState<RuleRecovery | undefined>(() =>
    methods.getValues('recovery')
  );
  const [sandboxTimeField, setSandboxTimeField] = useState<string>(() =>
    methods.getValues('timeField')
  );
  const [dateRange, setDateRange] = useState({ dateStart: 'now-15m', dateEnd: 'now' });

  const watchedTimeField = useWatch({ control: methods.control, name: 'timeField' });
  const watchedRuleName = useWatch({ control: methods.control, name: 'metadata.name' });
  /*
   * One-way RHF -> sandbox draft push. `sandboxTimeField` must stay out of the deps:
   * with it, the effect re-fires on its own output and reverts the user's in-progress
   * sandbox selection back to the committed form value (#281806).
   */
  useEffect(() => {
    if (watchedTimeField) {
      setSandboxTimeField(watchedTimeField);
    }
  }, [watchedTimeField]);

  const isAlert = useWatch({ control: methods.control, name: 'kind' }) === 'alert';
  const watchedQuery = useWatch({ control: methods.control, name: 'query' });
  const watchedRecovery = useWatch({ control: methods.control, name: 'recovery' });
  const watchedNoData = useWatch({ control: methods.control, name: 'noData' });
  const watchedStateTransition = useWatch({ control: methods.control, name: 'stateTransition' });
  const hasCustomRecovery = watchedRecovery?.strategy === recoveryStrategy.condition;

  const isFormStateNonRepresentable = isNonRepresentableFormState({
    kind: isAlert ? 'alert' : 'signal',
    recovery: watchedRecovery,
    noData: watchedNoData,
    stateTransition: watchedStateTransition,
  });

  const timeFieldResolutionQuery = useMemo(
    () =>
      getTimeFieldResolutionQuery(
        uiState.childOpen ? sandboxQuery : watchedQuery,
        uiState.queryCommitted || uiState.childOpen
      ),
    [uiState.childOpen, uiState.queryCommitted, sandboxQuery, watchedQuery]
  );

  const handleResolvedTimeFieldChange = useCallback(
    (field: string) => {
      methods.setValue('timeField', field, { shouldDirty: false });
      setSandboxTimeField(field);
    },
    [methods]
  );

  const { timeFieldOptions, isTimeFieldResolved } = useResolveTimeField({
    query: timeFieldResolutionQuery,
    timeField: (uiState.childOpen ? sandboxTimeField : watchedTimeField) ?? '@timestamp',
    onTimeFieldChange: handleResolvedTimeFieldChange,
    http: baseServices.http,
    dataViews: baseServices.dataViews,
    search: baseServices.data.search.search,
    projectRouting: baseServices.cps?.cpsManager?.getDefaultProjectRouting(),
  });

  /*
   * Gate sandbox autoRun on the time field the sandbox actually executes with — not
   * only the form value, which can lead autoRun by one render.
   */
  const sandboxIsTimeFieldResolved = useMemo(
    () =>
      isTimeFieldResolved && timeFieldOptions.some((option) => option.value === sandboxTimeField),
    [isTimeFieldResolved, timeFieldOptions, sandboxTimeField]
  );

  useEffect(() => {
    if (rule || initialQuery === undefined) {
      return;
    }

    if (builderType && !builderParsedFromDiscover) {
      return;
    }

    const prev = prevExternalQueryRef.current;
    if (prev?.query === initialQuery && prev?.esqlVariables === esqlVariables) {
      return;
    }

    const isFirstRun = prev === undefined;
    prevExternalQueryRef.current = { query: initialQuery, esqlVariables };

    if (isFirstRun || isDirtyRef.current || hasBeenEditedRef.current) {
      return;
    }

    const splitQuery = discoverQueryToRuleQuery(inlineResult.query);
    methods.reset({ ...methods.getValues(), query: splitQuery });
    setSandboxQuery(splitQuery);
    dispatch({
      type: getBreachQuery(splitQuery).trim() ? 'COMMIT_QUERY' : 'INVALIDATE_QUERY',
    });
  }, [
    initialQuery,
    esqlVariables,
    inlineResult.query,
    rule,
    methods,
    dispatch,
    builderType,
    builderParsedFromDiscover,
  ]);

  const syncSandbox = useCallback(() => {
    setSandboxQuery(methods.getValues('query'));
    setSandboxRecovery(methods.getValues('recovery'));
    setSandboxTimeField(methods.getValues('timeField'));
  }, [methods]);

  const applyYamlValuesToFormAndSandbox = useCallback(
    (parsed: FormValues): FormValues => {
      const composed = mapYamlFormValuesToComposeFormValues(parsed);
      methods.reset(composed);
      setSandboxQuery(composed.query);
      setSandboxRecovery(composed.recovery);
      setSandboxTimeField(composed.timeField);
      return composed;
    },
    [methods]
  );

  /*
   * Split-query completion for alert and recovery block editors. Registered at
   * the flyout level so providers survive Sandbox (child) open/close cycles and
   * are immune to React Strict Mode double-mount disposal.
   */
  const { onAlertEditorMount, onRecoveryEditorMount, onBaseEditorMount, onSingleEditorMount } =
    useSandboxEditorMounts({ baseQuery: sandboxQuery.base, services: baseServices });

  // Registered once here so providers persist across Sandbox open/close cycles.
  // The query being edited gives the sources lookup its project routing.
  useEsqlAutocomplete(baseServices, uiState.childOpen ? sandboxQuery.base : watchedQuery?.base);

  const isAlertRef = useRef(isAlert);
  isAlertRef.current = isAlert;

  /*
   * The sandbox is unmounted while the confirm is open, so Continue editing
   * mounts a new one under the reregistered parent and EUI registers it again.
   * Query text lives in `sandboxQuery`. If a cascade closed it for real,
   * reopen it once the dialog is gone. isAlert is read via ref so this effect
   * doesn't fire on kind toggles.
   */
  useEffect(() => {
    if (isConfirmCloseVisible || !reopenChildRef.current) {
      return;
    }
    reopenChildRef.current = false;
    /*
     * Still logically open: the confirm render unmounted it and this render
     * mounts it again. OPEN_CHILD would reset the active tab.
     */
    if (childOpenRef.current) {
      return;
    }
    dispatch({
      type: 'OPEN_CHILD',
      isAlert: isAlertRef.current,
      focusedTab: getDefaultOpenTab(
        isAlertRef.current,
        uiState.step,
        hasCustomRecovery,
        uiState.manualSplitEnabled
      ),
    });
  }, [
    flyoutKey,
    isConfirmCloseVisible,
    dispatch,
    hasCustomRecovery,
    uiState.step,
    uiState.manualSplitEnabled,
  ]);

  const handleKindChange = useCallback(
    (kind: 'signal' | 'alert') => {
      // Assemble from committed query — discards any unapplied sandbox edits cleanly.
      const assembled = getBreachQuery(methods.getValues('query'));
      if (kind === 'alert') {
        const alertQuery = splitResultToRuleQuery(assembled).query;
        setSandboxQuery(alertQuery);
        methods.setValue('query', alertQuery, { shouldDirty: true });
        methods.setValue('noData', { strategy: DEFAULT_NO_DATA_STRATEGY }, { shouldDirty: true });
        methods.setValue(
          'recovery',
          { strategy: recoveryStrategy.no_breach },
          { shouldDirty: true }
        );
        setSandboxRecovery({ strategy: recoveryStrategy.no_breach });
      } else {
        // Signal rules carry no breach split, no lifecycle config, no routing tags and no reason.
        const signalQuery: RuleQuery = { base: assembled, breach: { segment: '' } };
        setSandboxQuery(signalQuery);
        methods.setValue('query', signalQuery, { shouldDirty: true });
        methods.setValue('noData', undefined, { shouldDirty: true });
        methods.setValue('recovery', undefined, { shouldDirty: true });
        methods.setValue('metadata.routingTags', undefined, { shouldDirty: true });
        methods.setValue('reason', undefined, { shouldDirty: true });
        setSandboxRecovery(undefined);
      }
      methods.setValue('kind', kind, { shouldDirty: true });
      dispatch({ type: 'KIND_CHANGE', kind });
    },
    [methods, dispatch]
  );

  useEffect(() => {
    if (!isBuilderMode) return;
    const sub = methods.watch((values) => {
      if (values.query) setSandboxQuery(values.query as RuleQuery);
      if (values.recovery) setSandboxRecovery(values.recovery as RuleRecovery);
      if (values.timeField) setSandboxTimeField(values.timeField);
    });
    return () => sub.unsubscribe();
  }, [isBuilderMode, methods]);

  const handleRecoveryTypeChange = useCallback(
    (strategy: RecoveryStrategy) => {
      if (strategy === recoveryStrategy.condition) {
        const committed = methods.getValues('recovery')?.segment ?? '';
        const seeded = committed.trim()
          ? committed
          : guessRecoveryBlock(sandboxQuery.breach.segment);
        const next: RuleRecovery = { strategy, segment: seeded };
        methods.setValue('recovery', next, { shouldDirty: true });
        setSandboxRecovery(next);
        if (!isBuilderMode) {
          dispatch({ type: 'OPEN_CHILD', isAlert, focusedTab: 'recovery' });
        }
      } else {
        /*
         * Drop the condition segment from both the sandbox draft and RHF —
         * a stale block must not survive a strategy change while the sandbox
         * is still open.
         */
        const next: RuleRecovery = { strategy };
        methods.setValue('recovery', next, { shouldDirty: true });
        setSandboxRecovery(next);
        if (builderDefinition?.clearRecovery && builderState !== undefined) {
          /*
           * Clearing recovery is a structural reset of builder state, not a user
           * content edit. Using setBuilderState (not handleBuilderStateChange)
           * keeps hasBeenEditedRef unset so toggling recovery and reverting it
           * does not sticky-dirty the flyout.
           */
          setBuilderState(builderDefinition.clearRecovery(builderState));
        }
        /*
         * Close sandbox in non-YAML mode — prevents a pending Apply from
         * overwriting the recovery type change by writing the stale draft back.
         */
        if (uiState.childOpen && !uiState.yamlMode) {
          dispatch({ type: 'CLOSE_CHILD' });
        }
      }
    },
    [
      dispatch,
      methods,
      isAlert,
      isBuilderMode,
      builderDefinition,
      builderState,
      sandboxQuery.breach.segment,
      uiState.childOpen,
      uiState.yamlMode,
    ]
  );

  const isCreate = mode === 'create' || mode === 'clone';
  const isEditing = mode === 'edit';
  /** Create, edit, and clone share the unified ↔ split-tab sandbox toggle. */
  const supportsUnifiedEditorToggle = isCreate || isEditing;
  const title = getFlyoutTitle({
    mode,
    builderType,
    builderDefinition,
    ruleName: watchedRuleName,
  });
  /*
   * EUI re-registers the session whenever flyoutMenuProps.title changes, which
   * closes this flyout and the query sandbox. The heading follows the rule
   * name; the title EUI registered at open stays put.
   */
  const sessionTitleRef = useRef(title);

  const { steps } = getSteps(isAlert, builderType, builderDefinition);
  const currentStep = steps[uiState.step];
  const isLastStep = uiState.step === steps.length - 1;

  // ── YAML mode state ──────────────────────────────────────────────────────
  const [yamlText, setYamlText] = useState(() => {
    if (forceYamlMode) {
      const serialized = serializeFormToYaml(defaultValues);
      yamlBaselineRef.current = serialized;
      return serialized;
    }
    return '';
  });
  yamlTextRef.current = yamlText;
  // Reflects Monaco markers set by the YAML editor's schema validator. Used to
  // disable the Save button while the buffer is invalid.
  const [yamlHasErrors, setYamlHasErrors] = useState(false);
  // The reason template is only checked when the user saves, so its error is shown next to the
  // editor instead of as a marker, and cleared as soon as the YAML changes.
  const [yamlReasonError, setYamlReasonError] = useState<string | null>(null);

  /*
   * Debounced (~300 ms) lenient parse that pushes every YAML keystroke into RHF
   * and mirrors the composed query into the sandbox editing buffer.
   */
  const { run: runYamlParse, cancel: cancelYamlParse } = useDebounceFn((yaml: string) => {
    const result = parseYamlToFormValues(yaml);
    if (result.values) {
      applyYamlValuesToFormAndSandbox(result.values);
    }
  }, YAML_PARSE_DEBOUNCE_OPTIONS);

  const handleSetYamlText = useCallback(
    (yaml: string) => {
      setYamlText(yaml);
      setYamlReasonError(null);
      runYamlParse(yaml);
    },
    [runYamlParse]
  );

  const handleBlurSync = useCallback(
    (values: FormValues) => {
      cancelYamlParse();
      applyYamlValuesToFormAndSandbox(values);
    },
    [cancelYamlParse, applyYamlValuesToFormAndSandbox]
  );

  const handleToggleYamlMode = useCallback(
    (enabled: boolean) => {
      setYamlReasonError(null);
      if (enabled) {
        manualSplitUncommittedRef.current = false;
        if (isDirtyRef.current) {
          hasBeenEditedRef.current = true;
        }
        const serialized = serializeFormToYaml(methods.getValues());
        setYamlText(serialized);
        yamlBaselineRef.current = serialized;
        cancelYamlParse();
        const result = parseYamlToFormValues(serialized);
        if (result.values) {
          applyYamlValuesToFormAndSandbox(result.values);
        }
      } else {
        const yamlWasDirty =
          yamlBaselineRef.current !== null && yamlTextRef.current !== yamlBaselineRef.current;
        yamlBaselineRef.current = null;
        cancelYamlParse();
        const result = parseYamlToFormValues(yamlText);
        if (result.values) {
          const composed = applyYamlValuesToFormAndSandbox(result.values);
          if (getBreachQuery(composed.query).trim()) {
            dispatch({ type: 'COMMIT_QUERY' });
          }
          if (yamlWasDirty) {
            hasBeenEditedRef.current = true;
          }
        }

        const currentValues = methods.getValues();
        if (isNonRepresentableFormState(currentValues)) {
          /* Stay in YAML mode — the Form view has no editor for this shape. */
          return;
        }

        /* Make sure step is realigned when switching back to the rule form from the yaml form */
        const currentKindIsAlert = currentValues.kind === 'alert';
        const stepCount = (
          builderType ? getBuilderStepIds(currentKindIsAlert) : getStepIds(currentKindIsAlert)
        ).length;
        if (uiState.step > stepCount - 1) {
          dispatch({ type: 'SET_STEP', step: stepCount - 1 });
        }
      }
      dispatch({ type: 'SET_YAML_MODE', enabled });
    },
    [
      cancelYamlParse,
      methods,
      yamlText,
      applyYamlValuesToFormAndSandbox,
      dispatch,
      builderType,
      uiState.step,
    ]
  );

  const handleSandboxApply = useCallback(() => {
    /*
     * Create/edit/clone default to a single unified editor on the Alert Condition
     * step — no base/alert tabs. On Apply, derive the base query and alert condition
     * from that unified text via the heuristic split.
     * When the user has opted in to manual split, Apply commits the already-separated
     * base/alert verbatim without running the heuristic.
     */
    const shouldRunHeuristicSplit =
      currentStep?.id === 'alertCondition' &&
      !uiState.yamlMode &&
      isAlert &&
      !uiState.manualSplitEnabled;

    const queryToCommit: RuleQuery = shouldRunHeuristicSplit
      ? splitResultToRuleQuery(getBreachQuery(sandboxQuery)).query
      : sandboxQuery;
    setSandboxQuery(queryToCommit);

    methods.setValue('query', queryToCommit, { shouldDirty: true });
    if (sandboxRecovery) {
      methods.setValue('recovery', sandboxRecovery, { shouldDirty: true });
    }
    methods.setValue('timeField', sandboxTimeField, { shouldDirty: true });
    if (uiState.yamlMode) {
      cancelYamlParse();
      const current = { ...methods.getValues(), query: queryToCommit, timeField: sandboxTimeField };
      const serialized = serializeFormToYaml(current);
      setYamlText(serialized);
      yamlBaselineRef.current = serialized;
    }
    dispatch({ type: 'COMMIT_QUERY' });
    manualSplitUncommittedRef.current = false;
    if (!uiState.yamlMode) {
      dispatch({ type: 'CLOSE_CHILD' });
    }
  }, [
    sandboxQuery,
    sandboxRecovery,
    sandboxTimeField,
    currentStep?.id,
    uiState.yamlMode,
    uiState.manualSplitEnabled,
    isAlert,
    methods,
    dispatch,
    cancelYamlParse,
  ]);

  const handleSubmit = methods.handleSubmit((values) => {
    if (hasValidationErrors) {
      return;
    }
    if (builderType) {
      if (builderDefinition?.validate && !builderDefinition.validate(uiState, builderState)) {
        return;
      }
    }

    if (isCreate) {
      onCreateRule({
        // TODO: Remove this fallback once #308045 makes the reason editable.
        ...(values.kind === 'alert' && initialRule?.reason && { reason: initialRule.reason }),
        ...composeFormToCreateRequest(values, builderType),
      });
    } else if (ruleId && onUpdateRule) {
      onUpdateRule(ruleId, composeFormToUpdateRequest(values, builderType));
    }
  });

  /*
   * YAML "Save" — flush any pending debounce into RHF, then run the shared
   * handleSubmit path so validation + submission use a single pipeline.
   */
  const handleYamlSave = useCallback(() => {
    if (hasValidationErrors || yamlHasErrors) {
      return;
    }
    cancelYamlParse();
    const result = parseYamlToFormValues(yamlText);
    if (result.error !== null) {
      // YAML syntax or shape errors are surfaced inline by the editor's Monaco
      // markers; abort submission so we don't post stale RHF state to the API.
      return;
    }
    // The form field checks the template when it is mounted, but it is not in YAML mode.
    const template = result.values.reason?.template;
    const parsedReason = template === undefined ? undefined : parseReasonTemplate(template);
    if (parsedReason && !parsedReason.valid) {
      setYamlReasonError(parsedReason.message);
      return;
    }
    setYamlReasonError(null);
    applyYamlValuesToFormAndSandbox(result.values);
    // No syncSandbox() here: draft is temporarily stale after methods.reset(), but
    // we're about to submit. On success the flyout closes; on failure the user is still
    // in YAML mode and handleToggleYamlMode(false) will resync when they switch back.
    handleSubmit();
  }, [
    cancelYamlParse,
    yamlText,
    applyYamlValuesToFormAndSandbox,
    handleSubmit,
    hasValidationErrors,
    yamlHasErrors,
  ]);

  const handleNext = useCallback(async () => {
    if (hasValidationErrors) {
      return;
    }
    if (currentStep) {
      const valid = await validateStep(currentStep, methods, uiState, baseServices, builderState);
      if (!valid) return;
    }
    dispatch({ type: 'GO_NEXT', isAlert, isBuilderMode });
  }, [
    hasValidationErrors,
    currentStep,
    methods,
    uiState,
    isAlert,
    isBuilderMode,
    dispatch,
    baseServices,
    builderState,
  ]);

  const handleFinalSubmit = useCallback(async () => {
    if (hasValidationErrors) {
      return;
    }
    if (currentStep) {
      const valid = await validateStep(currentStep, methods, uiState, baseServices, builderState);
      if (!valid) return;
    }
    handleSubmit();
  }, [
    currentStep,
    methods,
    uiState,
    baseServices,
    builderState,
    handleSubmit,
    hasValidationErrors,
  ]);

  const isBuilderStepValid = useMemo(() => {
    if (!currentStep || !isBuilderConditionStepId(currentStep.id)) {
      return true;
    }
    const result = evaluateStepValidation(
      currentStep,
      methods,
      uiState,
      baseServices,
      builderState
    );
    return typeof result === 'boolean' ? result : true;
  }, [currentStep, methods, uiState, baseServices, builderState]);

  const validationCallout = hasValidationErrors ? (
    <>
      <EuiCallOut
        announceOnMount
        color="danger"
        iconType="warning"
        data-test-subj="ruleV2FlyoutValidationErrors"
        title={VALIDATION_ERRORS_TITLE}
      >
        <p>
          <FormattedMessage
            id="xpack.alertingV2.ruleForm.validationErrors.description"
            defaultMessage="The following items must be resolved before this rule can be saved: {names}"
            values={{ names: validationErrors.join(', ') }}
          />
        </p>
      </EuiCallOut>
      <EuiSpacer size="m" />
    </>
  ) : null;

  const sandboxTabs = useMemo<QueryTab[] | undefined>(() => {
    if (!uiState.yamlMode) {
      return getSandboxTabs(isAlert, {
        step: uiState.step,
        hasCustomRecovery,
        manualSplitEnabled: uiState.manualSplitEnabled,
      });
    }
    /*
     * In YAML mode the sandbox stays open (and is forced open for non-representable
     * rules), always with the split tabs so the base and breach blocks stay editable.
     */
    return hasCustomRecovery ? ['base', 'alert', 'recovery'] : ['base', 'alert'];
  }, [uiState.yamlMode, hasCustomRecovery, uiState.step, uiState.manualSplitEnabled, isAlert]);

  const isAlertConditionStep = currentStep?.id === 'alertCondition';

  /*
   * Help text shown above the editor in the create/edit alert flow.
   * - Unified (default): describes the automatic split on Apply.
   * - Manual split: explains that automatic splitting is disabled and tabs are separate.
   * Alert Condition step only — not shown on recovery or later steps.
   */
  const sandboxHelpText =
    isAlert &&
    !isBuilderMode &&
    !uiState.yamlMode &&
    supportsUnifiedEditorToggle &&
    isAlertConditionStep ? (
      uiState.manualSplitEnabled ? (
        <EuiText size="s" color="subdued" data-test-subj="querySandboxManualSplitHelper">
          <FormattedMessage
            id="xpack.alertingV2.composeDiscover.querySandbox.manualSplitHelperText"
            defaultMessage="Define the base query and alert condition separately. Automatic query splitting is disabled in this mode."
          />
        </EuiText>
      ) : (
        <EuiText size="s" color="subdued" data-test-subj="querySandboxUnifiedHelper">
          <FormattedMessage
            id="xpack.alertingV2.composeDiscover.querySandbox.unifiedHelperText"
            defaultMessage="We'll automatically identify the base query and alert condition when you apply changes."
          />
        </EuiText>
      )
    ) : undefined;

  const handleSandboxTabChange = useCallback(
    (tab: QueryTab) => {
      const tabs = sandboxTabs ?? [];

      if (tab === 'alert' && isAlertTabDisabled(tabs, sandboxQuery)) {
        return;
      }

      dispatch({ type: 'SET_TAB', tab });
    },
    [dispatch, sandboxQuery, sandboxTabs]
  );

  /*
   * Opt in to manual split from the sandbox header button.
   * Pre-populates base/alert when the heuristic can split; otherwise puts the
   * entire unified query into the base tab with an empty alert segment (e.g.
   * leading-WHERE-only pipelines where the heuristic cannot isolate a base).
   */
  const handleEnableManualSplit = useCallback(() => {
    setSandboxQuery(enterManualSplitQuery(sandboxQuery));
    manualSplitUncommittedRef.current = true;
    dispatch({ type: 'ENABLE_MANUAL_SPLIT' });
  }, [sandboxQuery, dispatch]);

  /*
   * Opt back in to unified editor from the sandbox header button.
   * Recombines base+alert into one pipeline and re-enables auto-split on Apply.
   */
  const handleDisableManualSplit = useCallback(() => {
    setSandboxQuery(exitManualSplitQuery(sandboxQuery));
    manualSplitUncommittedRef.current = false;
    dispatch({ type: 'DISABLE_MANUAL_SPLIT' });
  }, [sandboxQuery, dispatch]);

  const handleSandboxClose = useCallback(() => {
    /*
     * Unmounting for the confirm, and a late cascade after the reregister
     * timeout, both call this. Leaving childOpen set lets the next render
     * mount a new sandbox once the dialog closes.
     */
    if (confirmPendingRef.current) {
      return;
    }
    if (manualSplitUncommittedRef.current) {
      // Clear manual split before syncing so the next render sees manualSplitEnabled: false.
      dispatch({ type: 'DISABLE_MANUAL_SPLIT' });
      manualSplitUncommittedRef.current = false;
    }
    syncSandbox();
    dispatch({ type: 'CLOSE_CHILD' });
  }, [syncSandbox, dispatch]);

  /*
   * Settings (gear) menu rendered in the sandbox flyout header.
   * Alert Condition step only — not on recovery editing.
   */
  const sandboxHeaderActions = useMemo(() => {
    if (
      isBuilderMode ||
      uiState.yamlMode ||
      !supportsUnifiedEditorToggle ||
      !isAlert ||
      currentStep?.id !== 'alertCondition'
    ) {
      return undefined;
    }
    return (
      <SandboxSettingsMenu
        manualSplitEnabled={uiState.manualSplitEnabled}
        onEnableManualSplit={handleEnableManualSplit}
        onDisableManualSplit={handleDisableManualSplit}
      />
    );
  }, [
    isBuilderMode,
    uiState.yamlMode,
    supportsUnifiedEditorToggle,
    uiState.manualSplitEnabled,
    isAlert,
    currentStep?.id,
    handleEnableManualSplit,
    handleDisableManualSplit,
  ]);

  /*
   * Header row shown above the editor: the helper text plus the Split (gear)
   * control on the right. The gear lives here — outside the editor toolbar —
   * because it acts on how the editor(s) below are rendered (single vs split),
   * so it reads as an outer control rather than part of the editor's own toolbar.
   * `sandboxHelpText` and `sandboxHeaderActions` share the same gate, so they
   * appear (or not) together.
   */
  const sandboxHelpContent = sandboxHelpText ? (
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
      <EuiFlexItem>{sandboxHelpText}</EuiFlexItem>
      {sandboxHeaderActions && <EuiFlexItem grow={false}>{sandboxHeaderActions}</EuiFlexItem>}
    </EuiFlexGroup>
  ) : undefined;

  // Freeze the view toggle while the sandbox is open in FORM mode. In YAML mode the
  // sandbox stays open by design, so the toggle remains enabled (#623 gating table).
  const modeToggleSandboxLocked = uiState.childOpen && !uiState.yamlMode;
  /*
   * Only traps the toggle while already in YAML mode — a non-representable
   * form state reached from Form mode must still be able to open YAML to fix it.
   */
  const yamlLockedByFormState = uiState.yamlMode && isFormStateNonRepresentable;
  const modeToggleDisabled = modeToggleSandboxLocked || yamlLockedByFormState;

  const getModeToggleTooltip = (): string | undefined => {
    if (yamlLockedByFormState) return YAML_ONLY_TOOLTIP;
    if (modeToggleSandboxLocked) return SANDBOX_OPEN_MODE_TOGGLE_TOOLTIP;
    return undefined;
  };

  return (
    <RuleFormProvider services={services} meta={{ layout: 'flyout' }}>
      <FormProvider {...methods}>
        <>
          <EuiFlyout
            key={flyoutKey}
            type="overlay"
            session="start"
            historyKey={historyKey}
            flyoutMenuProps={{ title: sessionTitleRef.current }}
            hasAnimation={isReregistered ? false : undefined}
            onClose={handleRequestClose}
            aria-labelledby={FLYOUT_TITLE_ID}
            size={STACKED_FLYOUT_SIZE}
            minWidth={STACKED_FLYOUT_MIN_WIDTH}
            resizable
            data-test-subj="composeDiscoverFlyout"
            data-flyout-key={flyoutKey}
          >
            <EuiFlyoutHeader hasBorder>
              <EuiTitle size="s" id={FLYOUT_TITLE_ID} css={flyoutTitleCss}>
                <h2 title={title} css={flyoutTitleTextCss}>
                  {title}
                </h2>
              </EuiTitle>

              <EuiFlexGroup
                justifyContent="spaceBetween"
                alignItems="center"
                responsive={false}
                style={{ marginTop: 8 }}
              >
                {uiState.yamlMode ? (
                  <EuiFlexItem grow={false}>
                    <EuiBadge color="hollow" data-test-subj="composeDiscoverYamlBadge">
                      {YAML_MODE_BADGE_LABEL}
                    </EuiBadge>
                  </EuiFlexItem>
                ) : (
                  <EuiFlexItem grow>
                    <HorizontalMinimalStepper
                      steps={steps.map((s, i): MinimalStep => ({
                        title: s.title,
                        status: getStepStatus(uiState.step, i),
                      }))}
                    />
                  </EuiFlexItem>
                )}
                {isBuilderMode && (
                  <EuiFlexItem grow={false}>
                    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                      <EuiFlexItem grow={false}>
                        <EuiButton
                          size="s"
                          color="text"
                          iconType="chevronLimitLeft"
                          isDisabled={uiState.childOpen}
                          onClick={() =>
                            dispatch({
                              type: 'OPEN_CHILD_FOR_STEP',
                              step: uiState.step,
                              isAlert,
                              focusedTab: getDefaultOpenTab(
                                isAlert,
                                uiState.step,
                                hasCustomRecovery,
                                uiState.manualSplitEnabled
                              ),
                            })
                          }
                          data-test-subj="ruleBuilderOpenPreview"
                        >
                          {PREVIEW_BUTTON_LABEL}
                        </EuiButton>
                      </EuiFlexItem>
                      {isEditing && onSwitchToEsql ? (
                        <EuiFlexItem grow={false}>
                          <EuiButtonGroup
                            legend={BUILDER_MODE_LEGEND}
                            options={BUILDER_MODE_OPTIONS}
                            idSelected="builder"
                            onChange={(id) => {
                              if (id === 'esql') onSwitchToEsql();
                            }}
                            isIconOnly
                            buttonSize="compressed"
                            data-test-subj="composeDiscoverSwitchToEsql"
                          />
                        </EuiFlexItem>
                      ) : null}
                    </EuiFlexGroup>
                  </EuiFlexItem>
                )}
                {!isBuilderMode && (
                  <EuiFlexItem grow={false}>
                    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                      {uiState.yamlMode && (
                        <EuiFlexItem grow={false}>
                          <EuiButton
                            size="s"
                            color="text"
                            iconType="chevronLimitLeft"
                            isDisabled={uiState.childOpen}
                            onClick={() =>
                              dispatch({
                                type: 'OPEN_CHILD',
                                isAlert,
                                focusedTab: getDefaultOpenTab(
                                  isAlert,
                                  uiState.step,
                                  hasCustomRecovery,
                                  uiState.manualSplitEnabled
                                ),
                              })
                            }
                            data-test-subj="composeDiscoverYamlQuerySandbox"
                          >
                            {QUERY_SANDBOX_LABEL}
                          </EuiButton>
                        </EuiFlexItem>
                      )}
                      <EuiFlexItem grow={false}>
                        <EuiToolTip content={getModeToggleTooltip()}>
                          <EuiButtonGroup
                            legend={EDIT_MODE_LEGEND}
                            options={EDIT_MODE_OPTIONS}
                            idSelected={uiState.yamlMode ? 'yaml' : 'form'}
                            onChange={(id) => handleToggleYamlMode(id === 'yaml')}
                            isIconOnly
                            isDisabled={modeToggleDisabled}
                            buttonSize="compressed"
                            data-test-subj="composeDiscoverEditModeToggle"
                          />
                        </EuiToolTip>
                      </EuiFlexItem>
                    </EuiFlexGroup>
                  </EuiFlexItem>
                )}
              </EuiFlexGroup>
            </EuiFlyoutHeader>

            <EuiFlyoutBody css={uiState.yamlMode ? composeDiscoverYamlFlyoutBodyCss : undefined}>
              {uiState.yamlMode ? (
                <>
                  {validationCallout}
                  {yamlReasonError ? (
                    <>
                      <EuiCallOut
                        announceOnMount
                        color="danger"
                        iconType="warning"
                        data-test-subj="ruleV2FlyoutYamlReasonError"
                        title={VALIDATION_ERRORS_TITLE}
                      >
                        <p>{formatReasonTemplateError(yamlReasonError)}</p>
                      </EuiCallOut>
                      <EuiSpacer size="m" />
                    </>
                  ) : null}
                  <React.Suspense fallback={null}>
                    <LazyYamlRuleForm
                      services={baseServices}
                      yamlText={yamlText}
                      setYamlText={handleSetYamlText}
                      onBlurSync={handleBlurSync}
                      onValidate={setYamlHasErrors}
                      isSubmitting={isSaving}
                      fullHeight
                    />
                  </React.Suspense>
                </>
              ) : (
                <>
                  {validationCallout}
                  <BuilderStateProvider
                    builderState={builderState}
                    setBuilderState={handleBuilderStateChange}
                    initBuilderState={setBuilderState}
                  >
                    <ComposeDiscoverForm
                      state={uiState}
                      dispatch={dispatch}
                      services={baseServices}
                      onRecoveryTypeChange={handleRecoveryTypeChange}
                      onKindChange={handleKindChange}
                      isEditing={isEditing}
                      preserveInitialGrouping={isEditing || Boolean(rule)}
                      builderType={builderType}
                      builderDefinition={builderDefinition}
                    />
                  </BuilderStateProvider>
                </>
              )}
            </EuiFlyoutBody>

            <ComposeDiscoverFooter
              uiState={uiState}
              dispatch={dispatch}
              currentStep={currentStep}
              isLastStep={isLastStep}
              isCreate={isCreate}
              hasValidationErrors={hasValidationErrors}
              yamlHasErrors={yamlHasErrors}
              isBuilderMode={isBuilderMode}
              isBuilderStepValid={isBuilderStepValid}
              isSaving={isSaving}
              onNext={handleNext}
              onFinalSubmit={handleFinalSubmit}
              onYamlSave={handleYamlSave}
            />

            {uiState.childOpen && !isConfirmCloseVisible && (
              <QuerySandboxFlyout
                query={sandboxQuery}
                onQueryChange={isBuilderMode ? undefined : setSandboxQuery}
                recovery={sandboxRecovery}
                onRecoveryChange={isBuilderMode ? undefined : setSandboxRecovery}
                tabs={sandboxTabs}
                timeField={sandboxTimeField}
                onTimeFieldChange={isBuilderMode ? undefined : setSandboxTimeField}
                timeFieldOptions={timeFieldOptions}
                isTimeFieldResolved={sandboxIsTimeFieldResolved}
                dateRange={dateRange}
                onDateRangeChange={setDateRange}
                activeTab={uiState.activeTab}
                onTabChange={handleSandboxTabChange}
                onAlertEditorMount={onAlertEditorMount}
                onRecoveryEditorMount={onRecoveryEditorMount}
                onBaseEditorMount={onBaseEditorMount}
                onSingleEditorMount={onSingleEditorMount}
                onClose={handleSandboxClose}
                helpText={sandboxHelpContent}
                onApply={isBuilderMode ? undefined : handleSandboxApply}
                title={getQuerySandboxTitle(isBuilderMode)}
              />
            )}
          </EuiFlyout>
          {isConfirmCloseVisible && (
            <ConfirmRuleClose onCancel={handleCancelDiscard} onConfirm={handleConfirmDiscard} />
          )}
        </>
      </FormProvider>
    </RuleFormProvider>
  );
}
