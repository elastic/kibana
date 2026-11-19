/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiText,
} from '@elastic/eui';
import type { PublicSkillSummary } from '@kbn/agent-builder-common';
import { AGENT_BUILDER_UI_EBT } from '@kbn/agent-builder-common';
import { AppHeader, AppHeaderLoading, type AppHeaderMenu } from '@kbn/app-header';
import { useQueryClient } from '@kbn/react-query';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useAgentBuilderAgentById } from '../../../hooks/agents/use_agent_by_id';
import { useCanUpdateAgent } from '../../../hooks/agents/use_can_update_agent';
import { useSkillsService } from '../../../hooks/skills/use_skills';
import { useFlyoutState } from '../../../hooks/use_flyout_state';
import { useNavigation } from '../../../hooks/use_navigation';
import { useQueryState } from '../../../hooks/use_query_state';
import { useUiPrivileges } from '../../../hooks/use_ui_privileges';
import { queryKeys } from '../../../query_keys';
import { searchParamNames } from '../../../search_param_names';
import { appPaths } from '../../../utils/app_paths';
import { labels } from '../../../utils/i18n';
import { getActiveSkills, isSkillAutoIncluded } from '../../../utils/tool_selection_utils';
import { PageWrapper } from '../common/page_wrapper';
import { useListDetailPageStyles } from '../common/styles';
import { ActiveSkillRow } from './active_skill_row';
import { SkillCreateFlyout } from './skill_create_flyout';
import { SkillDetailPanel } from './skill_detail_panel';
import { SkillEditFlyout } from './skill_edit_flyout';
import { SkillLibraryPanel } from './skill_library_panel';
import { SkillsCustomizeEmptyState } from './skills_customize_empty_state';
import { useSkillsMutation } from './use_skills_mutation';

const ebt = (action: string) => ({ action, detail: AGENT_BUILDER_UI_EBT.entity.SKILL });

