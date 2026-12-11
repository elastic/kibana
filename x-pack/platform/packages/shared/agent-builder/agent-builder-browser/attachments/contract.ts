/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import type { Observable } from 'rxjs';
import type { EuiButtonColor, IconType } from '@elastic/eui';
import type {
  UnknownAttachment,
  AttachmentVersion,
  UpdateOriginResponse,
  ScreenContextAttachmentData,
  VersionedAttachment,
} from '@kbn/agent-builder-common/attachments';

/**
 * Where an action is shown in the attachment header, which renders a split button.
 * The first `PRIMARY` action is the main button; without one, the first `SECONDARY` action
 * is (or a lone action). All other actions go in the menu next to it.
 */
export enum ActionButtonType {
  PRIMARY = 'primary',
  SECONDARY = 'secondary',
}

export type AttachmentPreviewState = 'none' | 'preview_available' | 'previewing';
/**
 * Props passed to custom attachment content renderers.
 */
export interface AttachmentRenderProps<TAttachment extends UnknownAttachment = UnknownAttachment> {
  /** The attachment to render */
  attachment: TAttachment;
  /** Whether the attachment is being rendered in a sidebar context */
  isSidebar: boolean;
  /** Data from the screen context attachment, if present in the conversation */
  screenContext?: ScreenContextAttachmentData;
  /** Callback to open the agent builder sidebar with the current conversation loaded. */
  openSidebarConversation?: () => void;
}

/** Props passed to attachment renderers in the conversation details flyout. */
export interface ConversationDetailsRenderProps<
  TAttachment extends UnknownAttachment = UnknownAttachment,
> {
  /** The attachment to render, with version data selected by the consumer. */
  attachment: TAttachment;
}

/**
 * Callbacks available to canvas content renderers.
 */
export interface CanvasRenderCallbacks {
  /** Register action buttons to display in the canvas header */
  registerActionButtons: (buttons: ActionButton[]) => void;
  /** Update the attachment's origin reference (e.g., after saving to library) */
  updateOrigin: (origin: string) => Promise<UpdateOriginResponse | undefined>;
  /** Close the canvas (expanded flyout view) */
  closeCanvas: () => void;
  /**
   * Sends a message to the agent as the user, in the conversation this canvas belongs to, exactly
   * as if it was typed in the input: it is shown in the conversation and starts an agent round.
   * Use it to hand the conversation back to the agent after a canvas action finished.
   * Undefined in hosts without a conversation input.
   */
  sendMessage?: (message: string) => void;
  /**
   * Optional callback for externally-controlled inline preview state.
   * Use to mark an attachment as currently previewed outside canvas.
   */
  setPreviewState?: (previewState: AttachmentPreviewState) => void;
}

/**
 * Callbacks available to inline content renderers.
 */
export interface InlineRenderCallbacks {
  /** Register action buttons to display in the inline attachment header */
  registerActionButtons: (buttons: ActionButton[]) => void;
}

/**
 * Parameters passed when requesting action buttons for an inline-rendered attachment.
 */
export interface GetActionButtonsParams<TAttachment extends UnknownAttachment = UnknownAttachment> {
  /** The attachment for which to provide action buttons */
  attachment: TAttachment;
  /** Whether the attachment is being rendered in a sidebar context */
  isSidebar: boolean;
  /** Whether the attachment is being rendered in canvas mode (expanded flyout view) */
  isCanvas: boolean;
  /** Id of the agent the current conversation is using, when known. */
  agentId?: string;
  /** Function to update the attachment's origin reference */
  updateOrigin: (origin: string) => Promise<UpdateOriginResponse | undefined>;
  /** Callback to open the attachment in canvas mode (expanded flyout view). Undefined when already in canvas mode. */
  openCanvas?: () => void;
  /** Callback to dismiss the canvas. Undefined when not in canvas mode. */
  closeCanvas?: () => void;
  /** Callback to open the agent builder sidebar with the current conversation loaded. */
  openSidebarConversation?: () => void;
}

/**
 * Action button definition for inline-rendered attachments.
 */
