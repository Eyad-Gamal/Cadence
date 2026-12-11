import type { CadenceSocket } from './socket';

export type PeerConnectionHealth =
  | 'new'
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'failed'
  | 'closed';

export type VideoQualityPreset = '1080p' | '720p' | '480p';

export interface VideoQualityProfile {
  id: VideoQualityPreset;
  label: string;
  shortLabel: string;
  width: number;
  height: number;
  frameRate: number;
  maxBitrate: number;
}

export const VIDEO_QUALITY_PROFILES: Record<VideoQualityPreset, VideoQualityProfile> = {
  '1080p': {
    id: '1080p',
    label: '1080p Full HD',
    shortLabel: '1080p HD',
    width: 1920,
    height: 1080,
    frameRate: 30,
    maxBitrate: 4_000_000,
  },
  '720p': {
    id: '720p',
    label: '720p HD',
    shortLabel: '720p',
    width: 1280,
    height: 720,
    frameRate: 30,
    maxBitrate: 2_500_000,
  },
  '480p': {
    id: '480p',
    label: '480p Standard',
    shortLabel: '480p',
    width: 854,
    height: 480,
    frameRate: 30,
    maxBitrate: 1_200_000,
  },
};

export const SCREEN_SHARE_MAX_BITRATE = 6_000_000;

export interface VideoTrackTelemetry {
  width: number;
  height: number;
  frameRate: number;
  formatted: string;
}

/**
 * Reads actual live capture resolution & FPS from a stream's active video track.
 */
export function readVideoTrackTelemetry(
  stream: MediaStream | null
): VideoTrackTelemetry | null {
  const videoTrack = stream?.getVideoTracks()[0];
  if (!videoTrack || videoTrack.readyState === 'ended') return null;

  const settings = videoTrack.getSettings();
  const width = Math.round(settings.width || 0);
  const height = Math.round(settings.height || 0);
  const frameRate = Math.round(settings.frameRate || 0);
  if (width <= 0 || height <= 0) return null;

  return {
    width,
    height,
    frameRate,
    formatted: frameRate > 0 ? `${width}×${height} · ${frameRate}fps` : `${width}×${height}`,
  };
}

function buildVideoConstraints(
  quality: VideoQualityPreset,
  videoDeviceId?: string,
  exactDevice = false
): MediaTrackConstraints {
  const profile = VIDEO_QUALITY_PROFILES[quality];
  const base: MediaTrackConstraints = {
    width: { ideal: profile.width },
    height: { ideal: profile.height },
    frameRate: { ideal: profile.frameRate },
    aspectRatio: { ideal: 16 / 9 },
  };
  if (videoDeviceId) {
    base.deviceId = exactDevice ? { exact: videoDeviceId } : { ideal: videoDeviceId };
  }
  return base;
}

function buildAudioConstraints(
  audioDeviceId?: string,
  exactDevice = false
): MediaTrackConstraints {
  const base: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };
  if (audioDeviceId) {
    base.deviceId = exactDevice ? { exact: audioDeviceId } : { ideal: audioDeviceId };
  }
  return base;
}

function applyContentHint(track: MediaStreamTrack | undefined, hint: 'motion' | 'detail'): void {
  if (!track) return;
  try {
    if ('contentHint' in track) {
      track.contentHint = hint;
    }
  } catch {
    // Ignore on browsers that restrict contentHint
  }
}

export interface AcquireMediaOptions {
  quality?: VideoQualityPreset;
  videoDeviceId?: string;
  audioDeviceId?: string;
  exactDevices?: boolean;
}

export interface AcquireMediaResult {
  stream: MediaStream | null;
  hasCamera: boolean;
  hasMic: boolean;
}

/**
 * High-fidelity getUserMedia acquisition with progressive graceful fallback:
 *   requested preset (default 1080p) -> 720p -> generic { video: true } -> audio-only -> observer mode.
 */
