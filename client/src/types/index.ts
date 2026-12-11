export interface User {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  createdAt: string;
  isAdmin?: boolean;
  emailVerifiedAt?: string | null;
}

export interface AuthSessionState {
  user: User;
  emailVerificationRequired?: boolean;
}

export interface RoomSummary {
  id: string;
  roomCode: string;
  title: string;
  hostId: string;
  hostName?: string;
  hasPassword: boolean;
  isActive: boolean;
  waitingRoomEnabled: boolean;
  whiteboardLocked: boolean;
  participantCount?: number;
  createdAt: string;
  endedAt?: string | null;
}

export interface RoomPublicInfo {
  roomCode: string;
  title: string;
  hostName: string;
  hasPassword: boolean;
  isActive: boolean;
  waitingRoomEnabled: boolean;
  whiteboardLocked: boolean;
  participantCount: number;
}

export type ParticipantRole = 'host' | 'participant';

export interface MediaState {
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  cameraStreamId?: string | null;
  screenStreamId?: string | null;
  serverMuted?: boolean;
  serverCameraDisabled?: boolean;
}

export interface PeerInfo {
  socketId: string;
  userId: string;
  name: string;
  avatarUrl: string | null;
  role: ParticipantRole;
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  cameraStreamId?: string | null;
  screenStreamId?: string | null;
  serverMuted?: boolean;
  serverCameraDisabled?: boolean;
}

export interface WaitingPeer {
  socketId: string;
  userId: string;
  name: string;
  requestedAt: string;
}

export type DrawTool = 'pen' | 'highlighter' | 'line' | 'rect' | 'circle' | 'eraser';

export interface DrawStroke {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  color: string;
  size: number;
  tool: DrawTool;
  strokeId: string;
  userId?: string;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  content: string;
  iv?: string | null;
  e2eeClient: boolean;
  createdAt: string;
}

export interface SharedFile {
  id: string;
  roomCode: string;
  uploaderId: string;
  uploaderName: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  fileUrl: string;
  createdAt: string;
}

export interface CreateRoomPayload {
  title: string;
  password?: string;
  waitingRoomEnabled?: boolean;
  whiteboardLocked?: boolean;
}

export interface CreateRoomResponse {
  room: RoomSummary;
  roomToken: string;
}

export interface VerifyRoomResponse {
  verified: boolean;
  room: RoomPublicInfo & { id?: string; hostId?: string };
  role: ParticipantRole;
  roomToken: string;
  waitingApproval: boolean;
}

export interface RoomHistoryResponse {
  messages: ChatMessage[];
  files: SharedFile[];
  whiteboardLocked: boolean;
}

export interface LobbyJoinState {
  audioEnabled?: boolean;
  videoEnabled?: boolean;
  videoDeviceId?: string;
  audioDeviceId?: string;
  passphrase?: string;
  waitingApproval?: boolean;
}

export interface AdminTrafficBucket {
  label: string;
  requests: number;
  errors: number;
  socketEvents: number;
}

export interface AdminGrowthDay {
  date: string;
  signups: number;
  rooms: number;
}

export interface AdminTopEndpoint {
  route: string;
  count: number;
  avgMs: number;
}

export interface AdminSecurityEvent {
  timestamp: string;
  code: string | number;
  target?: string;
  path?: string;
  ip: string;
  detail?: string;
}

export interface AdminOverview {
  generatedAt: string;
  system: {
    uptimeSeconds: number;
    nodeVersion: string;
    env: string;
    memory: {
      rssBytes: number;
      heapUsedBytes: number;
      heapTotalBytes: number;
    };
    storage: {
      dbBytes: number;
      uploadsBytes: number;
      uploadsCount: number;
    };
  };
  live: {
    connectedSockets: number;
    activeRooms: number;
    liveParticipants: number;
    liveScreenShares: number;
    waitingParticipants: number;
  };
  counts: {
    users: number;
    rooms: number;
    activeRooms: number;
    participants: number;
    messages: number;
    files: number;
  };
  traffic: {
    totalRequests: number;
    requestsLast60m: number;
    avgLatencyMs: number;
    errors4xx: number;
    errors5xx: number;
    rateLimited: number;
    authDenied: number;
    totalSocketEvents: number;
    series60m: AdminTrafficBucket[];
    series24h: AdminTrafficBucket[];
  };
  growth: {
    days14: AdminGrowthDay[];
  };
  topEndpoints: AdminTopEndpoint[];
  securityEvents: AdminSecurityEvent[];
}

export interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  isAdmin: boolean;
  isBanned?: boolean;
  bannedAt?: string | null;
  banReason?: string | null;
  roomsHosted: number;
  sessionsJoined: number;
  filesUploaded: number;
}

export interface AdminUsersResponse {
  total: number;
  users: AdminUserRow[];
}

export interface AdminRoomRow {
  id: string;
  roomCode: string;
  title: string;
  hostName: string;
  hostEmail: string;
  isActive: boolean;
  hasPassword: boolean;
  waitingRoomEnabled: boolean;
  whiteboardLocked: boolean;
  liveParticipants: number;
  liveScreenShares: number;
  totalParticipants: number;
  messageCount: number;
  fileCount: number;
  createdAt: string;
  endedAt: string | null;
}

export interface AdminRoomsResponse {
  total: number;
  rooms: AdminRoomRow[];
}

export interface AdminTableSummary {
  name: string;
  rowCount: number;
}

export interface AdminEncryptedMessageAudit {
  id: string;
  roomCode: string;
  senderName: string;
  e2eeClient: boolean;
  hasIv: boolean;
  hasAuthTag: boolean;
  cipherBytes: number;
  createdAt: string;
}

export interface AdminFileAudit {
  id: string;
  roomCode: string;
  uploaderName: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  createdAt: string;
}

export interface AdminDatabaseReport {
  tables: AdminTableSummary[];
  encryptedMessagesAudit: AdminEncryptedMessageAudit[];
  files: AdminFileAudit[];
}
