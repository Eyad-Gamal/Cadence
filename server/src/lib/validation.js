import { z } from 'zod';
import { normalizeRoomCode } from './crypto.js';

export const roomCodeSchema = z
  .string()
  .trim()
  .transform((v) => normalizeRoomCode(v))
  .refine((v) => /^[A-Z0-9]{3}-[A-Z0-9]{3}-[A-Z0-9]{3}$/.test(v), {
    message: 'Room code must follow the format ABC-DEF-GHI.',
  });

// --- REST Auth Schemas ---
export const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(120),
  email: z.string().trim().toLowerCase().email('Please provide a valid email address.').max(255),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(128, 'Password must be at most 128 characters.'),
  avatarUrl: z
    .string()
    .trim()
    .max(512)
    .refine((u) => {
      try {
        const parsed = new URL(u);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        return false;
      }
    }, 'Avatar URL must be a valid http(s) URL.')
    .optional()
    .nullable(),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Please provide a valid email address.'),
  password: z.string().min(1, 'Password is required.').max(128),
});

// --- REST Room Schemas ---
export const createRoomSchema = z.object({
  title: z.string().trim().min(1, 'Room title is required.').max(160),
  password: z
    .string()
    .max(128)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  waitingRoomEnabled: z.boolean().optional().default(false),
  whiteboardLocked: z.boolean().optional().default(false),
});

export const verifyRoomSchema = z.object({
  password: z.string().max(128).optional().default(''),
});

export const roomCodeParamSchema = z.object({
  code: roomCodeSchema,
});

export const roomFileParamsSchema = z.object({
  code: roomCodeSchema,
  fileId: z.coerce.number().int().positive(),
});

export const inviteEmailSchema = z.object({
  email: z.string().trim().toLowerCase().email('Please provide a valid recipient email.').max(254),
  inviteUrl: z.string().trim().url('Please provide a valid invite URL.').max(1024),
  personalNote: z
    .string()
    .trim()
    .max(280, 'Personal note must be 280 characters or fewer.')
    .optional(),
});

export const adminUserIdParamSchema = z.object({
  id: z.coerce.number().int().positive(),
});

export const adminBanUserSchema = z.object({
  banned: z.boolean(),
  reason: z.string().trim().max(300, 'Reason must be 300 characters or fewer.').optional(),
});

export const adminDeleteUserSchema = z
  .object({
    reason: z.string().trim().max(300, 'Reason must be 300 characters or fewer.').optional(),
  })
  .optional()
  .default({});

// --- Socket.io Event Schemas ---
export const mediaStateSchema = z.object({
  audioEnabled: z.boolean().default(true),
  videoEnabled: z.boolean().default(true),
  screenSharing: z.boolean().default(false),
  cameraStreamId: z.string().max(128).nullable().optional(),
  screenStreamId: z.string().max(128).nullable().optional(),
});

export const socketJoinRoomSchema = z.object({
  roomCode: roomCodeSchema,
  mediaState: mediaStateSchema.optional(),
});

export const socketWebrtcOfferSchema = z.object({
  targetSocketId: z.string().min(1).max(128),
  sdp: z.object({
    type: z.enum(['offer', 'answer', 'pranswer', 'rollback']),
    sdp: z.string().min(1).max(200_000),
  }),
});

export const socketWebrtcAnswerSchema = z.object({
  targetSocketId: z.string().min(1).max(128),
  sdp: z.object({
    type: z.enum(['offer', 'answer', 'pranswer', 'rollback']),
    sdp: z.string().min(1).max(200_000),
  }),
});

export const socketWebrtcIceSchema = z.object({
  targetSocketId: z.string().min(1).max(128),
  candidate: z
    .object({
      candidate: z.string().max(4096),
      sdpMid: z.string().max(256).nullable().optional(),
      sdpMLineIndex: z.number().int().min(0).max(65535).nullable().optional(),
      usernameFragment: z.string().max(256).nullable().optional(),
    })
    .nullable()
    .optional(),
});

export const socketToggleMediaSchema = z.object({
  audioEnabled: z.boolean(),
  videoEnabled: z.boolean(),
  screenSharing: z.boolean(),
  cameraStreamId: z.string().max(128).nullable().optional(),
  screenStreamId: z.string().max(128).nullable().optional(),
});

export const socketWhiteboardDrawSchema = z.object({
  x0: z.number().min(0).max(1),
  y0: z.number().min(0).max(1),
  x1: z.number().min(0).max(1),
  y1: z.number().min(0).max(1),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{3,8}$/, 'Color must be a valid hex value.'),
  size: z.number().min(1).max(64),
  tool: z.enum(['pen', 'highlighter', 'line', 'rect', 'circle', 'eraser']),
  strokeId: z.string().min(1).max(100),
});

export const socketWhiteboardUndoSchema = z
  .object({
    strokeId: z.string().min(1).max(100).optional(),
  })
  .optional()
  .default({});

export const socketChatMessageSchema = z.object({
  content: z.string().min(1, 'Message cannot be empty.').max(16000),
  iv: z.string().max(128).optional().nullable(),
  e2eeClient: z.boolean().optional().default(false),
});

export const socketTargetSchema = z.object({
  targetSocketId: z.string().min(1).max(128),
});

export const socketHostServerMuteSchema = z.object({
  targetSocketId: z.string().min(1).max(128),
  muted: z.boolean(),
});

export const socketHostServerCameraSchema = z.object({
  targetSocketId: z.string().min(1).max(128),
  disabled: z.boolean(),
});

export const socketHostMuteAllSchema = z.object({}).optional().default({});

export const socketToggleWhiteboardSchema = z.object({
  locked: z.boolean(),
});

export function formatZodError(error) {
  return error.issues
    .map((issue) => {
      const pathStr = issue.path.length ? `${issue.path.join('.')}: ` : '';
      return `${pathStr}${issue.message}`;
    })
    .join('; ');
}
