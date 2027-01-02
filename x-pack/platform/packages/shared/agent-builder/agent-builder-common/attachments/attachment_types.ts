/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';

/**
 * List of internal / built-in attachment types.
 *
 * The list is not fixed, as contributors can add their own attachment types.
 */
export enum AttachmentType {
  screenContext = 'screen_context',
  text = 'text',
  esql = 'esql',
  connector = 'connector',
  image = 'image',
  binary = 'binary',
}

interface AttachmentDataMap {
  [AttachmentType.esql]: EsqlAttachmentData;
  [AttachmentType.text]: TextAttachmentData;
  [AttachmentType.screenContext]: ScreenContextAttachmentData;
  [AttachmentType.connector]: ConnectorAttachmentData;
  [AttachmentType.image]: ImageAttachmentData;
  [AttachmentType.binary]: BinaryAttachmentData;
}

export const esqlAttachmentDataSchema = z.object({
  query: z.string(),
  description: z.string().optional(),
});

/**
 * Data for an esql attachment.
 */
export interface EsqlAttachmentData {
  /** the esql query */
  query: string;
  /** optional description of the query */
  description?: string;
}

export const textAttachmentDataSchema = lazySchema(() =>
  z.object({
    content: z.string(),
    name: z.string().max(1024).optional(),
  })
);

/**
 * Data for a text attachment.
 */
export interface TextAttachmentData {
  /** text content of the attachment */
  content: string;
  /** file name with extension: of an uploaded file, or set by the agent */
  name?: string;
}

export const screenContextTimeRangeSchema = z.object({
  from: z.string(),
  to: z.string(),
});

export interface TimeRange {
  from: string;
  to: string;
}

export const screenContextAttachmentDataSchema = z
  .object({
    url: z.string().optional(),
    app: z.string().optional(),
    description: z.string().optional(),
    time_range: screenContextTimeRangeSchema.optional(),
    additional_data: z.record(z.string(), z.string()).optional(),
  })
  .check((ctx) => {
    // at least one of the fields must be present
    const data = ctx.value;
    if (!data.url && !data.app && !data.description && !data.additional_data) {
      ctx.issues.push({
        code: 'custom',
        message: 'At least one of url, app, description, or additional_data must be present',
        input: data,
      });
    }
  });

/**
 * Data for a screen context attachment.
 */
export interface ScreenContextAttachmentData {
  /** current url */
  url?: string;
  /** kibana app name */
  app?: string;
  /** app description */
  description?: string;
  /** the currently active time range */
  time_range?: TimeRange;
  /** arbitrary additional context data */
  additional_data?: Record<string, string>;
}

/**
 * Tag prefix used to associate tools with their parent connector instance.
 * A tool tagged `connector:<connectorId>` belongs to that connector.
 */
export const CONNECTOR_TAG_PREFIX = 'connector:';

export const connectorAttachmentDataSchema = lazySchema(() =>
  z.object({
    connector_id: z.string(),
    connector_name: z.string(),
    connector_type: z.string(),
    /** Explicit allowlist of sub-actions; omit for recommended (isTool) actions. */
    selected_actions: z.array(z.string()).optional(),
    /** Auth type of the connector; omit when unknown. */
    auth_type: z.string().max(100).optional(),
  })
);

/**
 * Data for a connector attachment.
 */
export interface ConnectorAttachmentData {
  /** The saved connector instance ID */
  connector_id: string;
  /** Human-readable connector name */
  connector_name: string;
  /** Action type ID (e.g., ".slack2", ".mcp") */
  connector_type: string;
  /** Explicit allowlist of sub-actions; omit for recommended (isTool) actions. */
  selected_actions?: string[];
  /** Auth type of the connector; omit when unknown. */
  auth_type?: string;
}

export type AttachmentDataOf<Type extends AttachmentType> = AttachmentDataMap[Type];

export const SUPPORTED_IMAGE_MIME_TYPES = ['image/png', 'image/jpeg'] as const;
export type SupportedImageMimeType = (typeof SUPPORTED_IMAGE_MIME_TYPES)[number];

export const CHAT_ATTACHMENT_IMAGES_FILE_KIND = 'chat-attachment-images';

export const MAX_IMAGE_BYTES = 3.5 * 1024 * 1024;

export const MAX_IMAGES_PER_ROUND = 10;

export const imageAttachmentDataSchema = z.object({
  file_id: z.string().max(1024),
  name: z.string().max(1024),
  mime_type: z.enum(SUPPORTED_IMAGE_MIME_TYPES),
});

/**
 * Data for an image attachment.
 */
export interface ImageAttachmentData {
  /** files plugin file id */
  file_id: string;
  /** original filename */
  name: string;
  /** mime type of the image */
  mime_type: SupportedImageMimeType;
}

export const CHAT_ATTACHMENT_BINARIES_FILE_KIND = 'chat-attachment-binaries';

export const SUPPORTED_BINARY_MIME_TYPES = ['application/pdf'] as const;
export type SupportedBinaryMimeType = (typeof SUPPORTED_BINARY_MIME_TYPES)[number];

export const isSupportedBinaryMimeType = (
  value: string | undefined
): value is SupportedBinaryMimeType =>
  SUPPORTED_BINARY_MIME_TYPES.some((mimeType) => mimeType === value);

export const MAX_BINARY_BYTES: Readonly<Record<SupportedBinaryMimeType, number>> = {
  'application/pdf': 10 * 1024 * 1024,
};

export const MAX_BINARY_FILE_KIND_BYTES = Math.max(...Object.values(MAX_BINARY_BYTES));

export const MAX_BINARY_TEXT_LENGTH = 60_000;

export const binaryAttachmentDataSchema = lazySchema(() =>
  z.object({
    file_id: z.string().max(1024),
    name: z.string().max(1024),
    mime_type: z.enum(SUPPORTED_BINARY_MIME_TYPES),
    text: z.string().max(MAX_BINARY_TEXT_LENGTH),
  })
);

/**
 * Data for a binary attachment. The original file stays in the Files API.
 */
export interface BinaryAttachmentData {
  /** files plugin file id */
  file_id: string;
  /** original filename */
  name: string;
  /** mime type of the file */
  mime_type: SupportedBinaryMimeType;
  /** text read from the file. Markdown for PDFs */
  text: string;
}
