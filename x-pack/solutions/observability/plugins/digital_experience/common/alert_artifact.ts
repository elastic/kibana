/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RuleResponse } from '@kbn/alerting-v2-schemas';
import { ENVIRONMENT_ALL_VALUE } from '@kbn/apm-types';
import { lazySchema, z } from '@kbn/zod/v4';
import {
  ALERT_TEMPLATE_IDS,
  DIGITAL_EXPERIENCE_VIEW_ARTIFACT_TYPE,
  type AlertTemplateId,
  type CreateAlertRuleInput,
} from './types/alerts';

export { DIGITAL_EXPERIENCE_VIEW_ARTIFACT_TYPE };
export const DIGITAL_EXPERIENCE_VIEW_ARTIFACT_ID = 'digital-experience-view' as const;

export const MAX_VIEW_ARTIFACT_VIEW_PATH_LENGTH = 16_384;
const MAX_VIEW_ARTIFACT_SERVICE_LENGTH = 256;
const MAX_VIEW_ARTIFACT_ENVIRONMENT_LENGTH = 256;

/**
 * Strict, bounded Zod schema registered with Universal Alerting's artifact type
 * registry for Digital Experience rule link-back metadata.
 */
export const digitalExperienceViewArtifactDataSchema = lazySchema(() =>
  z
    .object({
      service_name: z.string().min(1).max(MAX_VIEW_ARTIFACT_SERVICE_LENGTH),
      template_id: z.enum(ALERT_TEMPLATE_IDS),
      view_path: z.string().min(1).max(MAX_VIEW_ARTIFACT_VIEW_PATH_LENGTH),
      environment: z.string().min(1).max(MAX_VIEW_ARTIFACT_ENVIRONMENT_LENGTH).optional(),
      is_mobile: z.boolean().optional(),
    })
    .strict()
);

export type DigitalExperienceViewArtifactData = z.infer<
  typeof digitalExperienceViewArtifactDataSchema
>;

export interface DigitalExperienceViewArtifact {
  id: typeof DIGITAL_EXPERIENCE_VIEW_ARTIFACT_ID;
  type: typeof DIGITAL_EXPERIENCE_VIEW_ARTIFACT_TYPE;
  data: DigitalExperienceViewArtifactData;
}

const isMobileTemplate = (templateId: AlertTemplateId): boolean =>
  templateId === 'mobile_crash_free_sessions' || templateId === 'mobile_freeze_rate';

/** Builds the `digital_experience.view` artifact attached to a Digital Experience rule. */
export const buildDigitalExperienceViewArtifact = (
  input: Pick<CreateAlertRuleInput, 'serviceName' | 'templateId' | 'environment'>,
  viewPath: string
): DigitalExperienceViewArtifact => {
  const environment =
    input.environment && input.environment !== ENVIRONMENT_ALL_VALUE
      ? input.environment.slice(0, MAX_VIEW_ARTIFACT_ENVIRONMENT_LENGTH)
      : undefined;
  return {
    id: DIGITAL_EXPERIENCE_VIEW_ARTIFACT_ID,
    type: DIGITAL_EXPERIENCE_VIEW_ARTIFACT_TYPE,
    data: {
      service_name: input.serviceName.slice(0, MAX_VIEW_ARTIFACT_SERVICE_LENGTH),
      template_id: input.templateId,
      view_path: viewPath.slice(0, MAX_VIEW_ARTIFACT_VIEW_PATH_LENGTH),
      ...(environment ? { environment } : {}),
      ...(isMobileTemplate(input.templateId) ? { is_mobile: true } : {}),
    },
  };
};

/** Reads and validates the `digital_experience.view` artifact from a rule, if present. */
export const readDigitalExperienceViewArtifact = (
  artifacts: RuleResponse['artifacts']
): DigitalExperienceViewArtifactData | undefined => {
  const raw = artifacts?.find(
    (artifact) => artifact.type === DIGITAL_EXPERIENCE_VIEW_ARTIFACT_TYPE
  );
  if (!raw) {
    return undefined;
  }
  const parsed = digitalExperienceViewArtifactDataSchema.safeParse(raw.data);
  return parsed.success ? parsed.data : undefined;
};