export async function acquireHighFidelityMedia({
  quality = '1080p',
  videoDeviceId,
  audioDeviceId,
  exactDevices = false,
}: AcquireMediaOptions = {}): Promise<AcquireMediaResult> {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return { stream: null, hasCamera: false, hasMic: false };
  }

  const audioConstraint = buildAudioConstraints(audioDeviceId, exactDevices);

  const videoAttempts: Array<MediaTrackConstraints | boolean> = [
    buildVideoConstraints(quality, videoDeviceId, exactDevices),
  ];

  if (quality === '1080p') {
    videoAttempts.push(buildVideoConstraints('720p', videoDeviceId, false));
  }
  videoAttempts.push(videoDeviceId ? { deviceId: { ideal: videoDeviceId } } : true);

  for (const videoConstraint of videoAttempts) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraint,
        audio: audioConstraint,
      });
      applyContentHint(stream.getVideoTracks()[0], 'motion');
      return {
        stream,
        hasCamera: stream.getVideoTracks().length > 0,
        hasMic: stream.getAudioTracks().length > 0,
      };
    } catch {
      // Try next fallback tier
    }
  }

  // Fallback: camera-only without mic (rare case where mic fails but cam works)
  // Actually try audio-only first since mic-only is the standard studio fallback
  try {
    const audioStream = await navigator.mediaDevices.getUserMedia({
      video: false,
      audio: audioConstraint,
    });
    return {
      stream: audioStream,
      hasCamera: false,
      hasMic: audioStream.getAudioTracks().length > 0,
    };
  } catch {
    // Try basic audio without device constraints
    try {
      const basicAudio = await navigator.mediaDevices.getUserMedia({
        video: false,
        audio: true,
      });
      return {
        stream: basicAudio,
        hasCamera: false,
        hasMic: basicAudio.getAudioTracks().length > 0,
      };
    } catch {
      return { stream: null, hasCamera: false, hasMic: false };
    }
  }
}

/**
 * Smoothly switches resolution on an active camera video track using `applyConstraints`.
 */
export async function applyQualityToCameraTrack(
  stream: MediaStream | null,
  quality: VideoQualityPreset
): Promise<boolean> {
  const videoTrack = stream?.getVideoTracks()[0];
  if (!videoTrack || videoTrack.readyState === 'ended') return false;

  const profile = VIDEO_QUALITY_PROFILES[quality];
  try {
    await videoTrack.applyConstraints({
      width: { ideal: profile.width },
      height: { ideal: profile.height },
      frameRate: { ideal: profile.frameRate },
      aspectRatio: { ideal: 16 / 9 },
    });
    applyContentHint(videoTrack, 'motion');
    return true;
  } catch {
    return false;
  }
}

export interface RemotePeerStreams {
  cameraStream: MediaStream | null;
  screenStream: MediaStream | null;
}

export interface PeerStreamHint {
  cameraStreamId?: string | null;
  screenStreamId?: string | null;
  screenSharing?: boolean;
  videoEnabled?: boolean;
}

export interface WebRTCMeshCallbacks {
  onRemoteStreamsUpdated: (socketId: string, streams: RemotePeerStreams) => void;
  onRemotePeerRemoved: (socketId: string) => void;
  onConnectionStateChange?: (socketId: string, state: PeerConnectionHealth) => void;
  onScreenShareEnded?: () => void;
  onLocalCameraStreamChanged?: (stream: MediaStream | null) => void;
  onLocalScreenStreamChanged?: (stream: MediaStream | null) => void;
}

interface IncomingStreamRecord {
  stream: MediaStream;
  order: number;
}

interface PeerEntry {
  socketId: string;
  pc: RTCPeerConnection;
  cameraVideoSender: RTCRtpSender | null;
  screenSenders: RTCRtpSender[];
  incomingStreams: Map<string, IncomingStreamRecord>;
  streamOrderCounter: number;
  pendingIceCandidates: RTCIceCandidateInit[];
  makingOffer: boolean;
  ignoreOffer: boolean;
  iceRestartTimer: ReturnType<typeof setTimeout> | null;
}

function buildIceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];

  const turnUrl = import.meta.env.VITE_TURN_URL as string | undefined;
  if (turnUrl && turnUrl.trim().length > 0) {
    const turnEntry: RTCIceServer = { urls: turnUrl.trim() };
    const username = import.meta.env.VITE_TURN_USERNAME as string | undefined;
    const credential = import.meta.env.VITE_TURN_CREDENTIAL as string | undefined;
    if (username) turnEntry.username = username;
    if (credential) turnEntry.credential = credential;
    servers.push(turnEntry);
  }

  return servers;
}

