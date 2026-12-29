/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { CoreSetup, CoreStart, Plugin, PluginInitializerContext } from '@kbn/core/public';
import { createFlyoutGroupedAttachmentsRegistry } from '@kbn/agentic-investigations-common';
import { registerEscalationConversationEventUiDefinitions } from './escalations/conversation_events';
import { createOpenInChat } from './hooks/use_open_in_chat';
import { registerInvestigationConversationEventUiDefinitions } from './investigations/conversation_events';
import { registerImpactAttachmentTypes } from './impact/attachments';
import type { AlertSubjectSnapshot } from '../common/subjects/subject';
import { registerSubjectAttachmentTypes } from './subjects/attachments';
import { registerHypothesesAttachmentTypes } from './hypotheses/attachments';
import { registerImpactPublicStepDefinitions } from './impact/step_types';
import { registerInvestigationPublicStepDefinitions } from './investigations/step_types';
import { registerWorkflowExecutionPublicStepDefinitions } from './workflow_execution/step_types';
import { registerTemplate } from './conversation_templates/registry/register_template';
import { escalationTemplate } from './conversation_templates/templates/escalation/register';
import { investigationTemplate } from './conversation_templates/templates/investigation/register';
import type {
  AgenticInvestigationsPublicConfig,
  AgenticInvestigationsPublicPluginSetup,
  AgenticInvestigationsPublicPluginStart,
  AgenticInvestigationsPublicSetupDependencies,
  AgenticInvestigationsPublicStartDependencies,
  ImpactEntityOpener,
  InvestigationOverviewCallout,
  InvestigationRetry,
  AlertFlyoutRegistration,
  ViaFlyoutRegistration,
} from './types';

const LazyInvestigationCardComponent = React.lazy(async () => {
  const { InvestigationCard } =
    await import('./conversation_templates/templates/investigation/card');
  return { default: InvestigationCard };
});

const LazyInvestigationCard: AgenticInvestigationsPublicPluginStart['InvestigationCard'] = (
  props
) =>
  React.createElement(
    React.Suspense,
    { fallback: null },
    React.createElement(LazyInvestigationCardComponent, props)
  );

/**
 * Registers Impact workflow steps, the impact, subject, and hypotheses attachment UI, and the
 * conversation details flyout UI of the `investigation` and `escalation` templates. Escalations,
 * user profiles and the connected investigation components are also consumed directly by a
 * solution's UI.
 */
export class AgenticInvestigationsPublicPlugin implements Plugin<
  AgenticInvestigationsPublicPluginSetup,
  AgenticInvestigationsPublicPluginStart,
  AgenticInvestigationsPublicSetupDependencies,
  AgenticInvestigationsPublicStartDependencies
> {
  private readonly escalationsEnabled: boolean;
  private readonly groupedAttachments = createFlyoutGroupedAttachmentsRegistry();
  private impactEntityOpener: ImpactEntityOpener | undefined;
  private readonly alertFlyouts = new Map<string, AlertFlyoutRegistration>();
  private readonly viaFlyouts = new Map<string, ViaFlyoutRegistration>();
  private readonly overviewCallouts = new Map<string, InvestigationOverviewCallout>();
  private readonly retries = new Map<string, InvestigationRetry>();

  constructor(context: PluginInitializerContext<AgenticInvestigationsPublicConfig>) {
    this.escalationsEnabled = context.config.get().escalations.enabled;
  }

  setup(
    _core: CoreSetup,
    { workflowsExtensions }: AgenticInvestigationsPublicSetupDependencies
  ): AgenticInvestigationsPublicPluginSetup {
    registerImpactPublicStepDefinitions(workflowsExtensions);
    registerInvestigationPublicStepDefinitions(workflowsExtensions);
    registerWorkflowExecutionPublicStepDefinitions(workflowsExtensions);
    return {
      registerFlyoutGroupedAttachment: this.groupedAttachments.register,
      registerAlertFlyout: (source, registration) => {
        this.alertFlyouts.set(source, registration);
      },
      registerViaFlyout: (locatorId, registration) => {
        this.viaFlyouts.set(locatorId, registration);
      },
    };
  }

  start(
    core: CoreStart,
    startDeps: AgenticInvestigationsPublicStartDependencies
  ): AgenticInvestigationsPublicPluginStart {
    const { agentBuilder } = startDeps;
    // Read where a subject renders, so a solution can register after this plugin starts.
    const getAlertFlyout = (source?: string, snapshot?: AlertSubjectSnapshot) => {
      const registration = source ? this.alertFlyouts.get(source) : undefined;
      return registration && (registration.canOpen?.(snapshot) ?? true)
        ? registration.Component
        : undefined;
    };
    const getViaFlyout = (locatorId: string) => {
      const registration = this.viaFlyouts.get(locatorId);
      return registration && (registration.canOpen?.() ?? true)
        ? registration.Component
        : undefined;
    };
    if (agentBuilder) {
      registerImpactAttachmentTypes(agentBuilder, () => this.impactEntityOpener);
      registerInvestigationConversationEventUiDefinitions(agentBuilder.conversationEvents);
      if (this.escalationsEnabled) {
        registerEscalationConversationEventUiDefinitions({
          conversationEvents: agentBuilder.conversationEvents,
          openInChat: createOpenInChat({ application: core.application, agentBuilder }),
        });
      }
      registerSubjectAttachmentTypes(agentBuilder, {
        // The alert flyout renders shared alerting components that read core and their plugins
        // from this context, so core is passed whole.
        ...core,
        share: startDeps.share,
        data: startDeps.data,
        dataViews: startDeps.dataViews,
        expressions: startDeps.expressions,
        spaces: startDeps.spaces,
        unifiedDocViewer: startDeps.unifiedDocViewer,
        charts: startDeps.charts,
        getAlertFlyout,
        getViaFlyout,
      });
      registerHypothesesAttachmentTypes(agentBuilder);
      registerTemplate({
        core,
        startDeps: { ...startDeps, agentBuilder, getAlertFlyout, getViaFlyout },
        // Escalations are AlertZero-only for now: without them there is no escalation template,
        // and the investigation template has no escalate action.
        escalationsEnabled: this.escalationsEnabled,
        groupedAttachments: this.groupedAttachments,
        getImpactEntityOpener: () => this.impactEntityOpener,
        getOverviewCallout: (agentId) => this.overviewCallouts.get(agentId),
        getRetry: (agentId) => this.retries.get(agentId),
        templates: this.escalationsEnabled
          ? [investigationTemplate, escalationTemplate]
          : [investigationTemplate],
      });
    }
    return {
      registerImpactEntityOpener: (opener) => {
        this.impactEntityOpener = opener;
      },
      registerInvestigationOverviewCallout: (agentId, callout) => {
        this.overviewCallouts.set(agentId, callout);
        return () => {
          if (this.overviewCallouts.get(agentId) === callout) {
            this.overviewCallouts.delete(agentId);
          }
        };
      },
      registerInvestigationRetry: (agentId, retry) => {
        this.retries.set(agentId, retry);
        return () => {
          if (this.retries.get(agentId) === retry) {
            this.retries.delete(agentId);
          }
        };
      },
      InvestigationCard: LazyInvestigationCard,
    };
  }

  stop() {
    this.impactEntityOpener = undefined;
    this.alertFlyouts.clear();
    this.viaFlyouts.clear();
    this.overviewCallouts.clear();
  }
}