export const AgentSkills: React.FC = () => {
  const { agentId } = useParams<{ agentId: string }>();
  const styles = useListDetailPageStyles();
  const { createAgentBuilderUrl } = useNavigation();
  const queryClient = useQueryClient();

  const { agent, isLoading: agentLoading } = useAgentBuilderAgentById(agentId);
  const { skills: allSkills, isLoading: skillsLoading } = useSkillsService();
  const { manageSkills } = useUiPrivileges();
  const canEditAgent = useCanUpdateAgent({ agent });

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSkillId, setSelectedSkillId] = useQueryState<string>(searchParamNames.skillId);
  const pendingSelectSkillIdRef = useRef<string | null>(null);
  const [editingSkillId, setEditingSkillId] = useState<string | null>(null);
  const [isCreateFlyoutOpen, setIsCreateFlyoutOpen] = useState(false);
  const { handleAddSkill, handleRemoveSkill } = useSkillsMutation({ agent });
  const {
    isOpen: isLibraryOpen,
    openFlyout: openLibrary,
    closeFlyout: closeLibrary,
  } = useFlyoutState();

  const agentSkillIds = useMemo(
    () => agent?.configuration?.skill_ids,
    [agent?.configuration?.skill_ids]
  );

  const agentSkillIdSet = useMemo(
    () => (agentSkillIds ? new Set(agentSkillIds) : undefined),
    [agentSkillIds]
  );

  const enableElasticCapabilities = agent?.configuration?.enable_elastic_capabilities ?? false;

  const autoIncludedBuiltinSkills = useMemo(
    () => allSkills.filter((skill) => isSkillAutoIncluded(skill, enableElasticCapabilities)),
    [allSkills, enableElasticCapabilities]
  );

  const builtinSkillIdSet = useMemo(
    () => new Set(autoIncludedBuiltinSkills.map((skill) => skill.id)),
    [autoIncludedBuiltinSkills]
  );

  const activeSkills = useMemo(() => {
    return getActiveSkills(allSkills, agentSkillIds, enableElasticCapabilities);
  }, [allSkills, agentSkillIds, enableElasticCapabilities]);

  useEffect(() => {
    if (agentLoading || skillsLoading) return;

    // When a newly added skill is pending to be selected. Once it is active, select it.
    if (pendingSelectSkillIdRef.current) {
      const pendingInActive = activeSkills.some((s) => s.id === pendingSelectSkillIdRef.current);
      if (pendingInActive) {
        setSelectedSkillId(pendingSelectSkillIdRef.current);
        pendingSelectSkillIdRef.current = null;
        return;
      }
    }

    // Select first skill when no skill is currently selected, like on first render
    if (!selectedSkillId) {
      if (activeSkills.length > 0) {
        setSelectedSkillId(activeSkills[0].id);
      }
      return;
    }

    // Selected skill is no longer active, for example after deleting a skill
    const selectedSkillNotActive = activeSkills.every((s) => s.id !== selectedSkillId);
    if (selectedSkillNotActive) {
      setSelectedSkillId(activeSkills[0]?.id ?? null);
    }
  }, [activeSkills, selectedSkillId, setSelectedSkillId, agentLoading, skillsLoading]);

  const filteredActiveSkills = useMemo(() => {
    if (!searchQuery.trim()) return activeSkills;
    const lower = searchQuery.toLowerCase();
    return activeSkills.filter(
      (s) => s.name.toLowerCase().includes(lower) || s.description.toLowerCase().includes(lower)
    );
  }, [activeSkills, searchQuery]);

  const handleSelectSkill = (skillId: string) => {
    setSelectedSkillId(skillId);
  };

  const handleRemoveSkillWithReport = (skill: PublicSkillSummary) => {
    handleRemoveSkill(skill);
  };

  const handleToggleSkill = (skill: PublicSkillSummary, isActive: boolean) => {
    if (isSkillAutoIncluded(skill, enableElasticCapabilities)) return;
    if (isActive) {
      handleAddSkill(skill);
    } else {
      handleRemoveSkill(skill);
    }
  };

  const handleRemoveSelectedSkill = () => {
    if (!selectedSkillId) return;
    const skill = activeSkills.find((s) => s.id === selectedSkillId);
    if (skill) {
      if (isSkillAutoIncluded(skill, enableElasticCapabilities)) return;
      handleRemoveSkillWithReport(skill);
    }
  };

  const libraryActiveSkillIdSet = useMemo(() => {
    if (!agentSkillIdSet) {
      return enableElasticCapabilities ? builtinSkillIdSet : new Set<string>();
    }
    if (enableElasticCapabilities) return new Set([...agentSkillIdSet, ...builtinSkillIdSet]);
    return agentSkillIdSet;
  }, [agentSkillIdSet, enableElasticCapabilities, builtinSkillIdSet]);

  const showCustomizeEmptyState = activeSkills.length === 0 && !searchQuery.trim();

  const isLoading = agentLoading || skillsLoading;

  if (isLoading) {
    return (
      <PageWrapper>
        <AppHeaderLoading menu={{ buttonCount: 1, hasPrimary: true }} />
        <EuiFlexGroup alignItems="center" justifyContent="center" css={styles.loadingSpinner}>
          <EuiLoadingSpinner size="xl" />
        </EuiFlexGroup>
      </PageWrapper>
    );
  }

  const skillModals = (
    <>
      {isLibraryOpen ? (
        <SkillLibraryPanel
          onClose={closeLibrary}
          allSkills={allSkills}
          activeSkillIdSet={libraryActiveSkillIdSet}
          onToggleSkill={handleToggleSkill}
          enableElasticCapabilities={enableElasticCapabilities}
          builtinSkillIdSet={builtinSkillIdSet}
        />
      ) : null}
      {editingSkillId ? (
        <SkillEditFlyout
          skillId={editingSkillId}
          onClose={() => setEditingSkillId(null)}
          onSaved={() => {
            queryClient.invalidateQueries({ queryKey: queryKeys.skills.byId(editingSkillId) });
            setSelectedSkillId(editingSkillId);
          }}
        />
      ) : null}
      {isCreateFlyoutOpen ? (
        <SkillCreateFlyout
          onClose={() => setIsCreateFlyoutOpen(false)}
          onSkillCreated={(skill) =>
            handleAddSkill(skill, {
              onSuccess: () => {
                pendingSelectSkillIdRef.current = skill.id;
              },
            })
          }
        />
      ) : null}
    </>
  );

  const menu: AppHeaderMenu = {
    items: [
      {
        id: 'manageAllSkills',
        label: labels.agentSkills.manageAllSkills,
        iconType: 'gear',
        href: createAgentBuilderUrl(appPaths.manage.skills),
        testId: 'agentSkillsManageAllButton',
      },
    ],
    ...(canEditAgent
      ? {
          primaryActionItem: {
            id: 'addSkill',
            label: labels.agentSkills.addSkillButton,
            iconType: 'plusCircle',
            testId: 'agentSkillsAddButton',
            items: [
              {
                id: 'importFromLibrary',
                label: labels.agentSkills.importFromLibraryMenuItem,
                iconType: 'download',
                testId: 'agentSkillsImportFromLibraryMenuItem',
                ebt: ebt(AGENT_BUILDER_UI_EBT.action.agentCustomization.ENTITY_ADD_FROM_LIBRARY),
                run: openLibrary,
              },
              ...(manageSkills
                ? [
                    {
                      id: 'createSkill',
                      label: labels.agentSkills.createSkillMenuItem,
                      iconType: 'pencil',
                      testId: 'agentSkillsCreateMenuItem',
                      ebt: ebt(AGENT_BUILDER_UI_EBT.action.agentCustomization.ENTITY_CREATE_NEW),
                      run: () => setIsCreateFlyoutOpen(true),
                    },
                  ]
                : []),
            ],
          },
        }
      : {}),
  };

  return (
    <PageWrapper>
      {showCustomizeEmptyState ? (
        <>
          <AppHeader title={labels.skills.title} />
          <SkillsCustomizeEmptyState canEditAgent={canEditAgent} onOpenLibrary={openLibrary} />
        </>
      ) : (
        <>
          <AppHeader
            title={labels.skills.title}
            description={labels.agentSkills.pageDescription}
            menu={menu}
          />

          <EuiFlexGroup gutterSize="none" responsive={false} css={styles.body}>
            <EuiFlexItem grow={false} css={styles.searchColumn}>
              <div css={styles.searchInputWrapper}>
                <EuiFieldSearch
                  placeholder={labels.agentSkills.searchActiveSkillsPlaceholder}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  incremental
                  fullWidth
                />
              </div>

              <EuiFlexGroup direction="column" gutterSize="xs" css={styles.scrollableList}>
                {filteredActiveSkills.length === 0 ? (
                  <EuiText size="s" color="subdued" textAlign="center">
                    <p>
                      {searchQuery.trim()
                        ? labels.agentSkills.noActiveSkillsMatchMessage
                        : labels.agentSkills.noActiveSkillsMessage}
                    </p>
                  </EuiText>
                ) : (
                  filteredActiveSkills.map((skill) => (
                    <EuiFlexItem key={skill.id} grow={false}>
                      <ActiveSkillRow
                        skill={skill}
                        isSelected={selectedSkillId === skill.id}
                        onSelect={(s) => handleSelectSkill(s.id)}
                        onRemove={handleRemoveSkillWithReport}
                        isAutoIncluded={isSkillAutoIncluded(skill, enableElasticCapabilities)}
                        canEditAgent={canEditAgent}
                      />
                    </EuiFlexItem>
                  ))
                )}
              </EuiFlexGroup>
            </EuiFlexItem>

            <EuiFlexItem css={styles.detailPanelWrapper}>
              {selectedSkillId ? (
                <SkillDetailPanel
                  skillId={selectedSkillId}
                  onEdit={() => setEditingSkillId(selectedSkillId)}
                  onRemove={handleRemoveSelectedSkill}
                  isAutoIncluded={activeSkills.some(
                    (skill) =>
                      skill.id === selectedSkillId &&
                      isSkillAutoIncluded(skill, enableElasticCapabilities)
                  )}
                  canEditAgent={canEditAgent}
                  canManageSkills={manageSkills}
                />
              ) : (
                <EuiFlexGroup
                  justifyContent="center"
                  alignItems="center"
                  css={styles.noSelectionPlaceholder}
                >
                  <EuiText size="s" color="subdued">
                    {labels.agentSkills.noSkillSelectedMessage}
                  </EuiText>
                </EuiFlexGroup>
              )}
            </EuiFlexItem>
          </EuiFlexGroup>
        </>
      )}

      {skillModals}
    </PageWrapper>
  );
};