function getLiveTracks(stream: MediaStream): MediaStreamTrack[] {
  return stream.getTracks().filter((t) => t.readyState !== 'ended');
}

/**
 * Applies high-bitrate, zero-downscale encoding parameters to a WebRTC video RTCRtpSender.
 * Prevents WebRTC's conservative default bandwidth estimator from blurring 1080p webcams or screens.
 */
async function configureVideoSenderParameters(
  sender: RTCRtpSender | null,
  kind: 'camera' | 'screen',
  cameraQuality: VideoQualityPreset
): Promise<void> {
  if (!sender || typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') {
    return;
  }
  if (sender.track && sender.track.kind !== 'video') {
    return;
  }

  const maxBitrate =
    kind === 'screen'
      ? SCREEN_SHARE_MAX_BITRATE
      : VIDEO_QUALITY_PROFILES[cameraQuality].maxBitrate;
  const maxFramerate =
    kind === 'screen' ? 30 : VIDEO_QUALITY_PROFILES[cameraQuality].frameRate;

  try {
    const params = sender.getParameters() as RTCRtpSendParameters & {
      degradationPreference?: 'maintain-framerate' | 'maintain-resolution' | 'balanced';
    };
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }

    params.encodings[0] = {
      ...params.encodings[0],
      maxBitrate,
      scaleResolutionDownBy: 1,
      maxFramerate,
    };
    params.degradationPreference = 'maintain-resolution';

    await sender.setParameters(params);
  } catch {
    // Fallback for browsers that reject degradationPreference on RTCRtpSendParameters
    try {
      const fallbackParams = sender.getParameters();
      if (!fallbackParams.encodings || fallbackParams.encodings.length === 0) {
        fallbackParams.encodings = [{}];
      }
      fallbackParams.encodings[0] = {
        ...fallbackParams.encodings[0],
        maxBitrate,
        scaleResolutionDownBy: 1,
      };
      await sender.setParameters(fallbackParams);
    } catch {
      // Non-fatal on older/restricted WebRTC stacks
    }
  }
}

/**
 * Full-Mesh High-Fidelity Dual-Stream WebRTC Peer Manager for Cadence.
 */
export class WebRTCMeshManager {
  private readonly socket: CadenceSocket;
  private readonly callbacks: WebRTCMeshCallbacks;
  private iceServers: RTCIceServer[];
  private readonly peers = new Map<string, PeerEntry>();
  private readonly peerHints = new Map<string, PeerStreamHint>();

  private cameraStream: MediaStream | null = null;
  private screenStream: MediaStream | null = null;
  private cameraQuality: VideoQualityPreset = '1080p';
  private isScreenSharing = false;
  private destroyed = false;

  private readonly handleOfferBound: (payload: {
    fromSocketId: string;
    sdp: RTCSessionDescriptionInit;
  }) => void;
  private readonly handleAnswerBound: (payload: {
    fromSocketId: string;
    sdp: RTCSessionDescriptionInit;
  }) => void;
  private readonly handleIceCandidateBound: (payload: {
    fromSocketId: string;
    candidate: RTCIceCandidateInit;
  }) => void;

  constructor(
    socket: CadenceSocket,
    initialLocalStream: MediaStream | null,
    callbacks: WebRTCMeshCallbacks,
    initialQuality: VideoQualityPreset = '1080p',
    dynamicIceServers?: RTCIceServer[]
  ) {
    this.socket = socket;
    this.cameraStream = initialLocalStream;
    this.callbacks = callbacks;
    this.cameraQuality = initialQuality;
    this.iceServers =
      dynamicIceServers && dynamicIceServers.length > 0
        ? dynamicIceServers
        : buildIceServers();

    applyContentHint(this.cameraStream?.getVideoTracks()[0], 'motion');

    this.handleOfferBound = (payload) => {
      void this.handleIncomingOffer(payload.fromSocketId, payload.sdp);
    };
    this.handleAnswerBound = (payload) => {
      void this.handleIncomingAnswer(payload.fromSocketId, payload.sdp);
    };
    this.handleIceCandidateBound = (payload) => {
      void this.handleIncomingIceCandidate(payload.fromSocketId, payload.candidate);
    };

    this.socket.on('webrtc-offer', this.handleOfferBound);
    this.socket.on('webrtc-answer', this.handleAnswerBound);
    this.socket.on('webrtc-ice-candidate', this.handleIceCandidateBound);
  }