export interface ActionButton {
  /** Button label text */
  label: string;
  /** Optional icon to display in the button (EUI icon name or custom React element) */
  icon?: IconType;
  /** Whether this is the primary action button */
  type: ActionButtonType;
  /**
   * Optional EUI button color override (defaults to 'text').
   * Only applies when the action is the main button of the header; actions shown in the
   * menu of the split button ignore it.
   */
  color?: EuiButtonColor;
  /** Whether the action is currently unavailable */
  disabled?: boolean;
  /** Optional explanation shown when a disabled action remains visible */
  disabledReason?: string;
  /**
   * Optional URL. When provided, the button renders as an anchor (`<a href>`)
   * so it honors native browser behaviors like middle-click and cmd-click /
   * "Open in new tab" from the context menu.
   */
  href?: string;
  /**
   * When true, the link opens in a new browser tab. Only applies when `href`
   * is set; `rel="noopener noreferrer"` is added automatically.
   */
  openInNewTab?: boolean;
  /**
   * Handler function called when the button is clicked.
   */
  handler: () => void | Promise<void>;
}

/**
 * Parameters passed to attachment lifecycle hooks.
 */
export interface AttachmentLifecycleParams<
  TAttachment extends UnknownAttachment = UnknownAttachment,
> {
  /** Returns the current attachment state */
  getAttachment: () => TAttachment;
  /** Update the attachment's origin reference (e.g., after saving to library) */
  updateOrigin: (origin: string) => Promise<UpdateOriginResponse | undefined>;
}

/**
 * Parameters passed to the `getHeader` resolver.
 */
export interface GetHeaderParams<TAttachment extends UnknownAttachment = UnknownAttachment> {
  /** The attachment being rendered in the header. */
  attachment: TAttachment;
}

/**
 * Color variants for the attachment header and card border.
 * Each name maps to the matching EUI color tokens, so dark mode keeps working.
 */
export type HeaderColor = 'primary' | 'danger' | 'warning';

/**
 * Return value of the `getHeader` resolver.
 */
export interface HeaderData {
  /**
   * Optional color variant, tinting the header and the card border by attachment type.
   * Omitted: the default plain header and border.
   */
  color?: HeaderColor;
  /** Optional icon to display in the attachment header next to the title. */
  icon?: IconType;
  /** Optional secondary line rendered under the attachment title. */
  subtitle?: string;
  /** Optional badges rendered in the attachment header next to the title. */
  badges?: HeaderBadge[];
}

/**
 * Badge definition for rendering in the attachment header next to the title.
 * Maps directly onto `EuiBadge`'s props.
 */
export interface HeaderBadge {
  /** Badge content. */
  label: string;
  /** Optional EUI badge color (e.g. 'hollow', 'success', 'warning', 'accent'). */
  color?: string;
  /** Optional icon to display alongside the label. */
  iconType?: IconType;
}

/**
 * UI definition for rendering attachments of a specific type.
 */
export interface AttachmentUIDefinition<TAttachment extends UnknownAttachment = UnknownAttachment> {
  /**
   * Returns a human-readable label for the attachment.
   */
  getLabel: (attachment: TAttachment) => string;
  /**
   * Returns the icon type to display for the attachment pill (pre-send chip).
   */
  getIcon?: () => IconType;
  /**
   * Returns a URL (or data URL) to use as a thumbnail image for the attachment.
   * When provided, renders an <img> instead of an EuiIcon in the pill icon slot.
   */
  getThumbnail?: (attachment: TAttachment) => string | undefined;
  /**
   * Returns header metadata (icon, subtitle, badges) for the attachment header
   * (inline / canvas). Omitted fields fall back to their defaults (no icon, no
   * subtitle, no badges).
   */
  getHeader?: (params: GetHeaderParams<TAttachment>) => HeaderData;
  /**
   * Optional custom click handler for attachment pills.
   * When provided, pills will invoke this instead of the default behavior.
   */
  onClick?: (args: { attachment: TAttachment; version?: AttachmentVersion }) => void;
  /**
   * Optional custom content renderer for inline attachment display.
   * When provided, attachments can be rendered inline in the conversation
   * using the <render_attachment> tag.
   *
   * The `callbacks` object provides:
   * - `registerActionButtons`: dynamically register action buttons in the inline header
   */
  renderInlineContent?: (
    props: AttachmentRenderProps<TAttachment>,
    callbacks?: InlineRenderCallbacks
  ) => ReactNode;
  /** Render attachment content in the conversation details flyout. */
  renderConversationDetailsContent?: (
    props: ConversationDetailsRenderProps<TAttachment>
  ) => ReactNode;
  /**
   * Optional preferred width for the canvas flyout when opened in full-screen context.
   * Accepts any valid CSS width value (e.g. `'600px'`, `'40vw'`).
   * Defaults to `'50vw'` when not specified, and is capped at `'50vw'`.
   * Has no effect in sidebar context or on narrow viewports.
   */
  canvasWidth?: string;
  /**
   * When true, the canvas content starts right below the flyout header, with no
   * top padding. Use it for content that fills the whole body (e.g. a graph).
   */
  canvasHideTopPadding?: boolean;
  /**
   * Optional custom content renderer for canvas mode (expanded flyout view).
   * When provided, attachments can be opened in an expanded view via action buttons.
   *
   * The `props` object includes `openSidebarConversation` for opening the sidebar with the current conversation.
   *
   * The `callbacks` object provides:
   * - `registerActionButtons`: dynamically register action buttons in the canvas header
   * - `updateOrigin`: link by-value attachments to persistent storage after saving
   */
  renderCanvasContent?: (
    props: AttachmentRenderProps<TAttachment>,
    callbacks: CanvasRenderCallbacks
  ) => ReactNode;
  /**
   * Optional function to provide action buttons for inline-rendered attachments.
   * Buttons will appear alongside or below the rendered content.
   */
  getActionButtons?: (params: GetActionButtonsParams<TAttachment>) => ActionButton[];
  /** Optional preview state of the inline card, e.g. `previewing` while the app shows it. */
  getPreviewState$?: (attachment: TAttachment) => Observable<AttachmentPreviewState>;
  /**
   * Optional max-width (in px) for the inline attachment panel.
   * When provided, the outer panel will not exceed this width.
   */
  getMaxWidth?: (attachment: TAttachment) => number | undefined;
}

