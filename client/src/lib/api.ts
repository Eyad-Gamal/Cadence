import type {
  AdminDatabaseReport,
  AdminOverview,
  AdminRoomsResponse,
  AdminUserRow,
  AdminUsersResponse,
  AuthSessionState,
  CreateRoomPayload,
  CreateRoomResponse,
  ParticipantRole,
  RoomHistoryResponse,
  RoomPublicInfo,
  RoomSummary,
  SharedFile,
  User,
  VerifyRoomResponse,
} from '../types';

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || '';
const STALE_TOKEN_KEY = 'cadence_auth_token';
const CSRF_COOKIE_NAME = 'cadence_csrf';
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function clearStaleLocalToken(): void {
  try {
    localStorage.removeItem(STALE_TOKEN_KEY);
  } catch {
    // Ignore storage errors
  }
}

// Clean up any legacy token left in localStorage from earlier builds
clearStaleLocalToken();

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
    if (details && typeof details === 'object' && 'code' in details && typeof details.code === 'string') {
      this.code = details.code;
    }
  }
}

/**
 * Auth tokens are stored strictly in HttpOnly cookies (`cadence_auth`).
 * Stub retained temporarily for cross-milestone compilation until RoomPage is updated in M3.
 */
export function getAuthToken(): string | null {
  return null;
}

export function getCsrfToken(): string | null {
  if (typeof document === 'undefined' || !document.cookie) {
    return null;
  }
  const cookies = document.cookie.split(';');
  for (const part of cookies) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const name = trimmed.slice(0, eqIndex).trim();
    if (name === CSRF_COOKIE_NAME) {
      const rawVal = trimmed.slice(eqIndex + 1).trim();
      try {
        return decodeURIComponent(rawVal);
      } catch {
        return rawVal;
      }
    }
  }
  return null;
}

export async function ensureCsrfToken(): Promise<string | null> {
  const existing = getCsrfToken();
  if (existing) return existing;

  try {
    const res = await fetch(`${API_BASE}/api/v1/auth/csrf`, {
      method: 'GET',
      credentials: 'include',
    });
    if (res.ok) {
      const cookieVal = getCsrfToken();
      if (cookieVal) return cookieVal;
      const body = (await res.json().catch(() => null)) as { csrfToken?: string } | null;
      return body?.csrfToken ?? null;
    }
  } catch {
    // Fallback gracefully if CSRF endpoint is unreachable
  }
  return getCsrfToken();
}

function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

export function getRoomToken(roomCode: string): string | null {
  try {
    return sessionStorage.getItem(`cadence_room_token_${normalizeCode(roomCode)}`);
  } catch {
    return null;
  }
}

export function setRoomToken(roomCode: string, token: string): void {
  try {
    sessionStorage.setItem(`cadence_room_token_${normalizeCode(roomCode)}`, token);
  } catch {
    // Ignore storage errors
  }
}

export function clearRoomToken(roomCode: string): void {
  try {
    sessionStorage.removeItem(`cadence_room_token_${normalizeCode(roomCode)}`);
    sessionStorage.removeItem(`cadence_room_role_${normalizeCode(roomCode)}`);
  } catch {
    // Ignore storage errors
  }
}

export function getRoomRole(roomCode: string): ParticipantRole | null {
  try {
    const value = sessionStorage.getItem(`cadence_room_role_${normalizeCode(roomCode)}`);
    return value === 'host' || value === 'participant' ? value : null;
  } catch {
    return null;
  }
}

export function setRoomRole(roomCode: string, role: ParticipantRole): void {
  try {
    sessionStorage.setItem(`cadence_room_role_${normalizeCode(roomCode)}`, role);
  } catch {
    // Ignore storage errors
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers);

  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (MUTATING_METHODS.has(method) && !headers.has('x-csrf-token')) {
    let csrfToken = getCsrfToken();
    if (!csrfToken) {
      csrfToken = await ensureCsrfToken();
    }
    if (csrfToken) {
      headers.set('x-csrf-token', csrfToken);
    }
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    method,
    headers,
    credentials: 'include',
  });

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await response.json().catch(() => null)
    : await response.text().catch(() => null);

  if (!response.ok) {
    const message =
      (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : data && typeof data === 'object' && 'message' in data && typeof data.message === 'string'
          ? data.message
          : null) || `Request failed (${response.status})`;
    throw new ApiError(message, response.status, data);
  }

  return data as T;
}

