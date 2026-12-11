import { io, type Socket } from 'socket.io-client';
import type {
  ChatMessage,
  DrawStroke,
  MediaState,
  PeerInfo,
  RoomPublicInfo,
  SharedFile,
  WaitingPeer,
} from '../types';

export type MediaStatePayload = MediaState;

export interface RoomJoinedPayload {
  room: RoomPublicInfo;
  self: PeerInfo;
  peers: PeerInfo[];
  waitingList: WaitingPeer[];
  whiteboardStrokes: DrawStroke[];
  whiteboardLocked: boolean;
}

export interface ServerToClientEvents {
  'room-joined': (payload: RoomJoinedPayload) => void;
  'waiting-for-host': (payload?: { roomCode?: string; title?: string; message?: string }) => void;
  'host-admitted': (payload?: { roomCode?: string; roomToken?: string }) => void;
  'host-rejected': (payload?: { reason?: string }) => void;
  'waiting-list-updated': (payload: { waitingList: WaitingPeer[] } | WaitingPeer[]) => void;
  'user-connected': (payload: { peer: PeerInfo }) => void;
  'user-disconnected': (payload: { socketId: string; userId?: string | number }) => void;
  'webrtc-offer': (payload: {
    fromSocketId: string;
    fromUser?: Partial<PeerInfo>;
    sdp: RTCSessionDescriptionInit;
  }) => void;
  'webrtc-answer': (payload: {
    fromSocketId: string;
    sdp: RTCSessionDescriptionInit;
  }) => void;
  'webrtc-ice-candidate': (payload: {
    fromSocketId: string;
    candidate: RTCIceCandidateInit;
  }) => void;
  'peer-media-state': (payload: {
    socketId: string;
    audioEnabled: boolean;
    videoEnabled: boolean;
    screenSharing: boolean;
    cameraStreamId?: string | null;
    screenStreamId?: string | null;
    serverMuted?: boolean;
    serverCameraDisabled?: boolean;
  }) => void;
  'whiteboard-draw': (stroke: DrawStroke) => void;
  'whiteboard-clear': () => void;
  'whiteboard-undo': (payload: { strokes: DrawStroke[] }) => void;
  'whiteboard-lock-changed': (payload: { locked: boolean }) => void;
  'chat-message': (message: ChatMessage) => void;
  'file-shared': (payload: SharedFile | { file: SharedFile }) => void;
  'host-muted-you': (payload?: { byName?: string }) => void;
  'host-camera-disabled-you': (payload?: { byName?: string }) => void;
  'host-server-mute-changed': (payload: { muted: boolean; byName?: string }) => void;
  'host-server-camera-changed': (payload: { disabled: boolean; byName?: string }) => void;
  'account-moderated': (payload: { action: 'banned' | 'deleted'; reason?: string | null }) => void;
  'meeting-ended': (payload?: { byName?: string; reason?: string }) => void;
  'room-error': (payload: { code?: string; message: string }) => void;
}

export interface ClientToServerEvents {
  'join-room': (payload: { roomCode: string; mediaState?: MediaStatePayload }) => void;
  'webrtc-offer': (payload: { targetSocketId: string; sdp: RTCSessionDescriptionInit }) => void;
  'webrtc-answer': (payload: { targetSocketId: string; sdp: RTCSessionDescriptionInit }) => void;
  'webrtc-ice-candidate': (payload: {
    targetSocketId: string;
    candidate: RTCIceCandidateInit;
  }) => void;
  'toggle-media-state': (payload: MediaStatePayload) => void;
  'whiteboard-draw': (stroke: Omit<DrawStroke, 'userId'>) => void;
  'whiteboard-clear': () => void;
  'whiteboard-undo': (payload?: { strokeId?: string }) => void;
  'chat-message': (payload: { content: string; iv?: string; e2eeClient?: boolean }) => void;
  'host-admit-participant': (payload: { targetSocketId: string }) => void;
  'host-reject-participant': (payload: { targetSocketId: string }) => void;
  'host-mute-participant': (payload: { targetSocketId: string }) => void;
  'host-disable-camera': (payload: { targetSocketId: string }) => void;
  'host-set-server-mute': (payload: { targetSocketId: string; muted: boolean }) => void;
  'host-set-server-camera': (payload: { targetSocketId: string; disabled: boolean }) => void;
  'host-mute-all': (payload?: Record<string, never>) => void;
  'host-toggle-whiteboard': (payload: { locked: boolean }) => void;
  'host-end-meeting': () => void;
}

export type CadenceSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export interface CreateRoomSocketOptions {
  token?: string | null;
  roomToken: string;
}

/**
 * Resolves the Socket.io server URL.
 * Defaults to same-origin so Vite dev proxy (`/socket.io`) and production builds work seamlessly.
 */
function getSocketUrl(): string {
  const configured = import.meta.env.VITE_SOCKET_URL as string | undefined;
  if (configured && configured.trim().length > 0) {
    return configured.trim();
  }
  return window.location.origin;
}

/**
 * Creates an authenticated Socket.io connection scoped to a meeting room.
 * Browser sessions authenticate via the HttpOnly `cadence_auth` cookie (`withCredentials: true`).
 */
export function createRoomSocket({
  roomToken,
}: CreateRoomSocketOptions): CadenceSocket {
  const socket: CadenceSocket = io(getSocketUrl(), {
    path: '/socket.io',
    withCredentials: true,
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: 8,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    timeout: 15000,
    auth: {
      roomToken,
    },
  });

  return socket;
}