/**
 * Result of a `list` call on the browser client.
 */
export interface ListAttachmentsResult {
  results: VersionedAttachment[];
  total_token_estimate: number;
}

/**
 * Arguments for {@link AttachmentBrowserClient.create}.
 */
export interface CreateAttachmentArgs {
  conversationId: string;
  id?: string;
  type: string;
  data?: unknown;
  origin?: string;
  description?: string;
  hidden?: boolean;
}

/**
 * Arguments for {@link AttachmentBrowserClient.get}.
 */
export interface GetAttachmentArgs {
  conversationId: string;
  attachmentId: string;
}

/**
 * Arguments for {@link AttachmentBrowserClient.update}.
 */
export interface UpdateAttachmentArgs {
  conversationId: string;
  attachmentId: string;
  data?: unknown;
  description?: string;
}

/**
 * Arguments for {@link AttachmentBrowserClient.delete}.
 */
export interface DeleteAttachmentArgs {
  conversationId: string;
  attachmentId: string;
  permanent?: boolean;
}

/**
 * Arguments for {@link AttachmentBrowserClient.list}.
 */
export interface ListAttachmentsArgs {
  conversationId: string;
  includeDeleted?: boolean;
}

/**
 * A client for the AgentBuilder attachment HTTP APIs.
 * Obtain via {@link AttachmentServiceStartContract.getClient}.
 */
export interface AttachmentBrowserClient {
  create(args: CreateAttachmentArgs): Promise<VersionedAttachment>;
  get(args: GetAttachmentArgs): Promise<VersionedAttachment>;
  update(args: UpdateAttachmentArgs): Promise<VersionedAttachment>;
  delete(args: DeleteAttachmentArgs): Promise<void>;
  list(args: ListAttachmentsArgs): Promise<ListAttachmentsResult>;
}

/**
 * Public-facing contract for the attachment service.
 */
export interface AttachmentServiceStartContract {
  /**
   * Registers a UI definition for a specific attachment type.
   *
   * @param attachmentType - The unique identifier for the attachment type
   * @param definition - The UI definition for rendering this attachment type
   */
  addAttachmentType: <TAttachment extends UnknownAttachment = UnknownAttachment>(
    attachmentType: string,
    definition: AttachmentUIDefinition<TAttachment>
  ) => void;

  /**
   * Retrieves the UI definition for a specific attachment type.
   *
   * @param attachmentType - The type identifier to look up
   * @returns The UI definition if registered, undefined otherwise
   */
  getAttachmentUiDefinition: <TAttachment extends UnknownAttachment = UnknownAttachment>(
    attachmentType: string
  ) => AttachmentUIDefinition<TAttachment> | undefined;

  /**
   * Returns a client for interacting with attachment HTTP APIs.
   */
  getClient(): AttachmentBrowserClient;
}
