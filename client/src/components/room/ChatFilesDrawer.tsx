import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  Download,
  FileArchive,
  FileImage,
  FileSpreadsheet,
  FileText,
  KeyRound,
  Lock,
  Paperclip,
  Send,
  ShieldCheck,
  UploadCloud,
  X,
} from 'lucide-react';
import { api, ApiError, ensureCsrfToken, getCsrfToken } from '../../lib/api';
import type { SharedFile } from '../../types';
import type { E2EEKeyBundle } from '../../lib/crypto';

export interface DisplayChatMessage {
  id: string | number;
  senderId: string | number;
  senderName: string;
  plaintext: string;
  e2eeClient: boolean;
  decryptedOk: boolean;
  createdAt: string;
  isSelf?: boolean;
}

interface ChatFilesDrawerProps {
  roomCode: string;
  roomToken: string;
  authToken?: string | null;
  messages: DisplayChatMessage[];
  files: SharedFile[];
  keyBundle: E2EEKeyBundle | null;
  initialTab?: 'chat' | 'files';
  onSendMessage: (plaintext: string) => Promise<void>;
  onFileUploaded: (file: SharedFile) => void;
  onOpenSecuritySettings?: () => void;
  onUploadError?: (title: string, detail?: string) => void;
  onClose: () => void;
}

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const ALLOWED_ACCEPT =
  '.pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.docx,.zip,application/pdf,image/png,image/jpeg,image/webp,text/plain,text/csv,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/zip';