  public getCameraStream(): MediaStream | null {
    return this.cameraStream;
  }

  public getCameraStreamId(): string | null {
    return this.cameraStream?.id ?? null;
  }

  public getScreenStream(): MediaStream | null {
    return this.screenStream;
  }

  public getScreenStreamId(): string | null {
    return this.isScreenSharing && this.screenStream ? this.screenStream.id : null;
  }

  public getIsScreenSharing(): boolean {
    return this.isScreenSharing;
  }

  public getCameraQuality(): VideoQualityPreset {
    return this.cameraQuality;
  }

  public setIceServers(servers: RTCIceServer[]): void {
    if (!servers || servers.length === 0) return;
    this.iceServers = servers;
    for (const entry of this.peers.values()) {
      if (entry.pc.signalingState !== 'closed') {
        try {
          entry.pc.setConfiguration({ iceServers: this.iceServers });
        } catch {
          /* ignore unsupported runtime config */
        }
      }
    }
  }

  /**
   * Updates local camera resolution constraints and WebRTC sender bitrate ceiling live mid-call.
   */
  public async setCameraQuality(quality: VideoQualityPreset): Promise<void> {
    this.cameraQuality = quality;
    await applyQualityToCameraTrack(this.cameraStream, quality);
    await this.applyAllVideoSenderParameters();
  }

  private async applyPeerVideoSenderParameters(entry: PeerEntry): Promise<void> {
    if (this.destroyed || entry.pc.signalingState === 'closed') return;

    if (entry.cameraVideoSender) {
      await configureVideoSenderParameters(
        entry.cameraVideoSender,
        'camera',
        this.cameraQuality
      );
    }

    for (const screenSender of entry.screenSenders) {
      if (screenSender.track?.kind === 'video') {
        await configureVideoSenderParameters(screenSender, 'screen', this.cameraQuality);
      }
    }
  }

  private async applyAllVideoSenderParameters(): Promise<void> {
    await Promise.all(
      Array.from(this.peers.values()).map((entry) =>
        this.applyPeerVideoSenderParameters(entry)
      )
    );
  }

  /**
   * Updates stream ID and media-state hints for a peer so incoming WebRTC streams are
   * accurately separated into Camera vs Screen Share.
   */
  public updatePeerStreamHints(socketId: string, hint: PeerStreamHint): void {
    const existing = this.peerHints.get(socketId) || {};
    const merged: PeerStreamHint = {
      ...existing,
      ...hint,
    };
    this.peerHints.set(socketId, merged);

    const entry = this.peers.get(socketId);
    if (entry) {
      this.reclassifyAndEmitRemoteStreams(entry);
    }
  }

  private isPolitePeer(remoteSocketId: string): boolean {
    const myId = this.socket.id ?? '';
    return myId.localeCompare(remoteSocketId) < 0;
  }

