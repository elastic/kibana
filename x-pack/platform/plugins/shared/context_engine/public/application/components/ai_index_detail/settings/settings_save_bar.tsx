/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBottomBar,
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiText,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

/** A part of the Settings tab with changes the tab's save bar saves together with the others. */
export interface SaveBarSection {
  id: string;
  /** Sections save in this order, so a later one can rely on an earlier one. */
  order: number;
  /** How many changes it holds. */
  dirtyCount: number;
  /** Whether its changes can be saved as they are. */
  canSave: boolean;
  /** Resolves to whether it saved; it shows its own error. */
  save: () => Promise<boolean>;
  discard: () => void;
}

interface SaveBarContextValue {
  setSection: (section: SaveBarSection) => void;
  removeSection: (id: string) => void;
  /** The id of the section whose save failed, until it is saved or discarded. */
  failedSectionId: string | undefined;
  /** Whether the bar is saving, so a section can hold its controls still. */
  isSaving: boolean;
}

const SaveBarContext = createContext<SaveBarContextValue | undefined>(undefined);

const unsavedChangesLabel = (count: number) =>
  i18n.translate('xpack.contextEngine.settingsSaveBar.unsavedChanges', {
    defaultMessage: '{count, plural, one {# unsaved change} other {# unsaved changes}}',
    values: { count },
  });

const discardLabel = i18n.translate('xpack.contextEngine.settingsSaveBar.discard', {
  defaultMessage: 'Discard',
});

const saveLabel = i18n.translate('xpack.contextEngine.settingsSaveBar.save', {
  defaultMessage: 'Save changes',
});

const barAriaLabel = i18n.translate('xpack.contextEngine.settingsSaveBar.ariaLabel', {
  defaultMessage: 'Unsaved changes to the settings',
});

/**
 * Holds the sections of the Settings tab and shows one fixed save bar while any has unsaved
 * changes. Save runs the sections in order and stops at the first one that fails, so what saved
 * stays saved and the rest stays unsaved.
 */
export const SettingsSaveBarProvider = ({ children }: { children: ReactNode }) => {
  const [sections, setSections] = useState<Record<string, SaveBarSection>>({});
  const [failedSectionId, setFailedSectionId] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);
  const sectionsRef = useRef(sections);
  sectionsRef.current = sections;

  const setSection = useCallback((section: SaveBarSection) => {
    setSections((current) => ({ ...current, [section.id]: section }));
  }, []);
  const removeSection = useCallback((id: string) => {
    setSections(({ [id]: _removed, ...rest }) => rest);
  }, []);

  const dirty = useMemo(
    () =>
      Object.values(sections)
        .filter(({ dirtyCount }) => dirtyCount > 0)
        .sort((a, b) => a.order - b.order),
    [sections]
  );
  const dirtyCount = dirty.reduce((total, { dirtyCount: count }) => total + count, 0);
  const canSave = dirty.every((section) => section.canSave);

  const saveAll = async () => {
    setIsSaving(true);
    setFailedSectionId(undefined);
    try {
      for (const { id } of dirty) {
        // The latest version of the section: an earlier save can change what a later one sends.
        const section = sectionsRef.current[id];
        if (section && section.dirtyCount > 0 && !(await section.save())) {
          setFailedSectionId(id);
          return;
        }
      }
    } finally {
      setIsSaving(false);
    }
  };

  const discardAll = () => {
    setFailedSectionId(undefined);
    for (const section of dirty) {
      section.discard();
    }
  };

  const value = useMemo(
    () => ({ setSection, removeSection, failedSectionId, isSaving }),
    [setSection, removeSection, failedSectionId, isSaving]
  );

  return (
    <SaveBarContext.Provider value={value}>
      {children}
      {dirtyCount > 0 && (
        <EuiBottomBar
          paddingSize="s"
          aria-label={barAriaLabel}
          data-test-subj="contextAiIndexSettingsSaveBar"
        >
          <EuiFlexGroup justifyContent="spaceBetween" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiText size="s" color="ghost" data-test-subj="contextAiIndexSettingsSaveBarCount">
                <p>{unsavedChangesLabel(dirtyCount)}</p>
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiFlexGroup gutterSize="s" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty
                    color="text"
                    size="s"
                    onClick={discardAll}
                    isDisabled={isSaving}
                    data-test-subj="contextAiIndexSettingsSaveBarDiscard"
                  >
                    {discardLabel}
                  </EuiButtonEmpty>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiButton
                    color="success"
                    fill
                    size="s"
                    iconType="check"
                    onClick={saveAll}
                    isLoading={isSaving}
                    isDisabled={!canSave}
                    data-test-subj="contextAiIndexSettingsSaveBarSave"
                  >
                    {saveLabel}
                  </EuiButton>
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiBottomBar>
      )}
    </SaveBarContext.Provider>
  );
};

/**
 * Registers a section with the tab's save bar while it is mounted. Outside a provider it does
 * nothing, so a panel can also be used on its own.
 */
export const useSaveBarSection = (section: SaveBarSection) => {
  const context = useContext(SaveBarContext);
  const setSection = context?.setSection;
  const removeSection = context?.removeSection;
  const { id, order, dirtyCount, canSave } = section;
  // The bar calls the latest save and discard through these, so a panel need not memoize them.
  const latest = useRef(section);
  latest.current = section;
  const save = useCallback(() => latest.current.save(), []);
  const discard = useCallback(() => latest.current.discard(), []);

  useEffect(() => {
    setSection?.({ id, order, dirtyCount, canSave, save, discard });
  }, [setSection, id, order, dirtyCount, canSave, save, discard]);
  useEffect(() => () => removeSection?.(id), [removeSection, id]);

  return { isFailed: context?.failedSectionId === id, isSaving: context?.isSaving === true };
};
