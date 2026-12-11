const MAX_WHITEBOARD_STROKES = 10_000;

export function createRoomStateManager() {
  /** @type {Map<string, { peers: Map<string, any>, waiting: Map<string, any>, admittedUserIds: Set<number>, serverMutedUserIds: Set<number>, serverCameraDisabledUserIds: Set<number>, whiteboardStrokes: Array<any>, whiteboardLocked: boolean }>} */
  const rooms = new Map();
  /** @type {Map<string, string>} */
  const socketToRoom = new Map();

  function getOrCreate(roomCode, initialWhiteboardLocked = false) {
    let state = rooms.get(roomCode);
    if (!state) {
      state = {
        peers: new Map(),
        waiting: new Map(),
        admittedUserIds: new Set(),
        serverMutedUserIds: new Set(),
        serverCameraDisabledUserIds: new Set(),
        whiteboardStrokes: [],
        whiteboardLocked: Boolean(initialWhiteboardLocked),
      };
      rooms.set(roomCode, state);
    }
    return state;
  }

  function get(roomCode) {
    return rooms.get(roomCode) || null;
  }

  function getParticipantCount(roomCode) {
    const state = rooms.get(roomCode);
    return state ? state.peers.size : 0;
  }

  function getRoomLiveMetrics(roomCode) {
    const state = rooms.get(roomCode);
    if (!state) {
      return { liveParticipants: 0, liveScreenShares: 0, waitingParticipants: 0 };
    }
    let liveScreenShares = 0;
    for (const peer of state.peers.values()) {
      if (peer.screenSharing) liveScreenShares += 1;
    }
    return {
      liveParticipants: state.peers.size,
      liveScreenShares,
      waitingParticipants: state.waiting.size,
    };
  }

  function getLiveStats() {
    let activeRooms = 0;
    let liveParticipants = 0;
    let liveScreenShares = 0;
    let waitingParticipants = 0;

    for (const state of rooms.values()) {
      const pCount = state.peers.size;
      const wCount = state.waiting.size;
      if (pCount > 0 || wCount > 0) {
        activeRooms += 1;
      }
      liveParticipants += pCount;
      waitingParticipants += wCount;
      for (const peer of state.peers.values()) {
        if (peer.screenSharing) liveScreenShares += 1;
      }
    }

    return {
      activeRooms,
      liveParticipants,
      liveScreenShares,
      waitingParticipants,
    };
  }

  function isUserAdmitted(roomCode, userId) {
    const state = rooms.get(roomCode);
    if (!state) return false;
    if (state.admittedUserIds.has(Number(userId))) return true;
    for (const peer of state.peers.values()) {
      if (Number(peer.userId) === Number(userId)) return true;
    }
    return false;
  }

  function isSocketAdmitted(roomCode, socketId) {
    const state = rooms.get(roomCode);
    return Boolean(state && state.peers.has(socketId));
  }

  function getPeer(roomCode, socketId) {
    const state = rooms.get(roomCode);
    return state ? state.peers.get(socketId) || null : null;
  }

  function getOtherPeers(roomCode, excludeSocketId) {
    const state = rooms.get(roomCode);
    if (!state) return [];
    const list = [];
    for (const [sid, peer] of state.peers.entries()) {
      if (sid !== excludeSocketId) {
        list.push(peer);
      }
    }
    return list;
  }

  function getHostSocketIds(roomCode) {
    const state = rooms.get(roomCode);
    if (!state) return [];
    const ids = [];
    for (const [sid, peer] of state.peers.entries()) {
      if (peer.role === 'host') ids.push(sid);
    }
    return ids;
  }

  function addPeer(roomCode, peer, initialWhiteboardLocked = false) {
    const state = getOrCreate(roomCode, initialWhiteboardLocked);
    state.waiting.delete(peer.socketId);
    const uid = Number(peer.userId);
    const isHost = peer.role === 'host';
    const isServerMuted = !isHost && state.serverMutedUserIds.has(uid);
    const isServerCamDisabled = !isHost && state.serverCameraDisabledUserIds.has(uid);

    peer.serverMuted = isServerMuted;
    peer.serverCameraDisabled = isServerCamDisabled;
    if (isServerMuted) {
      peer.audioEnabled = false;
    }
    if (isServerCamDisabled) {
      peer.videoEnabled = false;
    }

    state.peers.set(peer.socketId, peer);
    state.admittedUserIds.add(uid);
    socketToRoom.set(peer.socketId, roomCode);
    return state;
  }

  function isUserServerMuted(roomCode, userId) {
    const state = rooms.get(roomCode);
    return Boolean(state && state.serverMutedUserIds.has(Number(userId)));
  }

  function isUserServerCameraDisabled(roomCode, userId) {
    const state = rooms.get(roomCode);
    return Boolean(state && state.serverCameraDisabledUserIds.has(Number(userId)));
  }

  function setUserServerMuted(roomCode, userId, muted) {
    const state = getOrCreate(roomCode);
    const uid = Number(userId);
    const flag = Boolean(muted);
    if (flag) {
      state.serverMutedUserIds.add(uid);
    } else {
      state.serverMutedUserIds.delete(uid);
    }
    const affected = [];
    for (const peer of state.peers.values()) {
      if (Number(peer.userId) === uid && peer.role !== 'host') {
        peer.serverMuted = flag;
        if (flag) {
          peer.audioEnabled = false;
        }
        affected.push(peer);
      }
    }
    return affected;
  }

  function setUserServerCameraDisabled(roomCode, userId, disabled) {
    const state = getOrCreate(roomCode);
    const uid = Number(userId);
    const flag = Boolean(disabled);
    if (flag) {
      state.serverCameraDisabledUserIds.add(uid);
    } else {
      state.serverCameraDisabledUserIds.delete(uid);
    }
    const affected = [];
    for (const peer of state.peers.values()) {
      if (Number(peer.userId) === uid && peer.role !== 'host') {
        peer.serverCameraDisabled = flag;
        if (flag) {
          peer.videoEnabled = false;
        }
        affected.push(peer);
      }
    }
    return affected;
  }

  function getNonHostPeers(roomCode) {
    const state = rooms.get(roomCode);
    if (!state) return [];
    const list = [];
    for (const peer of state.peers.values()) {
      if (peer.role !== 'host') {
        list.push(peer);
      }
    }
    return list;
  }

  function addWaiting(roomCode, waitingEntry, initialWhiteboardLocked = false) {
    const state = getOrCreate(roomCode, initialWhiteboardLocked);
    state.waiting.set(waitingEntry.socketId, waitingEntry);
    socketToRoom.set(waitingEntry.socketId, roomCode);
    return state;
  }

  function getWaitingEntry(roomCode, socketId) {
    const state = rooms.get(roomCode);
    return state ? state.waiting.get(socketId) || null : null;
  }

  function removeWaiting(roomCode, socketId) {
    const state = rooms.get(roomCode);
    if (!state) return null;
    const entry = state.waiting.get(socketId) || null;
    state.waiting.delete(socketId);
    if (!state.peers.has(socketId)) {
      socketToRoom.delete(socketId);
    }
    return entry;
  }

  function getWaitingList(roomCode) {
    const state = rooms.get(roomCode);
    if (!state) return [];
    return Array.from(state.waiting.values()).map((w) => ({
      socketId: w.socketId,
      userId: w.userId,
      name: w.name,
      requestedAt: w.requestedAt,
    }));
  }

  function updatePeerMedia(roomCode, socketId, mediaState) {
    const peer = getPeer(roomCode, socketId);
    if (!peer) return null;
    peer.audioEnabled = Boolean(mediaState.audioEnabled);
    peer.videoEnabled = Boolean(mediaState.videoEnabled);
    peer.screenSharing = Boolean(mediaState.screenSharing);
    if (mediaState.cameraStreamId !== undefined) {
      peer.cameraStreamId = mediaState.cameraStreamId ?? null;
    } else if (peer.cameraStreamId === undefined) {
      peer.cameraStreamId = null;
    }
    if (mediaState.screenStreamId !== undefined) {
      peer.screenStreamId = mediaState.screenStreamId ?? null;
    } else if (!peer.screenSharing) {
      peer.screenStreamId = null;
    } else if (peer.screenStreamId === undefined) {
      peer.screenStreamId = null;
    }
    return peer;
  }

  function addStroke(roomCode, stroke) {
    const state = getOrCreate(roomCode);
    if (state.whiteboardStrokes.length >= MAX_WHITEBOARD_STROKES) {
      state.whiteboardStrokes.shift();
    }
    state.whiteboardStrokes.push(stroke);
    return state.whiteboardStrokes;
  }

  function clearStrokes(roomCode) {
    const state = getOrCreate(roomCode);
    state.whiteboardStrokes = [];
    return state.whiteboardStrokes;
  }

  function undoStroke(roomCode, { strokeId, userId, isHost }) {
    const state = getOrCreate(roomCode);
    if (state.whiteboardStrokes.length === 0) {
      return state.whiteboardStrokes;
    }

    let targetStrokeId = strokeId;
    if (!targetStrokeId) {
      for (let i = state.whiteboardStrokes.length - 1; i >= 0; i -= 1) {
        const s = state.whiteboardStrokes[i];
        if (isHost || Number(s.userId) === Number(userId)) {
          targetStrokeId = s.strokeId;
          break;
        }
      }
    }

    if (targetStrokeId) {
      state.whiteboardStrokes = state.whiteboardStrokes.filter((s) => {
        if (s.strokeId !== targetStrokeId) return true;
        return !(isHost || Number(s.userId) === Number(userId));
      });
    }
    return state.whiteboardStrokes;
  }

  function setWhiteboardLocked(roomCode, locked) {
    const state = getOrCreate(roomCode, locked);
    state.whiteboardLocked = Boolean(locked);
    return state.whiteboardLocked;
  }

  function removeSocket(socketId) {
    const roomCode = socketToRoom.get(socketId);
    if (!roomCode) return null;
    socketToRoom.delete(socketId);

    const state = rooms.get(roomCode);
    if (!state) return null;

    const peer = state.peers.get(socketId) || null;
    const waiting = state.waiting.get(socketId) || null;
    state.peers.delete(socketId);
    state.waiting.delete(socketId);

    if (state.peers.size === 0 && state.waiting.size === 0) {
      // Retain strokes/lock briefly only while active; clear when empty if needed
      // Keep admittedUserIds & whiteboardStrokes in case host reconnects during active session
    }

    return { roomCode, peer, waiting };
  }

  function clearRoom(roomCode) {
    const state = rooms.get(roomCode);
    if (!state) return;
    for (const sid of state.peers.keys()) socketToRoom.delete(sid);
    for (const sid of state.waiting.keys()) socketToRoom.delete(sid);
    rooms.delete(roomCode);
  }

  return {
    getOrCreate,
    get,
    getParticipantCount,
    getRoomLiveMetrics,
    getLiveStats,
    isUserAdmitted,
    isSocketAdmitted,
    getPeer,
    getOtherPeers,
    getHostSocketIds,
    addPeer,
    isUserServerMuted,
    isUserServerCameraDisabled,
    setUserServerMuted,
    setUserServerCameraDisabled,
    getNonHostPeers,
    addWaiting,
    getWaitingEntry,
    removeWaiting,
    getWaitingList,
    updatePeerMedia,
    addStroke,
    clearStrokes,
    undoStroke,
    setWhiteboardLocked,
    removeSocket,
    clearRoom,
  };
}
