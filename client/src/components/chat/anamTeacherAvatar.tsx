import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { createClient, AnamEvent, type AnamClient, type Message } from "@anam-ai/js-sdk";
import { Paperclip, X, FileText, Image as ImageIcon, Loader2 } from "lucide-react";
import "./anamTeacherAvatar.css";

type InteractionMode = "text" | "voice";

type GenerateReplyRequestMessage = {
  role: "user" | "assistant" | "persona" | "system";
  content: string;
};

type GenerateReplyResponse = {
  replyText: string;
  spokenText?: string;
};

type SessionTokenResponse = {
  sessionToken: string;
};

interface TeacherAvatarProps {
  avatarId?: string;
  voiceId?: string;
  personaName?: string;
  tutorId?: number;
  sessionToken?: string;
  languageCode?: string;
  lessonContext?: string;
  systemPrompt?: string;
  idleTimeoutSeconds?: number;
  className?: string;
}

export interface TeacherAvatarRef {
  speakText: (text: string) => Promise<void>;
}

const splitIntoChunks = (text: string, maxChars = 180): string[] => {
  const cleaned = text.trim();
  if (!cleaned) return [];
  const chunks: string[] = [];
  let remaining = cleaned;
  while (remaining.length > maxChars) {
    const pivot = remaining.lastIndexOf(" ", maxChars);
    const cut = pivot > 40 ? pivot : maxChars;
    chunks.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
};

const normalizeAnamLanguageCode = (languageCode?: string) => {
  const normalized = String(languageCode || "").trim();
  if (!normalized) return undefined;
  if (/^en(-|_)?us$/i.test(normalized)) return "en";
  if (/^hi(-|_)?in$/i.test(normalized)) return "hi";
  return normalized;
};

const parseJsonResponse = async <T,>(response: Response, endpoint: string): Promise<T> => {
  const bodyText = await response.text();
  if (!response.ok) {
    let parsedError: any = null;
    try {
      parsedError = bodyText ? JSON.parse(bodyText) : null;
    } catch (_error) {
      parsedError = null;
    }
    const message =
      parsedError?.message ||
      parsedError?.error ||
      bodyText ||
      `${endpoint} failed with status ${response.status}`;
    throw new Error(String(message));
  }

  let parsed: T | null = null;
  try {
    parsed = bodyText ? (JSON.parse(bodyText) as T) : null;
  } catch (_error) {
    parsed = null;
  }

  if (!parsed) {
    const snippet = bodyText.slice(0, 140).replace(/\s+/g, " ");
    throw new Error(
      `${endpoint} returned non-JSON response. If you just pulled code changes, restart the backend server. Response starts with: ${snippet}`,
    );
  }

  return parsed;
};

const formatAnamErrorMessage = (error: unknown, fallback: string) => {
  if (!error) return fallback;
  const anyError = error as any;
  const base =
    String(anyError?.details?.cause || anyError?.message || anyError?.cause || "").trim() || fallback;
  if (/concurrent session limit/i.test(base)) {
    return "Anam concurrent session limit reached. Disconnect other active sessions (or wait a minute) and try Connect again.";
  }
  return base;
};

const humanizeBoardMath = (raw: string) => {
  let text = String(raw || "").trim();
  const hadMath = /\\|\$/.test(text);
  if (!hadMath) return { text, isEquation: false };

  // The board is a visual teaching surface, not a LaTeX console. Convert the
  // most common mathematical commands into readable Unicode/plain notation.
  text = text
    .replace(/\$\$/g, "")
    .replace(/\$/g, "")
    .replace(/\\left|\\right|\\Bigl|\\Bigr|\\Big|\\bigl|\\bigr|\\quad|\\qquad/g, "")
    .replace(/\\text\{([^{}]*)\}/g, "$1")
    .replace(/\\mathrm\{([^{}]*)\}/g, "$1")
    .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, "($1)/($2)")
    .replace(/\\sqrt\{([^{}]*)\}/g, "√($1)")
    .replace(/\\pi\b/g, "π")
    .replace(/\\theta\b/g, "θ")
    .replace(/\\alpha\b/g, "α")
    .replace(/\\beta\b/g, "β")
    .replace(/\\gamma\b/g, "γ")
    .replace(/\\Delta\b/g, "Δ")
    .replace(/\\sum\b/g, "Σ")
    .replace(/\\int\b/g, "∫")
    .replace(/\\infty\b/g, "∞")
    .replace(/\\cdot\b/g, "·")
    .replace(/\\times\b/g, "×")
    .replace(/\\leq?\b/g, "≤")
    .replace(/\\geq?\b/g, "≥")
    .replace(/\\neq\b/g, "≠")
    .replace(/\\pm\b/g, "±")
    .replace(/\\rightarrow\b/g, "→")
    .replace(/\\to\b/g, "→")
    .replace(/\\,/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();

  // Turn simple grouped powers/subscripts into compact readable notation.
  text = text.replace(/\^\{([^{}]+)\}/g, "^($1)");
  text = text.replace(/_\{([^{}]+)\}/g, "_($1)");
  return { text, isEquation: true };
};

const unwrapTutorReply = (rawReply: string) => {
  let text = String(rawReply || "").trim();
  if (!text) return "";

  const fencedJsonMatch = text.match(/^```json\s*([\s\S]*?)```$/i);
  const candidate = fencedJsonMatch?.[1]?.trim() || text;

  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === "object" && typeof parsed.content === "string") {
      text = parsed.content.trim();
    }
  } catch {
    // Normal student-facing Markdown is expected; leave it untouched.
  }

  const embeddedContent = text.match(
    /\{\s*"content"\s*:\s*"([\s\S]*?)"\s*,\s*"(?:(?:emotion)|(?:suggestions)|(?:needsClarification)|(?:resources))"\s*:/i,
  );
  if (embeddedContent?.[1]) {
    text = embeddedContent[1]
      .replace(/\\"/g, '"')
      .replace(/\\n/g, "\n")
      .replace(/\\t/g, "\t")
      .trim();
  }

  return text
    .replace(/^```json\s*/i, "")
    .replace(/\s*```$/i, "")
    .replace(/^\s*(?:content|replyText|response)\s*:\s*/i, "")
    .trim();
};

export const TeacherAvatar = forwardRef<TeacherAvatarRef, TeacherAvatarProps>(function TeacherAvatar(
  {
    avatarId,
    voiceId,
    personaName = "AI Teacher",
    tutorId,
    sessionToken,
    languageCode = "en",
    lessonContext = "",
    systemPrompt = "",
    idleTimeoutSeconds = 120,
    className,
  },
  ref,
) {
  const videoElementId = useId().replace(/:/g, "_");
  const anamRef = useRef<AnamClient | null>(null);
  const idleTimerRef = useRef<number | null>(null);
  const listenerCleanupRef = useRef<Array<() => void>>([]);
  const lastHandledUserMessageIdRef = useRef<string>("");

  const [mode, setMode] = useState<InteractionMode>("text");
  const [status, setStatus] = useState<"connecting" | "connected" | "disconnected">("disconnected");
  const [isVideoReady, setIsVideoReady] = useState(false);
  const [isReplying, setIsReplying] = useState(false);
  const [isMicActive, setIsMicActive] = useState(false);
  const [isMicPermissionPending, setIsMicPermissionPending] = useState(false);
  const [micPermissionState, setMicPermissionState] = useState<"unknown" | "granted" | "denied" | "prompt">(
    "unknown",
  );
  const [errorMessage, setErrorMessage] = useState("");
  const [textQuestion, setTextQuestion] = useState("");
  const [activeAttachment, setActiveAttachment] = useState<{ id: number; fileName: string; fileType: string; fileSize?: number; hasExtractedText?: boolean } | null>(null);
  const [isUploadingAttachment, setIsUploadingAttachment] = useState(false);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const [boardText, setBoardText] = useState("");
  const [latestUserCaption, setLatestUserCaption] = useState("");
  const [latestPersonaCaption, setLatestPersonaCaption] = useState("");
  const boardBody = useMemo(() => {
    if (boardText.trim()) return boardText.trim();
    if (mode === "voice" && latestPersonaCaption.trim()) return latestPersonaCaption.trim();
    return "Ask a question in text mode, or speak in voice chat mode.";
  }, [boardText, mode, latestPersonaCaption]);
  const boardLines = useMemo(
    () =>
      boardBody
        .split("\n")
        .map((line) => line.trimEnd())
        .filter((line) => line.length > 0),
    [boardBody],
  );
  useEffect(() => {
    if (!sessionToken) return;
    let cancelled = false;
    fetch(`/api/chat/attachments/active?sessionToken=${encodeURIComponent(sessionToken)}`, { credentials: "include" })
      .then(async (response) => (response.ok ? response.json() : null))
      .then((attachment) => {
        if (!cancelled && attachment) setActiveAttachment(attachment);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [sessionToken]);

  const handleAttachmentUpload = useCallback(async (file: File) => {
    if (!sessionToken) {
      setErrorMessage("This tutoring session is not ready for file uploads yet.");
      return;
    }
    const allowed = ["pdf", "docx", "txt", "jpg", "jpeg", "png", "webp"];
    const extension = file.name.split(".").pop()?.toLowerCase() || "";
    if (!allowed.includes(extension)) {
      setErrorMessage("Please upload a PDF, DOCX, TXT, JPG, JPEG, PNG, or WEBP file.");
      return;
    }
    if (file.size > 50 * 1024 * 1024 || (["jpg", "jpeg", "png", "webp"].includes(extension) && file.size > 2.5 * 1024 * 1024)) {
      setErrorMessage("Files can be up to 50 MB; images must be 2.5 MB or smaller.");
      return;
    }
    setIsUploadingAttachment(true);
    setErrorMessage("");
    try {
      const formData = new FormData();
      formData.append("sessionToken", sessionToken);
      formData.append("file", file);
      const response = await fetch("/api/chat/attachments", {
        method: "POST",
        credentials: "include",
        body: formData,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.message || "Upload failed");
      setActiveAttachment(payload);
    } catch (error: any) {
      setErrorMessage(error?.message || "Failed to upload the file.");
    } finally {
      setIsUploadingAttachment(false);
      if (attachmentInputRef.current) attachmentInputRef.current.value = "";
    }
  }, [sessionToken]);

  const clearAttachment = useCallback(async () => {
    if (!sessionToken) return;
    try {
      await fetch("/api/chat/attachments/clear", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionToken }),
      });
      setActiveAttachment(null);
    } catch (error) {
      console.warn("Failed to clear attachment", error);
    }
  }, [sessionToken]);

  const statusText = errorMessage
    ? errorMessage
    : status === "connecting"
      ? "Connecting to tutor session..."
      : status === "connected"
        ? micPermissionState === "denied"
          ? "Live session active, but microphone access is denied."
          : "Live classroom session active."
        : "Not connected. Tap Connect to begin.";

  const clearListeners = useCallback(() => {
    for (const cleanup of listenerCleanupRef.current) cleanup();
    listenerCleanupRef.current = [];
  }, []);

  const stopStreaming = useCallback(async () => {
    if (idleTimerRef.current) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
    clearListeners();
    const client = anamRef.current;
    anamRef.current = null;
    lastHandledUserMessageIdRef.current = "";
    if (client) {
      try {
        await client.stopStreaming();
      } catch (error) {
        console.warn("Anam stopStreaming warning:", error);
      }
    }
    setStatus("disconnected");
    setIsMicActive(false);
    setIsMicPermissionPending(false);
    setIsReplying(false);
  }, [clearListeners]);

  const resetIdleTimer = useCallback(() => {
    if (idleTimerRef.current) {
      window.clearTimeout(idleTimerRef.current);
    }
    idleTimerRef.current = window.setTimeout(() => {
      void stopStreaming();
    }, Math.max(30, idleTimeoutSeconds) * 1000);
  }, [idleTimeoutSeconds, stopStreaming]);

  const streamReplyToPersona = useCallback(async (replyText: string) => {
    const client = anamRef.current;
    if (!client) throw new Error("Anam session is not connected");

    const shouldUnmuteAfter = isMicActive;
    try {
      // Prevent self-interruption while persona is talking.
      client.muteInputAudio();
    } catch (_error) {
      // no-op
    }

    try {
      const stream = client.createTalkMessageStream();
      const chunks = splitIntoChunks(replyText);
      if (chunks.length === 0) {
        return;
      }

      for (let i = 0; i < chunks.length; i++) {
        await stream.streamMessageChunk(chunks[i], i === chunks.length - 1);
      }
      await stream.endMessage();
    } finally {
      if (shouldUnmuteAfter) {
        try {
          client.unmuteInputAudio();
        } catch (_error) {
          // no-op
        }
      }
    }
  }, [isMicActive]);

  const requestReplyFromHistory = useCallback(
    async (messages: Message[]) => {
      const normalizedLanguage = normalizeAnamLanguageCode(languageCode) || "en";
      const history: GenerateReplyRequestMessage[] = messages
        .map((message): GenerateReplyRequestMessage => ({
          role:
            message.role === "persona"
              ? "persona"
              : message.role === "user"
                ? "user"
                : "assistant",
          content: String(message.content || "").trim(),
        }))
        .filter((message) => Boolean(message.content));

      if (!history.length) return;

      const response = await fetch("/api/generate-reply", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          history,
          tutorId,
          lessonContext,
          language: normalizedLanguage.startsWith("hi") ? "Hindi" : "English",
          attachmentId: activeAttachment?.id,
          sessionToken,
        }),
      });

      const payload = await parseJsonResponse<GenerateReplyResponse>(response, "/api/generate-reply");
      const replyText = unwrapTutorReply(payload.replyText || "");
      const spokenText = unwrapTutorReply(payload.spokenText || replyText);
      if (!replyText) throw new Error("LLM returned empty reply text");
      setBoardText(replyText);
      await streamReplyToPersona(spokenText || replyText);
    },
    [activeAttachment?.id, languageCode, lessonContext, sessionToken, streamReplyToPersona, tutorId],
  );

  const generateAndSpeakReply = useCallback(
    async (studentText: string) => {
      const cleaned = studentText.trim() || (activeAttachment ? "Please analyze the uploaded file and explain the relevant question or content step by step." : "");
      if (!cleaned) return;
      const response = await fetch("/api/generate-reply", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentText: cleaned,
          tutorId,
          lessonContext,
          language: (normalizeAnamLanguageCode(languageCode) || "en").startsWith("hi")
            ? "Hindi"
            : "English",
          attachmentId: activeAttachment?.id,
          sessionToken,
        }),
      });
      const payload = await parseJsonResponse<GenerateReplyResponse>(response, "/api/generate-reply");
      const replyText = unwrapTutorReply(payload.replyText || "");
      const spokenText = unwrapTutorReply(payload.spokenText || replyText);
      if (!replyText) {
        throw new Error("Generated reply was empty.");
      }
      setBoardText(replyText);
      await streamReplyToPersona(spokenText || replyText);
    },
    [activeAttachment?.id, languageCode, lessonContext, sessionToken, streamReplyToPersona, tutorId],
  );

  const speakText = useCallback(
    async (text: string) => {
      const client = anamRef.current;
      if (!client) {
        setErrorMessage("Avatar is not connected.");
        return;
      }
      const cleaned = text.trim();
      if (!cleaned) return;
      setErrorMessage("");
      setIsReplying(true);
      resetIdleTimer();
      try {
        setBoardText(cleaned);
        const shouldUnmuteAfter = isMicActive;
        try {
          client.muteInputAudio();
        } catch (_error) {
          // no-op
        }
        try {
          await client.talk(cleaned);
        } finally {
          if (shouldUnmuteAfter) {
            try {
              client.unmuteInputAudio();
            } catch (_error) {
              // no-op
            }
          }
        }
      } catch (error: any) {
        setErrorMessage(formatAnamErrorMessage(error, "Failed to send text to avatar"));
      } finally {
        setIsReplying(false);
      }
    },
    [resetIdleTimer],
  );

  useImperativeHandle(ref, () => ({ speakText }), [speakText]);

  const startStreaming = useCallback(async () => {
    if (anamRef.current) return;
    try {
      setStatus("connecting");
      setErrorMessage("");
      setIsVideoReady(false);

      const normalizedLanguageCode = normalizeAnamLanguageCode(languageCode);
      const tokenResponse = await fetch("/api/session-token", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          avatarId,
          voiceId,
          languageCode: normalizedLanguageCode,
          systemPrompt,
          lessonContext,
        }),
      });
      const tokenPayload = await parseJsonResponse<SessionTokenResponse>(
        tokenResponse,
        "/api/session-token",
      );
      if (!tokenPayload.sessionToken) {
        throw new Error("Session token response is missing sessionToken");
      }

      const anamClient = createClient(tokenPayload.sessionToken);
      anamRef.current = anamClient;

      const addListener = <K extends AnamEvent>(
        event: K,
        callback: Parameters<AnamClient["addListener"]>[1],
      ) => {
        anamClient.addListener(event, callback as any);
        listenerCleanupRef.current.push(() => {
          anamClient.removeListener(event, callback as any);
        });
      };

      addListener(AnamEvent.CONNECTION_ESTABLISHED, () => {
        setStatus("connected");
        setErrorMessage("");
        resetIdleTimer();
      });

      addListener(AnamEvent.CONNECTION_CLOSED, (_reason, details) => {
        setStatus("disconnected");
        setIsMicActive(false);
        setIsReplying(false);
        if (details) {
          setErrorMessage(`Connection closed: ${details}`);
        }
      });

      addListener(AnamEvent.VIDEO_PLAY_STARTED, () => {
        setIsVideoReady(true);
        resetIdleTimer();
      });

      addListener(AnamEvent.INPUT_AUDIO_STREAM_STARTED, () => {
        setIsMicActive(true);
        setIsMicPermissionPending(false);
        setMicPermissionState("granted");
      });

      addListener(AnamEvent.MIC_PERMISSION_PENDING, () => {
        setIsMicPermissionPending(true);
        setMicPermissionState("prompt");
      });

      addListener(AnamEvent.MIC_PERMISSION_GRANTED, () => {
        setIsMicPermissionPending(false);
        setMicPermissionState("granted");
      });

      addListener(AnamEvent.MIC_PERMISSION_DENIED, (error) => {
        setIsMicActive(false);
        setIsMicPermissionPending(false);
        setMicPermissionState("denied");
        setErrorMessage(
          `Microphone permission denied: ${error || "Please allow mic access for voice mode."}`,
        );
      });

      addListener(AnamEvent.MESSAGE_STREAM_EVENT_RECEIVED, (messageEvent) => {
        if (messageEvent.role === "user") {
          setLatestUserCaption(messageEvent.content || "");
        } else if (messageEvent.role === "persona") {
          setLatestPersonaCaption(messageEvent.content || "");
        }
      });

      addListener(AnamEvent.TALK_STREAM_INTERRUPTED, () => {
        setIsReplying(false);
      });

      addListener(AnamEvent.MESSAGE_HISTORY_UPDATED, (messages) => {
        resetIdleTimer();
        if (!messages?.length) return;
        const lastMessage = messages[messages.length - 1];
        if (!lastMessage || lastMessage.role !== "user") return;
        if (lastMessage.id === lastHandledUserMessageIdRef.current) return;
        lastHandledUserMessageIdRef.current = lastMessage.id;
        setLatestUserCaption(lastMessage.content || "");
        setIsReplying(true);
        void requestReplyFromHistory(messages)
          .catch((error: any) => {
            setErrorMessage(formatAnamErrorMessage(error, "Failed to generate reply for voice chat"));
          })
          .finally(() => {
            setIsReplying(false);
          });
      });

      await anamClient.streamToVideoElement(videoElementId);
      resetIdleTimer();
    } catch (error: any) {
      console.error("Failed to start Anam session:", error);
      try {
        await anamRef.current?.stopStreaming();
      } catch (_stopError) {
        // no-op
      }
      anamRef.current = null;
      setStatus("disconnected");
      setIsVideoReady(false);
      setErrorMessage(formatAnamErrorMessage(error, "Failed to start Anam streaming session"));
    }
  }, [
    avatarId,
    languageCode,
    lessonContext,
    requestReplyFromHistory,
    resetIdleTimer,
    systemPrompt,
    videoElementId,
    voiceId,
  ]);

  useEffect(() => {
    if (!("permissions" in navigator)) return;
    let cancelled = false;
    // Best-effort browser permissions introspection (not all browsers support this).
    void (navigator as any).permissions
      ?.query?.({ name: "microphone" })
      .then((result: any) => {
        if (cancelled || !result?.state) return;
        const next = String(result.state);
        if (next === "granted" || next === "denied" || next === "prompt") {
          setMicPermissionState(next);
        }
        result.onchange = () => {
          const updated = String(result.state);
          if (updated === "granted" || updated === "denied" || updated === "prompt") {
            setMicPermissionState(updated);
          }
        };
      })
      .catch(() => {
        // no-op
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return () => {
      void stopStreaming();
    };
  }, [stopStreaming]);

  return (
    <section className={`anam-classroom ${className || ""}`} aria-label="AI teacher avatar classroom">
      <div className="anam-header">
        <div className="anam-heading">
          <h3>AI Teacher</h3>
          <p>A focused one-on-one tutoring window</p>
        </div>
        <div className="anam-controls-bar">
          <div className="anam-segmented-toggle" role="tablist" aria-label="Interaction mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "text"}
              className={`anam-segment-btn ${mode === "text" ? "is-active" : ""}`}
              onClick={() => setMode("text")}
            >
              Text mode
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "voice"}
              className={`anam-segment-btn ${mode === "voice" ? "is-active" : ""}`}
              onClick={() => setMode("voice")}
            >
              Voice chat mode
            </button>
          </div>
          <button type="button" className="anam-btn anam-btn-ghost" onClick={() => anamRef.current?.interruptPersona()}>
            Skip
          </button>
          <button
            type="button"
            className={`anam-btn anam-btn-connect ${status === "connected" ? "is-live" : ""}`}
            onClick={() => {
              if (status === "connected") {
                void stopStreaming();
              } else {
                void startStreaming();
              }
            }}
          >
            {status === "connected" ? "Live · Disconnect" : status === "connecting" ? "Connecting..." : "Connect"}
          </button>
        </div>
      </div>

      <p
        className={`anam-status-line ${errorMessage ? "is-error" : ""}`}
        aria-live="polite"
        aria-atomic="true"
      >
        {status === "connecting" && !errorMessage ? "Connecting..." : statusText}
      </p>

      <div className="anam-stage-grid">
        <div className="anam-avatar-frame">
          <div className="anam-avatar-inner">
            <video id={videoElementId} autoPlay playsInline className="anam-avatar-video" />
            {(status !== "connected" || !isVideoReady) && (
              <div className="anam-avatar-placeholder" aria-hidden="true">
                <div className="anam-placeholder-mark">✦</div>
                <div className="anam-placeholder-text">Not connected</div>
              </div>
            )}
            <div className="anam-nameplate">
              <span className={`anam-status-dot status-${status}`} />
              <span className="anam-nameplate-name">{personaName}</span>
              <span className="anam-nameplate-state">
                {status === "connected" ? "Live" : status === "connecting" ? "Connecting" : "Offline"}
              </span>
            </div>
          </div>
        </div>

        <div className="anam-board">
          <div className="anam-board-label">BOARD NOTES</div>
          <div className="anam-board-content">
            {boardLines.map((line, index) => {
              const rendered = humanizeBoardMath(line);
              return (
                <p
                  key={`${line}-${index}`}
                  className={`anam-board-line ${rendered.isEquation ? "is-equation" : ""}`}
                  style={{ animationDelay: `${Math.min(index * 70, 500)}ms` }}
                >
                  {rendered.text}
                </p>
              );
            })}
            {mode === "voice" && (
              <div className="anam-caption-meta">
                <p>
                  <strong>You:</strong> {latestUserCaption || "..."}
                </p>
                <p>
                  <strong>Tutor:</strong> {latestPersonaCaption || (isReplying ? "Thinking..." : "...")}
                </p>
              </div>
            )}
          </div>
          <div className="anam-board-tray" aria-hidden="true" />
        </div>
      </div>

      <div className="anam-input-shell">
        {mode === "text" ? (
          <form
            className="anam-input-form"
            onSubmit={(event) => {
              event.preventDefault();
              if ((!textQuestion.trim() && !activeAttachment) || status !== "connected" || isReplying) return;
              void generateAndSpeakReply(textQuestion.trim()).catch((error: any) => {
                setErrorMessage(formatAnamErrorMessage(error, "Failed to generate teacher response"));
              });
              setTextQuestion("");
            }}
          >
            <div className="anam-composer-main">
              <textarea
                className="anam-text-input"
                placeholder={activeAttachment ? `Ask about ${activeAttachment.fileName}...` : "Type text to make the teacher speak directly..."}
                value={textQuestion}
                onChange={(event) => setTextQuestion(event.target.value)}
                rows={2}
              />
              <button
                type="submit"
                className="anam-btn anam-btn-ask"
                disabled={(!textQuestion.trim() && !activeAttachment) || status !== "connected" || isReplying || isUploadingAttachment}
              >
                {isReplying ? "Working..." : activeAttachment && !textQuestion.trim() ? "Analyze file" : "Ask the teacher"}
              </button>
            </div>
            <div className="anam-attachment-row">
              <input
                ref={attachmentInputRef}
                type="file"
                hidden
                accept=".pdf,.docx,.txt,.jpg,.jpeg,.png,.webp,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,image/jpeg,image/png,image/webp"
                onChange={(event) => { const file = event.target.files?.[0]; if (file) void handleAttachmentUpload(file); }}
              />
              <button
                type="button"
                className="anam-attach-btn"
                onClick={() => attachmentInputRef.current?.click()}
                disabled={isUploadingAttachment}
                title="Attach a question, worksheet, photo, PDF, or document"
              >
                {isUploadingAttachment ? <Loader2 className="anam-attach-icon is-spinning" /> : <Paperclip className="anam-attach-icon" />}
                <span>{isUploadingAttachment ? "Uploading..." : "Attach question or document"}</span>
              </button>
              {activeAttachment && (
                <div className="anam-attachment-chip">
                  {/[.]\s*(jpg|jpeg|png|webp)$/i.test(activeAttachment.fileName) ? <ImageIcon className="anam-attach-file-icon" /> : <FileText className="anam-attach-file-icon" />}
                  <span title={activeAttachment.fileName}>{activeAttachment.fileName}</span>
                  <button type="button" onClick={() => void clearAttachment()} aria-label="Remove attached file" title="Stop using this file">
                    <X className="anam-attach-remove" />
                  </button>
                </div>
              )}
            </div>
          </form>
        ) : (
          <div className="anam-voice-hint">
            <p>
              {isMicPermissionPending
                ? "Waiting for microphone permission..."
                : isMicActive
                  ? "Voice chat mode is live. Speak naturally; Anam transcribes automatically."
                  : micPermissionState === "denied"
                    ? "Microphone is blocked in your browser settings."
                    : "Voice chat mode is selected. Connect and allow mic to start speaking."}
            </p>
            <p>
              {isReplying
                ? "Tutor is responding..."
                : "If the tutor starts speaking while you talk, interrupted speech will reset automatically."}
            </p>
            <div className="anam-live-flags">
              <span className={`anam-flag ${isReplying ? "is-on" : ""}`}>Avatar speaking</span>
              <span className={`anam-flag ${isMicActive ? "is-on" : ""}`}>Listening to you</span>
            </div>
          </div>
        )}
      </div>
    </section>
  );
});
