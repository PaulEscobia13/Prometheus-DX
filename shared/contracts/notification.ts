import { z } from 'zod';
import { isAllowedPushEndpoint } from '../push-endpoint';
import { ProjectAccessLevelSchema } from './project';

export const NotificationTypeSchema = z.enum([
  'PROJECT_LEAD_ASSIGNED',
  'PROJECT_MEMBER_ACCESS_CHANGED',
  'OUTCOME_ASSIGNED',
  'OUTCOME_JOINED',
  'SUBMISSION_CREATED',
  'REVISION_REQUESTED',
  'OUTCOME_ACCEPTED',
  'OUTCOME_REOPENED',
  'DEPENDENCY_UNLOCKED',
  'VISIWORK_MENTION',
  'PROJECT_CHAT_MENTION',
  'WORK_VERIFICATION',
  'FINANCIAL_REVIEW',
]);

export const NotificationListQuerySchema = z
  .object({
    filter: z.enum(['all', 'unread', 'mentions', 'projects']).default('all'),
  })
  .strict();

const NotificationActorSchema = z.object({
  id: z.string().uuid(),
  fullName: z.string().min(1),
});

const NotificationProjectSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
});

const NotificationOutcomeSchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(1),
});

export const NotificationSchema = z.object({
  id: z.string().uuid(),
  type: NotificationTypeSchema,
  actor: NotificationActorSchema.nullable(),
  project: NotificationProjectSchema.nullable(),
  outcome: NotificationOutcomeSchema.nullable(),
  newAccessLevel: ProjectAccessLevelSchema.nullable(),
  workVerificationMessage: z.string().optional(),
  financialReview: z
    .object({ ventureId: z.string().uuid(), message: z.string() })
    .optional(),
  projectChatMention: z
    .object({
      messageId: z.string().uuid(),
      preview: z.string(),
    })
    .nullable()
    .optional(),
  visiworkMention: z
    .object({
      messageId: z.string().uuid(),
      ventureId: z.string().uuid().nullable(),
      roomLabel: z.string().min(1),
      preview: z.string(),
    })
    .nullable()
    .optional(),
  createdAt: z.string().datetime(),
  readAt: z.string().datetime().nullable(),
});

export const NotificationListResponseSchema = z.object({
  items: z.array(NotificationSchema),
});

export const NotificationUnreadCountResponseSchema = z.object({
  count: z.number().int().nonnegative(),
});

export const NotificationReadResponseSchema = z.object({
  id: z.string().uuid(),
  readAt: z.string().datetime(),
});

export const NotificationReadAllResponseSchema = z.object({
  updatedCount: z.number().int().nonnegative(),
  readAt: z.string().datetime(),
});

export const DevicePushConfigResponseSchema = z.object({
  enabled: z.boolean(),
  applicationServerKey: z.string().min(1).nullable(),
});

export const DevicePushSubscriptionSchema = z
  .object({
    endpoint: z
      .string()
      .url()
      .max(4096)
      .refine(
        isAllowedPushEndpoint,
        'Use a supported HTTPS push service endpoint.',
      ),
    keys: z
      .object({
        p256dh: z.string().min(1).max(1024),
        auth: z.string().min(1).max(1024),
      })
      .strict(),
  })
  .strict();

export const DevicePushSubscriptionResponseSchema = z.object({
  subscribed: z.boolean(),
});

export const ChatPushChannelKeySchema = z.union([
  z.literal('visiwork:general'),
  z
    .string()
    .regex(
      /^visiwork:venture:[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      'Invalid VisiWork venture notification channel.',
    ),
  z
    .string()
    .regex(
      /^project:[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      'Invalid Project notification channel.',
    ),
]);

export const ChatPushPreferenceQuerySchema = z
  .object({
    channelKey: ChatPushChannelKeySchema,
  })
  .strict();

export const ChatPushPreferenceRequestSchema = z
  .object({
    channelKey: ChatPushChannelKeySchema,
    muted: z.boolean(),
  })
  .strict();

export const ChatPushPreferenceResponseSchema = z.object({
  channelKey: ChatPushChannelKeySchema,
  muted: z.boolean(),
});

export const ChatPushMutedChatSchema = z.object({
  channelKey: ChatPushChannelKeySchema,
  kind: z.enum(['visiwork', 'venture', 'project']),
  label: z.string().min(1),
  path: z.string().min(1),
});

export const ChatPushMutedChatsResponseSchema = z.object({
  items: z.array(ChatPushMutedChatSchema),
});

export type NotificationType = z.infer<typeof NotificationTypeSchema>;
export type NotificationListQuery = z.infer<typeof NotificationListQuerySchema>;
export type Notification = z.infer<typeof NotificationSchema>;
export type NotificationListResponse = z.infer<
  typeof NotificationListResponseSchema
>;
export type NotificationUnreadCountResponse = z.infer<
  typeof NotificationUnreadCountResponseSchema
>;
export type NotificationReadResponse = z.infer<
  typeof NotificationReadResponseSchema
>;
export type NotificationReadAllResponse = z.infer<
  typeof NotificationReadAllResponseSchema
>;
export type DevicePushConfigResponse = z.infer<
  typeof DevicePushConfigResponseSchema
>;
export type DevicePushSubscription = z.infer<
  typeof DevicePushSubscriptionSchema
>;
export type DevicePushSubscriptionResponse = z.infer<
  typeof DevicePushSubscriptionResponseSchema
>;
export type ChatPushChannelKey = z.infer<typeof ChatPushChannelKeySchema>;
export type ChatPushPreferenceQuery = z.infer<
  typeof ChatPushPreferenceQuerySchema
>;
export type ChatPushPreferenceRequest = z.infer<
  typeof ChatPushPreferenceRequestSchema
>;
export type ChatPushPreferenceResponse = z.infer<
  typeof ChatPushPreferenceResponseSchema
>;
export type ChatPushMutedChat = z.infer<typeof ChatPushMutedChatSchema>;
export type ChatPushMutedChatsResponse = z.infer<
  typeof ChatPushMutedChatsResponseSchema
>;