  private getOrCreatePeer(socketId: string): PeerEntry {
    const existing = this.peers.get(socketId);
    if (existing) return existing;

    const pc = new RTCPeerConnection({
      iceServers: this.iceServers,
      iceCandidatePoolSize: 4,
    });

    const entry: PeerEntry = {
      socketId,
      pc,
      cameraVideoSender: null,
      screenSenders: [],
      incomingStreams: new Map(),
      streamOrderCounter: 0,
      pendingIceCandidates: [],
      makingOffer: false,
      ignoreOffer: false,
      iceRestartTimer: null,
    };

    this.attachLocalMediaToPeer(entry);

    pc.onicecandidate = (event) => {
      if (this.destroyed || !event.candidate) return;
      this.socket.emit('webrtc-ice-candidate', {
        targetSocketId: socketId,
        candidate: event.candidate.toJSON(),
      });
    };

    pc.ontrack = (event) => {
      if (this.destroyed) return;

      const sourceStream = event.streams[0];
      const streamKey = sourceStream ? sourceStream.id : `track:${event.track.id}`;

      let record = entry.incomingStreams.get(streamKey);
      if (!record) {
        const containerStream = sourceStream ?? new MediaStream();
        record = {
          stream: containerStream,
          order: entry.streamOrderCounter++,
        };
        entry.incomingStreams.set(streamKey, record);

        containerStream.onremovetrack = () => {
          if (this.destroyed) return;
          if (getLiveTracks(containerStream).length === 0) {
            entry.incomingStreams.delete(streamKey);
          }
          this.reclassifyAndEmitRemoteStreams(entry);
        };
      }

      if (!record.stream.getTracks().some((t) => t.id === event.track.id)) {
        record.stream.addTrack(event.track);
      }

      event.track.onended = () => {
        if (this.destroyed) return;
        const current = entry.incomingStreams.get(streamKey);
        if (current && getLiveTracks(current.stream).length === 0) {
          entry.incomingStreams.delete(streamKey);
        }
        this.reclassifyAndEmitRemoteStreams(entry);
      };

      this.reclassifyAndEmitRemoteStreams(entry);
    };

    pc.onconnectionstatechange = () => {
      if (this.destroyed) return;
      const state = pc.connectionState as PeerConnectionHealth;
      this.callbacks.onConnectionStateChange?.(socketId, state);

      if (state === 'connected') {
        if (entry.iceRestartTimer) {
          clearTimeout(entry.iceRestartTimer);
          entry.iceRestartTimer = null;
        }
        // Re-assert high-bitrate sender ceilings once ICE/DTLS transport is active
        void this.applyPeerVideoSenderParameters(entry);
      } else if (state === 'failed') {
        void this.attemptIceRestart(entry);
      } else if (state === 'disconnected') {
        if (entry.iceRestartTimer) clearTimeout(entry.iceRestartTimer);
        entry.iceRestartTimer = setTimeout(() => {
          if (!this.destroyed && pc.connectionState === 'disconnected') {
            void this.attemptIceRestart(entry);
          }
        }, 4500);
      }
    };

    this.peers.set(socketId, entry);
    return entry;
  }

  private reclassifyAndEmitRemoteStreams(entry: PeerEntry): void {
    const hint = this.peerHints.get(entry.socketId);

    const liveRecords: IncomingStreamRecord[] = [];
    for (const [key, rec] of entry.incomingStreams.entries()) {
      const liveTracks = getLiveTracks(rec.stream);
      if (liveTracks.length === 0) {
        entry.incomingStreams.delete(key);
      } else {
        liveRecords.push(rec);
      }
    }
    liveRecords.sort((a, b) => a.order - b.order);

    let cameraRec: IncomingStreamRecord | null = null;
    let screenRec: IncomingStreamRecord | null = null;

    if (hint?.screenStreamId) {
      screenRec =
        liveRecords.find((r) => r.stream.id === hint.screenStreamId) ?? null;
    }
    if (hint?.cameraStreamId) {
      cameraRec =
        liveRecords.find(
          (r) => r.stream.id === hint.cameraStreamId && r !== screenRec
        ) ?? null;
    }

    const remaining = liveRecords.filter((r) => r !== cameraRec && r !== screenRec);
    const remainingWithVideo = remaining.filter(
      (r) => getLiveTracks(r.stream).some((t) => t.kind === 'video')
    );

    if (hint?.screenSharing && !screenRec) {
      if (cameraRec && remainingWithVideo.length > 0) {
        screenRec = remainingWithVideo[remainingWithVideo.length - 1];
      } else if (!cameraRec && remainingWithVideo.length >= 2) {
        cameraRec = remainingWithVideo[0];
        screenRec = remainingWithVideo[remainingWithVideo.length - 1];
      } else if (
        !cameraRec &&
        remainingWithVideo.length === 1 &&
        hint.videoEnabled === false
      ) {
        screenRec = remainingWithVideo[0];
      }
    } else if (!hint?.screenSharing) {
      screenRec = null;
    }

    if (!cameraRec) {
      const fallbackCam = liveRecords.find((r) => r !== screenRec) ?? null;
      if (fallbackCam) {
        cameraRec = fallbackCam;
      }
    }

    const nextCameraStream = cameraRec
      ? new MediaStream(getLiveTracks(cameraRec.stream))
      : null;
    const nextScreenStream =
      screenRec && hint?.screenSharing !== false
        ? new MediaStream(getLiveTracks(screenRec.stream))
        : null;

    this.callbacks.onRemoteStreamsUpdated(entry.socketId, {
      cameraStream: nextCameraStream,
      screenStream: nextScreenStream,
    });
  }