export const api = {
  ensureCsrfToken,

  async health(): Promise<{ status: string; timestamp: string }> {
    return request('/api/v1/health');
  },

  async register(payload: {
    name: string;
    email: string;
    password: string;
  }): Promise<AuthSessionState & { token?: string }> {
    clearStaleLocalToken();
    return request<AuthSessionState & { token?: string }>('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async login(payload: {
    email: string;
    password: string;
  }): Promise<AuthSessionState & { token?: string }> {
    clearStaleLocalToken();
    return request<AuthSessionState & { token?: string }>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getMe(): Promise<AuthSessionState> {
    return request<AuthSessionState>('/api/v1/auth/me');
  },

  async verifyEmail(token: string): Promise<{ ok: boolean; user?: User }> {
    return request<{ ok: boolean; user?: User }>('/api/v1/auth/verify', {
      method: 'POST',
      body: JSON.stringify({ token }),
    });
  },

  async resendVerification(): Promise<{ ok: boolean; alreadyVerified?: boolean }> {
    return request<{ ok: boolean; alreadyVerified?: boolean }>(
      '/api/v1/auth/resend-verification',
      { method: 'POST' }
    );
  },

  async logout(): Promise<{ ok: boolean }> {
    try {
      return await request<{ ok: boolean }>('/api/v1/auth/logout', { method: 'POST' });
    } finally {
      clearStaleLocalToken();
    }
  },

  async createRoom(payload: CreateRoomPayload): Promise<CreateRoomResponse> {
    const result = await request<CreateRoomResponse>('/api/v1/rooms/create', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (result.room?.roomCode && result.roomToken) {
      setRoomToken(result.room.roomCode, result.roomToken);
      setRoomRole(result.room.roomCode, 'host');
    }
    return result;
  },

  async listRooms(): Promise<{ rooms: RoomSummary[] }> {
    return request<{ rooms: RoomSummary[] }>('/api/v1/rooms');
  },

  async getRoomPublicInfo(code: string): Promise<{ room: RoomPublicInfo }> {
    return request<{ room: RoomPublicInfo }>(
      `/api/v1/rooms/${encodeURIComponent(normalizeCode(code))}`
    );
  },

  async verifyRoom(code: string, password?: string): Promise<VerifyRoomResponse> {
    const normalized = normalizeCode(code);
    const result = await request<VerifyRoomResponse>(
      `/api/v1/rooms/${encodeURIComponent(normalized)}/verify`,
      {
        method: 'POST',
        body: JSON.stringify(password ? { password } : {}),
      }
    );
    if (result.roomToken) {
      setRoomToken(normalized, result.roomToken);
    }
    if (result.role) {
      setRoomRole(normalized, result.role);
    }
    return result;
  },

  async getRoomHistory(code: string, roomToken?: string): Promise<RoomHistoryResponse> {
    const normalized = normalizeCode(code);
    const activeToken = roomToken || getRoomToken(normalized);
    return request<RoomHistoryResponse>(
      `/api/v1/rooms/${encodeURIComponent(normalized)}/history`,
      {
        headers: activeToken ? { 'x-room-token': activeToken } : undefined,
      }
    );
  },

  async getIceServers(
    code: string,
    roomToken?: string
  ): Promise<{ iceServers: RTCIceServer[] }> {
    const normalized = normalizeCode(code);
    const activeToken = roomToken || getRoomToken(normalized);
    return request<{ iceServers: RTCIceServer[] }>(
      `/api/v1/rooms/${encodeURIComponent(normalized)}/ice-servers`,
      {
        headers: activeToken ? { 'x-room-token': activeToken } : undefined,
      }
    );
  },

  async uploadRoomFile(
    code: string,
    file: File,
    roomToken?: string
  ): Promise<{ file: SharedFile }> {
    const normalized = normalizeCode(code);
    const activeToken = roomToken || getRoomToken(normalized);
    const formData = new FormData();
    formData.append('file', file);
    return request<{ file: SharedFile }>(
      `/api/v1/rooms/${encodeURIComponent(normalized)}/upload`,
      {
        method: 'POST',
        body: formData,
        headers: activeToken ? { 'x-room-token': activeToken } : undefined,
      }
    );
  },

  async downloadRoomFile(
    code: string,
    fileId: string,
    roomToken?: string
  ): Promise<Blob> {
    const normalized = normalizeCode(code);
    const activeToken = roomToken || getRoomToken(normalized);
    const headers: Record<string, string> = {};
    if (activeToken) {
      headers['x-room-token'] = activeToken;
    }

    const response = await fetch(
      `${API_BASE}/api/v1/rooms/${encodeURIComponent(normalized)}/files/${encodeURIComponent(fileId)}`,
      {
        method: 'GET',
        credentials: 'include',
        headers,
      }
    );

    if (!response.ok) {
      const contentType = response.headers.get('content-type') || '';
      const data = contentType.includes('application/json')
        ? await response.json().catch(() => null)
        : null;
      const message =
        (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
          ? data.error
          : null) || 'Could not download this file. Please try again.';
      throw new ApiError(message, response.status, data);
    }

    return response.blob();
  },

  async endRoom(code: string): Promise<{ ok: boolean }> {
    const normalized = normalizeCode(code);
    return request<{ ok: boolean }>(
      `/api/v1/rooms/${encodeURIComponent(normalized)}/end`,
      { method: 'POST' }
    );
  },

  async getAdminOverview(): Promise<AdminOverview> {
    return request<AdminOverview>('/api/v1/admin/overview');
  },

  async getAdminUsers(params?: {
    search?: string;
    limit?: number;
    offset?: number;
  }): Promise<AdminUsersResponse> {
    const query = new URLSearchParams();
    if (params?.search) query.set('search', params.search);
    if (typeof params?.limit === 'number') query.set('limit', String(params.limit));
    if (typeof params?.offset === 'number') query.set('offset', String(params.offset));
    const qs = query.toString();
    return request<AdminUsersResponse>(`/api/v1/admin/users${qs ? `?${qs}` : ''}`);
  },

  async getAdminRooms(params?: {
    status?: 'all' | 'active' | 'ended';
    search?: string;
    limit?: number;
  }): Promise<AdminRoomsResponse> {
    const query = new URLSearchParams();
    if (params?.status) query.set('status', params.status);
    if (params?.search) query.set('search', params.search);
    if (typeof params?.limit === 'number') query.set('limit', String(params.limit));
    const qs = query.toString();
    return request<AdminRoomsResponse>(`/api/v1/admin/rooms${qs ? `?${qs}` : ''}`);
  },

  async forceEndAdminRoom(code: string): Promise<{ ok: boolean; roomCode: string }> {
    const normalized = normalizeCode(code);
    return request<{ ok: boolean; roomCode: string }>(
      `/api/v1/admin/rooms/${encodeURIComponent(normalized)}/force-end`,
      { method: 'POST' }
    );
  },

  async getAdminDatabase(): Promise<AdminDatabaseReport> {
    return request<AdminDatabaseReport>('/api/v1/admin/database');
  },

  async banAdminUser(
    userId: string,
    payload: { banned: boolean; reason?: string }
  ): Promise<{ ok: boolean; user: AdminUserRow; emailSent: boolean }> {
    return request<{ ok: boolean; user: AdminUserRow; emailSent: boolean }>(
      `/api/v1/admin/users/${encodeURIComponent(userId)}/ban`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  async deleteAdminUser(
    userId: string,
    payload?: { reason?: string }
  ): Promise<{ ok: boolean; deletedUserId: string; emailSent: boolean }> {
    return request<{ ok: boolean; deletedUserId: string; emailSent: boolean }>(
      `/api/v1/admin/users/${encodeURIComponent(userId)}`,
      {
        method: 'DELETE',
        body: JSON.stringify(payload || {}),
      }
    );
  },

  async inviteRoomByEmail(
    code: string,
    payload: { email: string; inviteUrl: string; personalNote?: string }
  ): Promise<{ ok: boolean; emailSent: boolean }> {
    const normalized = normalizeCode(code);
    return request<{ ok: boolean; emailSent: boolean }>(
      `/api/v1/rooms/${encodeURIComponent(normalized)}/invite-email`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },
};
