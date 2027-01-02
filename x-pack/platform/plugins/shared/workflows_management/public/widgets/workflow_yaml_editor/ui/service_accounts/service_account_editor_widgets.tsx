/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiOutsideClickDetector, EuiPanel } from '@elastic/eui';
import { css } from '@emotion/react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { monaco } from '@kbn/code-editor';
import { i18n } from '@kbn/i18n';
import { useQueryClient } from '@kbn/react-query';
import type { ServiceAccountPickerStatus } from '@kbn/security-plugin/public';
import { findRunAsMode } from '@kbn/workflows';
import { RunAsPanel } from './run_as_panel';
import { ServiceAccountDetails } from './service_account_details';
import type { WorkflowServiceAccount } from '../../../../entities/service_accounts';
import { useKibana } from '../../../../hooks/use_kibana';
import {
  createServiceAccountSuggestion,
  getRunAsValue,
} from '../../lib/service_accounts/service_account_editor';
import type { ServiceAccountSuggestion } from '../../lib/service_accounts/service_account_editor';
import { useServiceAccountEditor } from '../hooks/use_service_account_editor';

type Popup =
  | { kind: 'runAs'; position: monaco.IPosition; yaml: string; version: number }
  | {
      kind: 'suggestions';
      position: monaco.IPosition;
      suggestions: ServiceAccountSuggestion[];
      selected: number;
      accountId: string;
      status: ServiceAccountPickerStatus;
      filtered: boolean;
    }
  | { kind: 'details'; position: monaco.IPosition; account: WorkflowServiceAccount };