  private attachLocalMediaToPeer(entry: PeerEntry): void {
    const { pc } = entry;
    const audioTrack = this.cameraStream?.getAudioTracks()[0] ?? null;
    const cameraVideoTrack = this.cameraStream?.getVideoTracks()[0] ?? null;

    if (audioTrack && this.cameraStream) {
      pc.addTrack(audioTrack, this.cameraStream);
    } else {
      pc.addTransceiver('audio', { direction: 'recvonly' });
    }

    if (cameraVideoTrack && this.cameraStream) {
      applyContentHint(cameraVideoTrack, 'motion');
      entry.cameraVideoSender = pc.addTrack(cameraVideoTrack, this.cameraStream);
      void configureVideoSenderParameters(
        entry.cameraVideoSender,
        'camera',
        this.cameraQuality
      );
    } else {
      pc.addTransceiver('video', { direction: 'recvonly' });
    }

    if (this.isScreenSharing && this.screenStream) {
      for (const track of this.screenStream.getTracks()) {
        if (track.kind === 'video') {
          applyContentHint(track, 'detail');
        }
        const sender = pc.addTrack(track, this.screenStream);
        entry.screenSenders.push(sender);
        if (track.kind === 'video') {
          void configureVideoSenderParameters(sender, 'screen', this.cameraQuality);
        }
      }
    }
  }

  public async connectToPeers(peerSocketIds: string[]): Promise<void> {
    if (this.destroyed) return;
    await Promise.all(
      peerSocketIds
        .filter((id) => id && id !== this.socket.id)
        .map((id) => this.createAndSendOffer(id))
    );
  }

  public async createAndSendOffer(
    socketId: string,
    options?: RTCOfferOptions
  ): Promise<void> {
    if (this.destroyed || socketId === this.socket.id) return;
    const entry = this.getOrCreatePeer(socketId);

    try {
      entry.makingOffer = true;
      const offer = await entry.pc.createOffer(options);
      if (this.destroyed || entry.pc.signalingState === 'closed') return;
      await entry.pc.setLocalDescription(offer);

      if (entry.pc.localDescription) {
        this.socket.emit('webrtc-offer', {
          targetSocketId: socketId,
          sdp: entry.pc.localDescription.toJSON(),
        });
      }
    } catch (error) {
      console.warn(`[WebRTC] Offer failed for ${socketId}:`, error);
    } finally {
      entry.makingOffer = false;
    }
  }

  private async handleIncomingOffer(
    fromSocketId: string,
    sdp: RTCSessionDescriptionInit
  ): Promise<void> {
    if (this.destroyed || fromSocketId === this.socket.id) return;
    const entry = this.getOrCreatePeer(fromSocketId);
    const { pc } = entry;

    try {
      const polite = this.isPolitePeer(fromSocketId);
      const offerCollision = entry.makingOffer || pc.signalingState !== 'stable';
      entry.ignoreOffer = !polite && offerCollision;

      if (entry.ignoreOffer) {
        return;
      }

      if (offerCollision && polite) {
        await Promise.all([
          pc.setLocalDescription({ type: 'rollback' }),
          pc.setRemoteDescription(new RTCSessionDescription(sdp)),
        ]);
      } else {
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      }

      await this.flushPendingIceCandidates(entry);

      const answer = await pc.createAnswer();
      if (this.destroyed || pc.signalingState === 'closed') return;
      await pc.setLocalDescription(answer);

      if (pc.localDescription) {
        this.socket.emit('webrtc-answer', {
          targetSocketId: fromSocketId,
          sdp: pc.localDescription.toJSON(),
        });
      }

      void this.applyPeerVideoSenderParameters(entry);
    } catch (error) {
      console.warn(`[WebRTC] Handling offer from ${fromSocketId} failed:`, error);
    }
  }