function formatTime(iso: string): string {
  try {
    const date = new Date(iso);
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getFileIcon(mimeType: string) {
  if (mimeType.startsWith('image/')) return <FileImage className="w-4 h-4 text-[#5CA382]" />;
  if (mimeType.includes('csv') || mimeType.includes('sheet'))
    return <FileSpreadsheet className="w-4 h-4 text-[#D89B3C]" />;
  if (mimeType.includes('zip') || mimeType.includes('archive'))
    return <FileArchive className="w-4 h-4 text-[#D14D28]" />;
  return <FileText className="w-4 h-4 text-[#C6BEB2]" />;
}

function toFriendlyFileError(code?: string, serverMessage?: string): string {
  switch (code) {
    case 'FILE_TOO_LARGE':
      return 'This file is too large. Please upload a file smaller than 10 MB.';
    case 'FILE_SIGNATURE_MISMATCH':
      return "This file's contents don't match its file extension. Please check the file and try again.";
    case 'INVALID_FILE_TYPE':
      if (serverMessage && !/magic|mime|signature|spoof/i.test(serverMessage)) {
        return serverMessage;
      }
      return serverMessage || 'This file format is not supported. Allowed formats: PDF, PNG, JPEG, WebP, TXT, CSV, DOCX, and ZIP.';
    case 'RATE_LIMITED':
      return 'Too many file uploads right now. Please wait a moment and try again.';
    case 'CSRF_FORBIDDEN':
      return 'Your session security check expired. Refresh the page and try uploading again.';
    default:
      return serverMessage || 'This file could not be uploaded. Please try a supported file under 10 MB.';
  }
}

export const ChatFilesDrawer: React.FC<ChatFilesDrawerProps> = ({
  roomCode,
  roomToken,
  messages,
  files,
  keyBundle,
  initialTab = 'chat',
  onSendMessage,
  onFileUploaded,
  onOpenSecuritySettings,
  onUploadError,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<'chat' | 'files'>(initialTab);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);

  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | number | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (activeTab === 'chat') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, activeTab]);

  const handleSubmitMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setDraft('');
    try {
      await onSendMessage(trimmed);
    } finally {
      setSending(false);
    }
  };

  const uploadSingleFile = async (file: File) => {
    setUploadError(null);
    if (file.size === 0) {
      const msg = 'This file appears to be empty. Please choose a valid file to share.';
      setUploadError(msg);
      onUploadError?.('File upload rejected', msg);
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      const msg = 'This file is too large. Please upload a file smaller than 10 MB.';
      setUploadError(msg);
      onUploadError?.('File upload rejected', msg);
      return;
    }

    setUploading(true);
    setUploadProgress(15);

    try {
      let csrfToken = getCsrfToken();
      if (!csrfToken) {
        csrfToken = await ensureCsrfToken();
      }

      const formData = new FormData();
      formData.append('file', file);

      const uploadedFile = await new Promise<SharedFile>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `/api/v1/rooms/${encodeURIComponent(roomCode)}/upload`);
        xhr.withCredentials = true;
        xhr.setRequestHeader('x-room-token', roomToken);
        if (csrfToken) {
          xhr.setRequestHeader('x-csrf-token', csrfToken);
        }

        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) {
            const pct = Math.min(95, Math.round((event.loaded / event.total) * 100));
            setUploadProgress(pct);
          }
        };

        xhr.onload = () => {
          try {
            const json = JSON.parse(xhr.responseText || '{}') as {
              file?: SharedFile;
              error?: string;
              message?: string;
              code?: string;
            };
            if (xhr.status >= 200 && xhr.status < 300 && json.file) {
              setUploadProgress(100);
              resolve(json.file);
            } else {
              const code =
                json.code || (xhr.status === 413 ? 'FILE_TOO_LARGE' : undefined);
              reject(new Error(toFriendlyFileError(code, json.error || json.message)));
            }
          } catch {
            reject(new Error('Unexpected response while uploading file. Please try again.'));
          }
        };

        xhr.onerror = () =>
          reject(new Error('Network error while uploading file. Check your connection and try again.'));
        xhr.send(formData);
      });

      onFileUploaded(uploadedFile);
    } catch (err) {
      const friendlyMsg =
        err instanceof Error ? err.message : 'File upload failed. Please try again.';
      setUploadError(friendlyMsg);
      onUploadError?.('File upload rejected', friendlyMsg);
    } finally {
      setTimeout(() => {
        setUploading(false);
        setUploadProgress(0);
      }, 300);
    }
  };

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void uploadSingleFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      setActiveTab('files');
      void uploadSingleFile(file);
    }
  };

  const handleAuthenticatedDownload = async (file: SharedFile) => {
    setUploadError(null);
    setDownloadingId(file.id);

    try {
      const blob = await api.downloadRoomFile(roomCode, String(file.id), roomToken);
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = file.fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(objectUrl);
    } catch (err) {
      const friendlyMsg =
        err instanceof ApiError
          ? err.message
          : 'Could not download this file. Please try again.';
      setUploadError(friendlyMsg);
      onUploadError?.('Download failed', friendlyMsg);
    } finally {
      setDownloadingId(null);
    }
  };

  const e2eeStripLabel = !keyBundle
    ? 'Encrypted in Transit'
    : keyBundle.keySource === 'fragment+passphrase'
      ? 'AES-256-GCM · #k= + Passphrase'
      : keyBundle.keySource === 'fragment'
        ? 'AES-256-GCM · Invite #k= Key'
        : keyBundle.keySource === 'passphrase'
          ? 'AES-256-GCM · Custom Passphrase'
          : 'AES-256-GCM · Default Fallback Key';

  const emptyChatE2eeCopy =
    keyBundle?.keySource === 'fragment+passphrase'
      ? 'Messages are encrypted in your browser with AES-256-GCM using your invite #k= key and shared passphrase before leaving this device.'
      : keyBundle?.keySource === 'fragment'
        ? 'Messages are encrypted in your browser with AES-256-GCM using your invite #k= key before leaving this device.'
        : keyBundle?.keySource === 'passphrase'
          ? 'Messages are encrypted in your browser with AES-256-GCM using your custom shared passphrase before leaving this device.'
          : 'Messages are encrypted in your browser with AES-256-GCM using the default room-code key. Set a custom passphrase in the E2EE panel for stronger privacy.';

  return (
    <motion.aside
      initial={{ x: 320, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: 320, opacity: 0 }}
      transition={{ type: 'spring', stiffness: 340, damping: 32 }}
      aria-label="Encrypted Chat and Shared Files"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      className="flex flex-col w-full sm:w-96 h-full bg-[#191614] border-l border-[#2C2722] text-[#F4EFE6] shrink-0 overflow-hidden"
    >
      {/* Header + Tabs */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-[#2B2621]">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#12100E] border border-[#2C2621]">
          <button
            type="button"
            onClick={() => setActiveTab('chat')}
            className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              activeTab === 'chat'
                ? 'bg-[#2A2520] text-[#F4EFE6]'
                : 'text-[#9C9288] hover:text-[#DFD7CB]'
            }`}
          >
            Chat ({messages.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('files')}
            className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              activeTab === 'files'
                ? 'bg-[#2A2520] text-[#F4EFE6]'
                : 'text-[#9C9288] hover:text-[#DFD7CB]'
            }`}
          >
            Files ({files.length})
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close chat and files drawer"
          className="p-1.5 rounded-lg text-[#9C9288] hover:text-[#F4EFE6] hover:bg-[#26221E] transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* E2EE Strip */}
      <div className="flex items-center justify-between px-4 py-2 bg-[#141210] border-b border-[#26211D] text-[11px] font-mono">
        <span
          className={`inline-flex items-center gap-1.5 ${
            keyBundle?.isWeakFallback ? 'text-[#E6B566]' : 'text-[#7FC0A2]'
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>{e2eeStripLabel}</span>
        </span>
        {keyBundle && (
          <span className="text-[#8A8076]">{keyBundle.fingerprint.slice(0, 9)}</span>
        )}
      </div>

      {/* Stage A Weak Fallback Banner */}
      {keyBundle?.isWeakFallback && activeTab === 'chat' && (
        <div
          role="status"
          className="flex items-center justify-between gap-2.5 px-4 py-2.5 bg-[#2A2116] border-b border-[#5C4422] text-xs text-[#F3D7A4]"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#D89B3C]" />
            <span className="leading-snug">
              Using default room-code encryption key. Set a custom passphrase for stronger end-to-end privacy.
            </span>
          </div>
          {onOpenSecuritySettings && (
            <button
              type="button"
              onClick={onOpenSecuritySettings}
              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#D89B3C] hover:bg-[#E3A94D] text-[#1C1917] font-semibold text-[11px] transition-colors cursor-pointer"
            >
              <KeyRound className="w-3 h-3" />
              <span>Set Passphrase</span>
            </button>
          )}
        </div>
      )}

      {/* CHAT TAB */}
      {activeTab === 'chat' ? (
        <>
          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-4">
                <div className="w-11 h-11 rounded-2xl bg-[#221E1B] border border-[#342E28] flex items-center justify-center text-[#5CA382] mb-3">
                  <Lock className="w-5 h-5" />
                </div>
                <p className="text-sm font-medium text-[#E8E0D4]">
                  No messages yet
                </p>
                <p className="mt-1 text-xs text-[#8C8379] leading-relaxed">
                  {emptyChatE2eeCopy}
                </p>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${msg.isSelf ? 'items-end' : 'items-start'}`}
                >
                  <div className="flex items-center gap-1.5 mb-1 px-1">
                    <span className="text-[11px] font-medium text-[#B8AFA4]">
                      {msg.isSelf ? 'You' : msg.senderName}
                    </span>
                    <span className="text-[10px] font-mono text-[#766E66]">
                      {formatTime(msg.createdAt)}
                    </span>
                    {msg.e2eeClient && (
                      <span
                        title={
                          msg.decryptedOk
                            ? 'Verified client-side AES-256-GCM encryption'
                            : 'Encrypted with a different key or passphrase'
                        }
                      >
                        {msg.decryptedOk ? (
                          <Lock className="w-2.5 h-2.5 text-[#5CA382]" />
                        ) : (
                          <AlertTriangle className="w-2.5 h-2.5 text-[#D89B3C]" />
                        )}
                      </span>
                    )}
                  </div>

                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-xs sm:text-sm leading-relaxed break-words whitespace-pre-wrap ${
                      !msg.decryptedOk
                        ? 'bg-[#2A221A] border border-[#6E512E] text-[#E6BC77] italic'
                        : msg.isSelf
                        ? 'bg-[#D14D28] text-[#FAF7F2] rounded-tr-sm'
                        : 'bg-[#24201C] border border-[#332D28] text-[#F4EFE6] rounded-tl-sm'
                    }`}
                  >
                    {msg.plaintext}
                  </div>
                </div>
              ))
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Chat Composer */}
          <form
            onSubmit={handleSubmitMessage}
            className="p-3 border-t border-[#2B2621] bg-[#161412]"
          >
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('files');
                  fileInputRef.current?.click();
                }}
                title="Share a file"
                aria-label="Share a file"
                className="p-2.5 rounded-xl bg-[#221E1B] hover:bg-[#2B2622] border border-[#332D28] text-[#BDB4A9] transition-colors cursor-pointer shrink-0"
              >
                <Paperclip className="w-4 h-4" />
              </button>
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Write an encrypted message..."
                maxLength={2000}
                className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl bg-[#221E1B] border border-[#332D28] focus:border-[#4F8A70] focus:outline-none text-sm text-[#F4EFE6] placeholder:text-[#786F66]"
              />
              <button
                type="submit"
                disabled={!draft.trim() || sending}
                aria-label="Send message"
                className="p-2.5 rounded-xl bg-[#D14D28] hover:bg-[#DF5B36] disabled:opacity-40 text-[#FAF7F2] transition-colors cursor-pointer shrink-0"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
          </form>
        </>
      ) : (
        /* FILES TAB */
        <div className="flex-1 flex flex-col overflow-hidden p-4 gap-4">
          <input
            ref={fileInputRef}
            type="file"
            accept={ALLOWED_ACCEPT}
            onChange={handleFilePick}
            className="hidden"
          />

          {/* Drag & Drop Upload Zone */}
          <div
            onClick={() => !uploading && fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !uploading) {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`flex flex-col items-center justify-center gap-2 p-5 rounded-2xl border-2 border-dashed transition-colors cursor-pointer ${
              dragging
                ? 'border-[#D14D28] bg-[#2D1F1A]'
                : 'border-[#38312B] hover:border-[#52483F] bg-[#1F1C19]'
            }`}
          >
            <UploadCloud className="w-6 h-6 text-[#D14D28]" />
            <div className="text-center">
              <p className="text-xs font-medium text-[#EFE8DC]">
                {uploading ? 'Verifying & uploading...' : 'Drop a file or click to browse'}
              </p>
              <p className="mt-0.5 text-[11px] font-mono text-[#8A8076]">
                PDF, PNG, JPEG, WebP, TXT, CSV, DOCX, ZIP · Max 10 MB
              </p>
            </div>

            {uploading && (
              <div className="w-full mt-2 h-1.5 rounded-full bg-[#2C2722] overflow-hidden">
                <div
                  className="h-full bg-[#4F8A70] transition-all duration-150"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            )}
          </div>

          {uploadError && (
            <div
              role="alert"
              className="flex items-start gap-2 px-3 py-2.5 rounded-xl bg-[#321E19] border border-[#7A3828] text-xs text-[#F5B4A3]"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#E56A46]" />
              <span>{uploadError}</span>
            </div>
          )}

          {/* Shared Files List */}
          <div className="flex-1 overflow-y-auto space-y-2.5 pr-0.5">
            {files.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#8C8379]">
                No files shared in this room yet.
              </div>
            ) : (
              files.map((file) => (
                <div
                  key={file.id}
                  className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#221E1B] border border-[#322C27]"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-[#161412] border border-[#2D2823] flex items-center justify-center shrink-0">
                      {getFileIcon(file.mimeType)}
                    </div>
                    <div className="min-w-0">
                      <p
                        className="text-xs font-medium text-[#F4EFE6] truncate"
                        title={file.fileName}
                      >
                        {file.fileName}
                      </p>
                      <p className="text-[11px] font-mono text-[#948B81] truncate">
                        {formatBytes(file.fileSize)} · {file.uploaderName}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={downloadingId === file.id}
                    onClick={() => void handleAuthenticatedDownload(file)}
                    title={`Download ${file.fileName}`}
                    aria-label={`Download ${file.fileName}`}
                    className="p-2 rounded-lg bg-[#2C2722] hover:bg-[#3A332C] text-[#E8E0D4] border border-[#3F3831] transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </motion.aside>
  );
};