export const ServiceAccountEditorWidgets = ({
  editor,
}: {
  editor: monaco.editor.IStandaloneCodeEditor | null;
}) => {
  const accounts = useServiceAccountEditor();
  const { cloud, notifications, serverless, security, securityUi, workflowsManagement } =
    useKibana().services;
  const modesEnabled = workflowsManagement?.runAsModesEnabled;
  const queryClient = useQueryClient();
  const [creation, setCreation] = useState<{
    model: monaco.editor.ITextModel;
    version: number;
    position: monaco.IPosition;
  } | null>(null);
  const [popup, setPopup] = useState<Popup | null>(null);
  const popupRef = useRef(popup);
  popupRef.current = popup;
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const chooseRef = useRef<(suggestion: ServiceAccountSuggestion) => void>(() => {});
  const closeTimer = useRef<ReturnType<typeof setTimeout>>();
  const closeRef = useRef<() => void>(() => {});
  const retryRef = useRef<() => void>(() => {});
  const appliedYaml = useRef<string>();
  const dismissRef = useRef<() => void>(() => {});
  const widget = useMemo<monaco.editor.IContentWidget | null>(
    () =>
      node
        ? {
            getId: () => 'workflows.serviceAccount',
            getDomNode: () => node,
            allowEditorOverflow: true,
            suppressMouseDown: true,
            getPosition: () =>
              popupRef.current
                ? {
                    position: popupRef.current.position,
                    preference: [
                      monaco.editor.ContentWidgetPositionPreference.BELOW,
                      monaco.editor.ContentWidgetPositionPreference.ABOVE,
                    ],
                  }
                : null,
          }
        : null,
    [node]
  );

  useEffect(() => {
    if (!editor?.getModel() || (!modesEnabled && !accounts.isEnabled())) return;
    const element = document.createElement('div');
    setNode(element);
    return () => {
      clearTimeout(closeTimer.current);
      setNode(null);
    };
  }, [editor, accounts, modesEnabled]);

  useEffect(() => {
    if (!editor || !widget) return;
    editor.addContentWidget(widget);
    return () => editor.removeContentWidget(widget);
  }, [editor, widget]);

  useEffect(() => {
    if (editor && widget) editor.layoutContentWidget(widget);
  }, [editor, widget, popup]);

  useEffect(() => {
    if (!editor || !node) return;
    const pickerVisible = editor.createContextKey<boolean>(
      'workflowServiceAccountPickerVisible',
      false
    );
    const popupVisible = editor.createContextKey<boolean>(
      'workflowServiceAccountPopupVisible',
      false
    );
    const valueFocused = editor.createContextKey<boolean>(
      'workflowServiceAccountValueFocused',
      false
    );
    let completionGeneration = 0;
    let hoverGeneration = 0;
    let filterByTypedValue = false;
    let hoverTimer: ReturnType<typeof setTimeout>;
    let completionTimer: ReturnType<typeof setTimeout>;
    let dismissed = false;
    let hoverSuppressed = false;
    const originalHover = editor.getOption(monaco.editor.EditorOption.hover);
    const originalQuickSuggestions = editor.getOption(monaco.editor.EditorOption.quickSuggestions);
    const originalSuggestOnTrigger = editor.getOption(
      monaco.editor.EditorOption.suggestOnTriggerCharacters
    );
    let suggestionSuppressed = false;
    const restoreSuggestions = () => {
      if (!suggestionSuppressed) return;
      suggestionSuppressed = false;
      editor.updateOptions({
        quickSuggestions: originalQuickSuggestions,
        suggestOnTriggerCharacters: originalSuggestOnTrigger,
      });
    };
    const restoreHover = () => {
      if (!hoverSuppressed) return;
      hoverSuppressed = false;
      editor.updateOptions({ hover: originalHover });
    };
    const closeDetails = () => {
      hoverGeneration++;
      clearTimeout(hoverTimer);
      if (popupRef.current?.kind === 'details') {
        popupVisible.set(false);
        setPopup(null);
      }
      restoreHover();
    };
    const close = () => {
      completionGeneration++;
      hoverGeneration++;
      clearTimeout(hoverTimer);
      pickerVisible.set(false);
      popupVisible.set(false);
      setPopup(null);
      restoreHover();
    };
    closeRef.current = close;
    dismissRef.current = () => {
      dismissed = true;
      close();
      editor.focus();
    };
    const complete = async (refresh = false, loadingMore = false) => {
      clearTimeout(completionTimer);
      const previous = popupRef.current;
      const keptSelection =
        loadingMore && previous?.kind === 'suggestions' ? previous.selected : undefined;
      const model = editor.getModel();
      const position = editor.getPosition();
      const value = model && position && getRunAsValue(model, position);
      const eligible =
        !!value &&
        !editor.getOption(monaco.editor.EditorOption.readOnly) &&
        (editor.hasTextFocus() || node.contains(document.activeElement));
      valueFocused.set(Boolean(value));
      if (!eligible || !model || !position || !value) {
        dismissed = false;
        filterByTypedValue = false;
        restoreSuggestions();
        // The initial completion check can run after the pointer reaches the badge.
        if (popupRef.current) close();
        return;
      }
      if (!suggestionSuppressed) {
        suggestionSuppressed = true;
        editor.updateOptions({ quickSuggestions: false, suggestOnTriggerCharacters: false });
      }
      editor.trigger('serviceAccounts', 'hideSuggestWidget', {});
      if (dismissed) return;
      hoverGeneration++;
      clearTimeout(hoverTimer);
      restoreHover();
      const version = model.getVersionId();
      const current = ++completionGeneration;
      if (modesEnabled) {
        hoverGeneration++;
        clearTimeout(hoverTimer);
        popupVisible.set(true);
        setPopup({
          kind: 'runAs',
          position: { lineNumber: value.range.startLineNumber, column: value.range.startColumn },
          yaml: model.getValue(),
          version,
        });
        return;
      }
      const query = filterByTypedValue ? value.id.toLocaleLowerCase() : '';
      if (keptSelection === undefined) {
        pickerVisible.set(false);
        popupVisible.set(true);
        setPopup({
          kind: 'suggestions',
          position: { lineNumber: value.range.startLineNumber, column: value.range.startColumn },
          suggestions: [],
          selected: 0,
          accountId: value.id,
          status: 'loading',
          filtered: Boolean(query),
        });
      }
      const result = await accounts.completionProvider.provideCompletionItems(
        model,
        position,
        {
          get isCancellationRequested() {
            return current !== completionGeneration;
          },
          onCancellationRequested: () => ({ dispose() {} }),
        },
        refresh
      );
      if (
        current !== completionGeneration ||
        model.isDisposed() ||
        model.getVersionId() !== version
      )
        return;
      const suggestions =
        result?.suggestions.filter(
          ({ account }) =>
            !account ||
            `${account.name} ${account.id} ${account.description ?? ''}`
              .toLocaleLowerCase()
              .includes(query)
        ) ?? [];
      if (!result) {
        close();
        return;
      }
      if (result.loadMoreFailed) {
        notifications.toasts.addDanger(
          i18n.translate('workflows.editor.loadMoreServiceAccountsErrorMessage', {
            defaultMessage: 'Unable to load more service accounts.',
          })
        );
      }
      pickerVisible.set(suggestions.length > 0);
      popupVisible.set(true);
      setPopup({
        kind: 'suggestions',
        position: { lineNumber: value.range.startLineNumber, column: value.range.startColumn },
        suggestions,
        selected: Math.min(
          keptSelection ??
            Math.max(
              0,
              suggestions.findIndex(({ account }) => account?.id === value.id)
            ),
          Math.max(0, suggestions.length - 1)
        ),
        accountId: value.id,
        status: result.error ?? 'ready',
        filtered: Boolean(query),
      });
    };
    retryRef.current = () => {
      editor.focus();
      clearTimeout(completionTimer);
      void complete(true);
    };
    const queueCompletion = () => {
      clearTimeout(completionTimer);
      close();
      completionTimer = setTimeout(complete, 100);
    };
    chooseRef.current = (suggestion) => {
      if (editor.getOption(monaco.editor.EditorOption.readOnly)) return;
      if (!suggestion.account) {
        accounts.loadMore();
        void complete(false, true);
        return;
      }
      dismissed = true;
      close();
      editor.pushUndoStop();
      editor.executeEdits('serviceAccount', [
        {
          range: monaco.Range.lift(
            'startLineNumber' in suggestion.range ? suggestion.range : suggestion.range.replace
          ),
          text: suggestion.insertText,
        },
      ]);
      dismissed = true;
      editor.pushUndoStop();
      editor.focus();
    };
    const move = (delta: number) => {
      setPopup((previous) =>
        previous?.kind === 'suggestions' && previous.suggestions.length > 0
          ? {
              ...previous,
              selected:
                (previous.selected + delta + previous.suggestions.length) %
                previous.suggestions.length,
            }
          : previous
      );
    };
    const action = (
      id: string,
      keybindings: number[],
      run: () => void,
      precondition = 'workflowServiceAccountPickerVisible'
    ) =>
      editor.addAction({
        id: `workflows.serviceAccount.${id}`,
        label: id,
        keybindings,
        precondition,
        run,
      });
    const disposables = [
      editor.onDidChangeConfiguration((event) => {
        if (event.hasChanged(monaco.editor.EditorOption.readOnly)) queueCompletion();
      }),
      editor.onMouseDown((event) => {
        const model = editor.getModel();
        const position = event.target.position;
        if (model && position && getRunAsValue(model, position)) {
          dismissed = false;
          filterByTypedValue = false;
          queueCompletion();
        }
      }),
      editor.onDidChangeCursorPosition(({ reason }) => {
        if (reason === monaco.editor.CursorChangeReason.Explicit) filterByTypedValue = false;
        queueCompletion();
      }),
      editor.onDidChangeModelContent(({ isFlush, isUndoing, isRedoing }) => {
        // Redux applies the panel edit to Monaco after the popup has closed.
        dismissed =
          appliedYaml.current !== undefined &&
          editor.getModel()?.getValue() === appliedYaml.current;
        appliedYaml.current = undefined;
        filterByTypedValue = !dismissed && !isFlush && !isUndoing && !isRedoing;
        queueCompletion();
      }),
      editor.onDidFocusEditorText(() => {
        filterByTypedValue = false;
        clearTimeout(closeTimer.current);
        queueCompletion();
      }),
      editor.onDidBlurEditorText(() => {
        // Access controls and the service account flyout render in portals. The Run as
        // panel uses outside-click detection instead of relying on DOM focus containment.
        if (modesEnabled) return;
        closeTimer.current = setTimeout(() => {
          if (!node.contains(document.activeElement)) close();
        }, 150);
      }),
      editor.onDidChangeModel(() => {
        appliedYaml.current = undefined;
        dismissed = false;
        filterByTypedValue = false;
        close();
        restoreSuggestions();
      }),
      editor.onDidScrollChange(({ scrollTopChanged, scrollLeftChanged }) => {
        if (scrollTopChanged || scrollLeftChanged) close();
      }),
      action(
        'focusControls',
        [monaco.KeyMod.Shift + monaco.KeyCode.Tab],
        () => node.querySelector<HTMLElement>('a[href], button:not(:disabled)')?.focus(),
        'workflowServiceAccountPopupVisible'
      ),
      action('next', [monaco.KeyCode.DownArrow], () => move(1)),
      action('previous', [monaco.KeyCode.UpArrow], () => move(-1)),
      action('accept', [monaco.KeyCode.Enter, monaco.KeyCode.Tab], () => {
        const current = popupRef.current;
        if (current?.kind === 'suggestions' && current.suggestions[current.selected])
          chooseRef.current(current.suggestions[current.selected]);
      }),
      action(
        'dismiss',
        [monaco.KeyCode.Escape],
        () => {
          dismissed = true;
          close();
        },
        'workflowServiceAccountPopupVisible'
      ),
      action(
        'suggest',
        [monaco.KeyMod.CtrlCmd + monaco.KeyCode.Space],
        () => {
          dismissed = false;
          filterByTypedValue = false;
          void complete();
        },
        'workflowServiceAccountValueFocused && !editorReadonly'
      ),
      action(
        'details',
        [
          monaco.KeyMod.chord(
            monaco.KeyMod.CtrlCmd + monaco.KeyCode.KeyK,
            monaco.KeyMod.CtrlCmd + monaco.KeyCode.KeyI
          ),
        ],
        () => {
          const model = editor.getModel();
          const position = editor.getPosition();
          if (!model || !position) return;
          if (modesEnabled && findRunAsMode(getRunAsValue(model, position)?.id ?? '')) return;
          close();
          const current = hoverGeneration;
          void accounts.getAccountAtPosition(model, position).then((details) => {
            if (current === hoverGeneration && details) {
              popupVisible.set(true);
              setPopup({ kind: 'details', account: details.account, position });
            }
          });
        },
        'workflowServiceAccountValueFocused'
      ),
      editor.onMouseMove((event) => {
        clearTimeout(hoverTimer);
        clearTimeout(closeTimer.current);
        if (
          popupRef.current?.kind === 'suggestions' ||
          popupRef.current?.kind === 'runAs' ||
          node.contains(event.target.element)
        )
          return;
        const model = editor.getModel();
        const position = event.target.position;
        const value = model && position && getRunAsValue(model, position);
        if (!value?.id || !model || !position || (modesEnabled && findRunAsMode(value.id))) {
          hoverGeneration++;
          if (popupRef.current?.kind === 'details')
            closeTimer.current = setTimeout(closeDetails, 200);
          restoreHover();
          return;
        }
        hoverSuppressed = true;
        editor.updateOptions({ hover: { enabled: monaco.editor.ShowLightbulbIconMode.Off } });
        const current = ++hoverGeneration;
        const version = model.getVersionId();
        hoverTimer = setTimeout(async () => {
          const details = await accounts.getAccountAtPosition(model, position);
          if (current !== hoverGeneration || model.isDisposed() || model.getVersionId() !== version)
            return;
          if (details) {
            popupVisible.set(true);
            setPopup({
              kind: 'details',
              account: details.account,
              position: {
                lineNumber: value.range.startLineNumber,
                column: value.range.startColumn,
              },
            });
          } else restoreHover();
        }, 250);
      }),
      editor.onMouseLeave(() => {
        hoverGeneration++;
        clearTimeout(hoverTimer);
        closeTimer.current = setTimeout(closeDetails, 250);
      }),
    ];
    queueCompletion();
    return () => {
      completionGeneration++;
      hoverGeneration++;
      clearTimeout(hoverTimer);
      clearTimeout(completionTimer);
      clearTimeout(closeTimer.current);
      disposables.forEach((disposable) => disposable.dispose());
      pickerVisible.reset();
      popupVisible.reset();
      valueFocused.reset();
      restoreSuggestions();
      restoreHover();
      setPopup(null);
    };
  }, [editor, node, accounts, notifications, modesEnabled]);

  useEffect(() => {
    node?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [node, popup]);

  const flyout =
    creation &&
    securityUi.components.getCreateServiceAccount({
      onClose: () => {
        setCreation(null);
        editor?.focus();
      },
      onCreated: (account) => {
        void queryClient.invalidateQueries({ queryKey: ['workflows', 'serviceAccounts'] });
        setCreation(null);
        // A create response must never overwrite another workflow or a changed draft.
        if (
          !editor ||
          editor.getModel() !== creation.model ||
          creation.model.isDisposed() ||
          creation.model.getVersionId() !== creation.version ||
          editor.getOption(monaco.editor.EditorOption.readOnly)
        )
          return;
        const value = getRunAsValue(creation.model, monaco.Position.lift(creation.position));
        if (!value) return;
        chooseRef.current(
          createServiceAccountSuggestion(creation.model, value.range, {
            ...account,
            enabled: true,
            assumable: true,
          })
        );
      },
    });
  if (!node || !popup) return flyout;
  if (popup.kind === 'runAs') {
    return createPortal(
      <EuiOutsideClickDetector onOutsideClick={() => closeRef.current()}>
        <EuiPanel
          paddingSize="m"
          hasShadow
          data-test-subj="serviceAccountEditorPopup"
          css={css({
            width: 460,
            maxWidth: 'calc(100vw - 32px)',
            // Monaco anchors the picker above or below a line, including at mid-viewport.
            maxHeight: 'min(640px, calc(50vh - 32px))',
            overflowY: 'auto',
          })}
          onKeyDown={(event: React.KeyboardEvent<HTMLDivElement>) => {
            if (event.key === 'Escape' && !event.defaultPrevented) {
              event.preventDefault();
              event.stopPropagation();
              dismissRef.current();
            }
          }}
        >
          <RunAsPanel
            key={popup.version}
            editorYaml={popup.yaml}
            onApplyYaml={(yaml) => {
              appliedYaml.current = yaml;
            }}
            onClose={() => dismissRef.current()}
          />
        </EuiPanel>
      </EuiOutsideClickDetector>,
      node
    );
  }
  return (
    <>
      {flyout}
      {createPortal(
        <EuiPanel
          paddingSize={popup.kind === 'details' ? 'm' : 'none'}
          hasShadow
          data-test-subj="serviceAccountEditorPopup"
          onFocusCapture={() => clearTimeout(closeTimer.current)}
          onBlurCapture={() => {
            closeTimer.current = setTimeout(() => {
              if (!node.contains(document.activeElement) && !editor?.hasTextFocus())
                closeRef.current();
            }, 150);
          }}
          onKeyDown={(event: React.KeyboardEvent<HTMLDivElement>) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              dismissRef.current();
            }
          }}
          onMouseEnter={() => clearTimeout(closeTimer.current)}
          onMouseLeave={() => {
            // The cursor-anchored picker must outlive a pointer-leave; only hover opened the details.
            if (popup.kind !== 'details') return;
            closeTimer.current = setTimeout(() => {
              if (!node.contains(document.activeElement)) closeRef.current();
            }, 250);
          }}
          css={css({
            width: popup.kind === 'details' ? 340 : 440,
            maxWidth: 'calc(100vw - 32px)',
            maxHeight: 320,
            ...(popup.kind === 'suggestions'
              ? { display: 'flex', flexDirection: 'column', overflow: 'hidden' }
              : { overflowY: 'auto' }),
          })}
        >
          {popup.kind === 'details' ? (
            <ServiceAccountDetails
              account={popup.account}
              environment={{
                isServerless: cloud?.isServerlessEnabled ?? Boolean(serverless),
                projectName: cloud?.serverless.projectName,
                projectId: cloud?.serverless.projectId,
                projectType: cloud?.serverless.projectType,
              }}
            />
          ) : (
            securityUi.components.getServiceAccountPicker({
              selectedId: popup.accountId,
              activeIndex: popup.selected,
              onActiveIndexChange: (selected) =>
                setPopup((current) =>
                  current?.kind === 'suggestions' ? { ...current, selected } : current
                ),
              onSelect: (account) => {
                if (!account) return;
                const suggestion = popup.suggestions.find(
                  (entry) => entry.account?.id === account.id
                );
                if (suggestion) chooseRef.current(suggestion);
              },
              directory: {
                accounts: popup.suggestions.flatMap((entry) =>
                  entry.account ? [entry.account] : []
                ),
                status: popup.status,
                filtered: popup.filtered,
                hasMore: popup.suggestions.some((entry) => !entry.account),
                onRetry: () => retryRef.current(),
                onLoadMore: () => {
                  const suggestion = popup.suggestions.find((entry) => !entry.account);
                  if (suggestion) chooseRef.current(suggestion);
                },
              },
              onClose: () => dismissRef.current(),
              onCreate: () => {
                const model = editor?.getModel();
                if (!model || !accounts.isEnabled() || !security.serviceAccounts.canCreate())
                  return;
                setCreation({ model, version: model.getVersionId(), position: popup.position });
                dismissRef.current();
              },
            })
          )}
        </EuiPanel>,
        node
      )}
    </>
  );
};