  private async handleIncomingAnswer(
    fromSocketId: string,
    sdp: RTCSessionDescriptionInit
  ): Promise<void> {
    if (this.destroyed) return;
    const entry = this.peers.get(fromSocketId);
    if (!entry) return;

    try {
      if (entry.pc.signalingState === 'have-local-offer') {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(sdp));
        await this.flushPendingIceCandidates(entry);
        void this.applyPeerVideoSenderParameters(entry);
      }
    } catch (error) {
      console.warn(`[WebRTC] Handling answer from ${fromSocketId} failed:`, error);
    }
  }

  private async handleIncomingIceCandidate(
    fromSocketId: string,
    candidate: RTCIceCandidateInit
  ): Promise<void> {
    if (this.destroyed) return;
    const entry = this.getOrCreatePeer(fromSocketId);

    if (!entry.pc.remoteDescription) {
      entry.pendingIceCandidates.push(candidate);
      return;
    }

    try {
      await entry.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (error) {
      if (!entry.ignoreOffer) {
        console.warn(`[WebRTC] Adding ICE candidate from ${fromSocketId} failed:`, error);
      }
    }
  }

  private async flushPendingIceCandidates(entry: PeerEntry): Promise<void> {
    if (entry.pendingIceCandidates.length === 0) return;
    const queued = entry.pendingIceCandidates.splice(0, entry.pendingIceCandidates.length);
    for (const candidate of queued) {
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // Ignore stale ICE candidates from superseded offers
      }
    }
  }

  private async attemptIceRestart(entry: PeerEntry): Promise<void> {
    if (this.destroyed || entry.pc.signalingState === 'closed') return;
    if (this.isPolitePeer(entry.socketId)) return;
    await this.createAndSendOffer(entry.socketId, { iceRestart: true });
  }

  /**
   * Starts crisp 1080p@30fps Screen Sharing (`contentHint = 'detail'`, 6 Mbps ceiling)
   * as a second concurrent WebRTC stream while keeping the local camera untouched.
   */
  public async startScreenShare(): Promise<MediaStream | null> {
    if (this.destroyed) return null;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      throw new Error('Screen sharing is not supported in this browser.');
    }

    const displayStream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        frameRate: { ideal: 30, max: 60 },
      },
      audio: true,
    });

    const screenVideoTrack = displayStream.getVideoTracks()[0];
    if (!screenVideoTrack) {
      displayStream.getTracks().forEach((t) => t.stop());
      return null;
    }

    applyContentHint(screenVideoTrack, 'detail');

    if (this.screenStream) {
      await this.stopScreenShare();
    }

    this.screenStream = displayStream;
    this.isScreenSharing = true;

    const renegotiateIds: string[] = [];
    for (const [socketId, entry] of this.peers.entries()) {
      if (entry.pc.signalingState === 'closed') continue;
      for (const track of displayStream.getTracks()) {
        const sender = entry.pc.addTrack(track, displayStream);
        entry.screenSenders.push(sender);
        if (track.kind === 'video') {
          void configureVideoSenderParameters(sender, 'screen', this.cameraQuality);
        }
      }
      renegotiateIds.push(socketId);
    }

    if (renegotiateIds.length > 0) {
      await Promise.all(renegotiateIds.map((id) => this.createAndSendOffer(id)));
    }

    screenVideoTrack.onended = () => {
      void this.stopScreenShare();
    };

    this.callbacks.onLocalScreenStreamChanged?.(displayStream);
    return displayStream;
  }

  /**
   * Stops ONLY the concurrent Screen Share stream via `pc.removeTrack(sender)` + renegotiation.
   */
  public async stopScreenShare(): Promise<void> {
    if (!this.isScreenSharing && !this.screenStream) return;

    const oldScreenStream = this.screenStream;
    this.screenStream = null;
    this.isScreenSharing = false;

    const renegotiateIds: string[] = [];
    for (const [socketId, entry] of this.peers.entries()) {
      if (entry.pc.signalingState === 'closed') continue;
      if (entry.screenSenders.length > 0) {
        for (const sender of entry.screenSenders) {
          try {
            entry.pc.removeTrack(sender);
          } catch (error) {
            console.warn(`[WebRTC] removeTrack failed for ${socketId}:`, error);
          }
        }
        entry.screenSenders = [];
        renegotiateIds.push(socketId);
      }
    }

    if (renegotiateIds.length > 0) {
      await Promise.all(renegotiateIds.map((id) => this.createAndSendOffer(id)));
    }

    if (oldScreenStream) {
      oldScreenStream.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
    }

    this.callbacks.onLocalScreenStreamChanged?.(null);
    this.callbacks.onScreenShareEnded?.();
  }

  public setAudioEnabled(enabled: boolean): boolean {
    const audioTracks = this.cameraStream?.getAudioTracks() ?? [];
    audioTracks.forEach((track) => {
      track.enabled = enabled;
    });
    return audioTracks.length > 0 ? enabled : false;
  }

  public setVideoEnabled(enabled: boolean): boolean {
    const videoTracks = this.cameraStream?.getVideoTracks() ?? [];
    videoTracks.forEach((track) => {
      track.enabled = enabled;
    });
    return videoTracks.length > 0 ? enabled : false;
  }

  public async updateCameraStream(newStream: MediaStream | null): Promise<void> {
    const previous = this.cameraStream;
    this.cameraStream = newStream;

    const nextAudio = newStream?.getAudioTracks()[0] ?? null;
    const nextVideo = newStream?.getVideoTracks()[0] ?? null;
    applyContentHint(nextVideo ?? undefined, 'motion');

    const renegotiateIds: string[] = [];

    for (const [socketId, entry] of this.peers.entries()) {
      if (entry.pc.signalingState === 'closed') continue;
      const screenSenderSet = new Set(entry.screenSenders);

      for (const [kind, nextTrack] of [
        ['audio', nextAudio],
        ['video', nextVideo],
      ] as const) {
        const transceiver = entry.pc
          .getTransceivers()
          .find(
            (t) =>
              !screenSenderSet.has(t.sender) &&
              (t.receiver.track?.kind === kind || t.sender.track?.kind === kind)
          );
        if (transceiver) {
          await transceiver.sender.replaceTrack(nextTrack);
          if (kind === 'video') {
            entry.cameraVideoSender = transceiver.sender;
            await configureVideoSenderParameters(
              transceiver.sender,
              'camera',
              this.cameraQuality
            );
          }
          if (nextTrack && transceiver.direction === 'recvonly') {
            transceiver.direction = 'sendrecv';
            renegotiateIds.push(socketId);
          }
        } else if (nextTrack && newStream) {
          const sender = entry.pc.addTrack(nextTrack, newStream);
          if (kind === 'video') {
            entry.cameraVideoSender = sender;
            await configureVideoSenderParameters(sender, 'camera', this.cameraQuality);
          }
          renegotiateIds.push(socketId);
        }
      }
    }

    if (renegotiateIds.length > 0) {
      const uniqueIds = Array.from(new Set(renegotiateIds));
      await Promise.all(uniqueIds.map((id) => this.createAndSendOffer(id)));
    }

    this.callbacks.onLocalCameraStreamChanged?.(newStream);

    if (previous && previous !== newStream) {
      previous.getTracks().forEach((t) => t.stop());
    }
  }

  public removePeer(socketId: string): void {
    this.peerHints.delete(socketId);
    const entry = this.peers.get(socketId);
    if (!entry) return;

    if (entry.iceRestartTimer) {
      clearTimeout(entry.iceRestartTimer);
    }
    entry.pc.onicecandidate = null;
    entry.pc.ontrack = null;
    entry.pc.onconnectionstatechange = null;
    entry.pc.close();

    this.peers.delete(socketId);
    this.callbacks.onRemotePeerRemoved(socketId);
  }

  public destroy(stopLocalTracks = true): void {
    this.destroyed = true;

    this.socket.off('webrtc-offer', this.handleOfferBound);
    this.socket.off('webrtc-answer', this.handleAnswerBound);
    this.socket.off('webrtc-ice-candidate', this.handleIceCandidateBound);

    for (const [socketId] of this.peers) {
      this.removePeer(socketId);
    }
    this.peers.clear();
    this.peerHints.clear();

    if (this.screenStream) {
      this.screenStream.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      this.screenStream = null;
      this.isScreenSharing = false;
    }

    if (stopLocalTracks && this.cameraStream) {
      this.cameraStream.getTracks().forEach((t) => t.stop());
      this.cameraStream = null;
    }
  }
}
