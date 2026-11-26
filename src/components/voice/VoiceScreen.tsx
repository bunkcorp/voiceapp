"use client";

import { useEffect, useState, useCallback, useRef, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import {
  readStoredSttProvider,
  useVoiceStore,
} from "@/stores/voiceStore";
import { useTibetanStt, useRealtimeVoice } from "@/hooks";
import { useChatSession } from "@/hooks/useChatSession";
import type { SttProvider } from "@/lib/stt";
import { VoiceOrb } from "./VoiceOrb";
import { VoiceControls } from "./VoiceControls";
import { ConnectionStatus } from "./ConnectionStatus";
import { TranscriptPanel } from "./TranscriptPanel";
import { ErrorDisplay } from "./ErrorDisplay";
import { LogoutButton } from "@/components/auth/LogoutButton";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { BrandLogo } from "@/components/brand/BrandLogo";
import { BrandPill } from "@/components/brand/BrandPill";
import { ChatSidebar } from "@/components/chat/ChatSidebar";
import { ChatThread } from "@/components/chat/ChatThread";
import { Composer } from "@/components/chat/Composer";
import { FORMULA_SHEETS_VOICE_CUE } from "@/lib/formulaSheetsCue";
import {
  PROBLEM_SHEETS,
  problemSheetVoiceCue,
  type ProblemSheet,
} from "@/lib/problemSheetsCue";

function VoiceScreenInner() {
  const searchParams = useSearchParams();
  const isBuddhaChat = searchParams.get("persona") === "buddachat";
  const isEmbed = searchParams.get("embed") === "1";
  const hideHomeworkChrome = isBuddhaChat || isEmbed;
  const {
    messages,
    error,
    audioLevels,
    sessionStartTime,
    isTranscriptVisible,
    sttProvider,
    setError,
    setTranscriptVisible,
    setSttProvider,
  } = useVoiceStore();

  const tibetanReplyAudioRef = useRef<HTMLAudioElement | null>(null);
  const [tibetanSpeaking, setTibetanSpeaking] = useState(false);

  const speakTibetanReply = useCallback(async (reply: string) => {
    if (useVoiceStore.getState().sttProvider !== "tibetan") {
      return;
    }
    const trimmed = reply.trim();
    if (!trimmed) {
      return;
    }

    setTibetanSpeaking(true);
    try {
      const response = await fetch("/api/tts/tibetan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: trimmed }),
      });
      if (!response.ok) {
        let message = "Tibetan speech failed";
        try {
          const body = (await response.json()) as { error?: string };
          if (body.error) {
            message = body.error;
          }
        } catch {
          // audio or empty body
        }
        setError({
          code: "tibetan_tts",
          message,
          action: "Check MONLAM_API_KEY, then try again.",
        });
        return;
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const audio = tibetanReplyAudioRef.current ?? new Audio();
      tibetanReplyAudioRef.current = audio;
      audio.pause();
      if (audio.src.startsWith("blob:")) {
        URL.revokeObjectURL(audio.src);
      }
      audio.src = url;
      audio.onended = () => {
        URL.revokeObjectURL(url);
        setTibetanSpeaking(false);
      };
      await audio.play();
    } catch (error) {
      setTibetanSpeaking(false);
      setError({
        code: "tibetan_tts",
        message:
          error instanceof Error ? error.message : "Tibetan speech failed",
        action: "Check your connection and MONLAM_API_KEY, then try again.",
      });
    }
  }, [setError]);

  const {
    state,
    connect,
    disconnect,
    mute,
    unmute,
    toggleMute,
    setRemotePlaybackMuted,
    sendText,
    sendAttachment,
    isMuted,
  } = useRealtimeVoice({ onAssistantTranscript: speakTibetanReply });

  const mutedForTibetanRef = useRef(false);

  useEffect(() => {
    setSttProvider(readStoredSttProvider());
  }, [setSttProvider]);

  useEffect(() => {
    setRemotePlaybackMuted(sttProvider === "tibetan");
    if (sttProvider !== "tibetan") {
      tibetanReplyAudioRef.current?.pause();
      setTibetanSpeaking(false);
    }
  }, [setRemotePlaybackMuted, sttProvider]);

  const handleTibetanTranscript = useCallback(
    (text: string) => {
      sendText(text);
    },
    [sendText]
  );

  const handleTibetanRecordingChange = useCallback(
    (recording: boolean) => {
      if (recording) {
        if (!useVoiceStore.getState().isMuted) {
          mute();
          mutedForTibetanRef.current = true;
        }
        return;
      }
      if (mutedForTibetanRef.current) {
        mutedForTibetanRef.current = false;
        unmute();
      }
    },
    [mute, unmute]
  );

  const {
    status: tibetanStatus,
    error: tibetanError,
    toggleRecording: toggleTibetanRecord,
    clearError: clearTibetanError,
  } = useTibetanStt({
    onTranscript: handleTibetanTranscript,
    onRecordingChange: handleTibetanRecordingChange,
  });

  useEffect(() => {
    if (!tibetanError) {
      return;
    }
    setError({
      code: "tibetan_stt",
      message: tibetanError,
      action:
        "Run services/tibetan-stt locally and set TIBETAN_STT_URL / SELF_HOSTED_STT_URL, then try again.",
    });
  }, [tibetanError, setError]);

  const {
    conversations,
    activeId,
    sidebarOpen,
    loadingList,
    loadingChat,
    setSidebarOpen,
    selectChat,
    createChat,
    uploadFile,
  } = useChatSession();

  const [elapsedTime, setElapsedTime] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [selectedProblem, setSelectedProblem] = useState<ProblemSheet | null>(
    null
  );
  const [problemMenuOpen, setProblemMenuOpen] = useState(false);
  const problemMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!sessionStartTime) {
      setElapsedTime(0);
      return;
    }

    const updateElapsed = () => {
      setElapsedTime(Math.floor((Date.now() - sessionStartTime) / 1000));
    };

    updateElapsed();
    const interval = setInterval(updateElapsed, 1000);
    return () => clearInterval(interval);
  }, [sessionStartTime]);

  const handleStart = useCallback(() => {
    connect();
  }, [connect]);

  const handleEnd = useCallback(() => {
    disconnect();
  }, [disconnect]);

  const handleToggleMute = useCallback(() => {
    toggleMute();
  }, [toggleMute]);

  const handleToggleTranscript = useCallback(() => {
    setTranscriptVisible(!isTranscriptVisible);
  }, [isTranscriptVisible, setTranscriptVisible]);

  const handleSettings = useCallback(() => {
    console.log("Settings clicked");
  }, []);

  const handleRetry = useCallback(() => {
    setError(null);
    connect();
  }, [setError, connect]);

  const handleDismissError = useCallback(() => {
    setError(null);
    clearTibetanError();
  }, [clearTibetanError, setError]);

  const handleSttProviderChange = useCallback(
    (provider: SttProvider) => {
      setSttProvider(provider);
      clearTibetanError();
    },
    [clearTibetanError, setSttProvider]
  );

  const handleSendText = useCallback(
    (text: string) => {
      sendText(text);
    },
    [sendText]
  );

  const handleUpload = useCallback(
    async (file: File) => {
      setUploading(true);
      try {
        const message = await uploadFile(file);
        await sendAttachment(message);
      } finally {
        setUploading(false);
      }
    },
    [sendAttachment, uploadFile]
  );

  const activeTitle =
    conversations.find((chat) => chat.id === activeId)?.title ?? "New chat";

  const isVoiceSessionActive = [
    "requesting_permission",
    "connecting",
    "listening",
    "user_speaking",
    "assistant_processing",
    "assistant_speaking",
    "reconnecting",
  ].includes(state);

  const canPromptLive = [
    "listening",
    "user_speaking",
    "assistant_processing",
    "assistant_speaking",
  ].includes(state);

  const sendOrConnectPrompt = useCallback(
    (prompt: string) => {
      if (canPromptLive) {
        sendText(prompt);
        return;
      }
      void connect({ prompt });
    },
    [canPromptLive, connect, sendText]
  );

  const handleFormulaSheets = useCallback(() => {
    setProblemMenuOpen(false);
    sendOrConnectPrompt(FORMULA_SHEETS_VOICE_CUE);
  }, [sendOrConnectPrompt]);

  const handleSelectProblem = useCallback(
    (problem: ProblemSheet) => {
      setSelectedProblem(problem);
      setProblemMenuOpen(false);
      sendOrConnectPrompt(problemSheetVoiceCue(problem));
    },
    [sendOrConnectPrompt]
  );

  useEffect(() => {
    if (!problemMenuOpen) {
      return;
    }
    const onPointerDown = (event: MouseEvent) => {
      if (
        problemMenuRef.current &&
        !problemMenuRef.current.contains(event.target as Node)
      ) {
        setProblemMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setProblemMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [problemMenuOpen]);

  const problemChipLabel = selectedProblem
    ? `Problem sheets · ${selectedProblem.label}`
    : "Problem sheets";

  return (
    <div
      className={`relative flex h-dvh max-h-dvh overflow-hidden bg-gradient-to-b from-gray-50 to-gray-100 dark:from-neutral-950 dark:to-black ${isEmbed ? "" : "safe-area-inset"}`}
      data-persona={isBuddhaChat ? "buddachat" : undefined}
      data-embed={isEmbed ? "1" : undefined}
    >
      {isEmbed ? null : (
      <aside className="hidden h-full min-h-0 w-72 shrink-0 border-r border-gray-200/80 bg-gray-100/80 dark:border-white/10 dark:bg-neutral-950 md:flex md:flex-col">
        <div className="px-4 py-4">
          <BrandPill label="Recent chats" />
        </div>
        <div className="min-h-0 flex-1">
          <ChatSidebar
            conversations={conversations}
            activeId={activeId}
            loading={loadingList}
            onNewChat={() => {
              if (state !== "idle" && state !== "ended") {
                disconnect();
              }
              void createChat();
            }}
            onSelect={(id) => {
              if (state !== "idle" && state !== "ended") {
                disconnect();
              }
              selectChat(id);
            }}
          />
        </div>
      </aside>
      )}

      {!isEmbed && sidebarOpen ? (
        <div className="fixed inset-0 z-40 md:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-black/40"
            aria-label="Close chats"
            onClick={() => setSidebarOpen(false)}
          />
          <div className="relative flex h-full w-72 flex-col bg-gray-100 dark:bg-neutral-950">
            <div className="flex items-center justify-between gap-2 px-4 py-4">
              <BrandPill label="Recent chats" />
              <div className="flex items-center gap-1">
                <ThemeToggle />
                <button
                  type="button"
                  onClick={() => setSidebarOpen(false)}
                  className="rounded-full px-2 py-1 text-sm text-gray-500 dark:text-gray-400 dark:hover:bg-white/10"
                >
                  Close
                </button>
              </div>
            </div>
            <ChatSidebar
              conversations={conversations}
              activeId={activeId}
              loading={loadingList}
              onNewChat={() => {
                if (state !== "idle" && state !== "ended") {
                  disconnect();
                }
                void createChat();
              }}
              onSelect={(id) => {
                if (state !== "idle" && state !== "ended") {
                  disconnect();
                }
                selectChat(id);
                setSidebarOpen(false);
              }}
            />
          </div>
        </div>
      ) : null}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {isEmbed ? null : (
        <header className="grid shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 overflow-hidden border-b border-black/5 px-4 py-3 dark:border-white/10 dark:bg-neutral-950/70">
          <div className="justify-self-start">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="inline-flex items-center gap-2 rounded-full px-2.5 py-1.5 text-sm text-gray-500 hover:bg-gray-200 dark:text-gray-400 dark:hover:bg-white/10 md:hidden"
            >
              <BrandLogo className="h-5 w-5" alt="" />
              Chats
            </button>
          </div>
          <div className="flex min-w-0 max-w-full flex-wrap items-center justify-center gap-2 justify-self-center overflow-hidden">
            <BrandPill
              label={isBuddhaChat ? "BuddhaChat" : activeTitle}
              className="min-w-0 max-w-[min(100%,14rem)] sm:max-w-[min(100%,20rem)]"
            />
            {hideHomeworkChrome ? null : (
              <>
            <button
              type="button"
              data-voice-chrome="formula-sheets"
              onClick={handleFormulaSheets}
              className="inline-flex shrink-0 items-center rounded-full bg-white/90 px-2.5 py-1 text-sm font-semibold text-gray-900 shadow-sm ring-1 ring-black/10 transition-colors hover:bg-white dark:bg-neutral-800 dark:text-neutral-100 dark:ring-white/15 dark:hover:bg-neutral-700"
            >
              Formula sheets
            </button>
            <div className="relative shrink-0" ref={problemMenuRef} data-voice-chrome="problem-sheets">
              <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={problemMenuOpen}
                onClick={() => setProblemMenuOpen((open) => !open)}
                className="inline-flex max-w-[11rem] items-center gap-1 rounded-full bg-white/90 px-2.5 py-1 text-sm font-semibold text-gray-900 shadow-sm ring-1 ring-black/10 transition-colors hover:bg-white dark:bg-neutral-800 dark:text-neutral-100 dark:ring-white/15 dark:hover:bg-neutral-700 sm:max-w-none"
              >
                <span className="truncate">{problemChipLabel}</span>
                <span aria-hidden className="text-xs text-gray-500 dark:text-gray-400">
                  ▾
                </span>
              </button>
              {problemMenuOpen ? (
                <div
                  role="listbox"
                  aria-label="Problem sheets"
                  className="absolute left-1/2 z-50 mt-2 max-h-72 w-40 -translate-x-1/2 overflow-y-auto rounded-xl bg-white py-1 shadow-lg ring-1 ring-black/10 dark:bg-neutral-900 dark:ring-white/15"
                >
                  {PROBLEM_SHEETS.map((problem) => {
                    const selected = selectedProblem?.id === problem.id;
                    return (
                      <button
                        key={problem.id}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() => handleSelectProblem(problem)}
                        className={`block w-full px-3 py-1.5 text-left text-sm transition-colors hover:bg-gray-100 dark:hover:bg-white/10 ${
                          selected
                            ? "font-semibold text-gray-900 dark:text-neutral-100"
                            : "text-gray-700 dark:text-gray-300"
                        }`}
                      >
                        {problem.label}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
              </>
            )}
          </div>
          <div className="flex min-w-0 items-center gap-1 justify-self-end overflow-hidden">
            <ThemeToggle />
            <a
              href="/change-password"
              data-voice-chrome="change-password"
              className="hidden rounded-full px-3 py-1.5 text-sm text-gray-500 transition-colors hover:bg-gray-200 hover:text-gray-800 sm:inline dark:text-gray-400 dark:hover:bg-white/10 dark:hover:text-gray-200"
            >
              Change password
            </a>
            <span data-voice-chrome="logout">
              <LogoutButton />
            </span>
          </div>
        </header>
        )}

        <main className="flex min-h-0 flex-1 flex-col">
          {isVoiceSessionActive ? (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-4 pb-2 pt-1">
              <VoiceOrb
                state={state}
                microphoneLevel={audioLevels.microphone}
                speakerLevel={audioLevels.speaker}
              />
              <ConnectionStatus state={state} elapsedTime={elapsedTime} />
              <button
                type="button"
                onClick={handleToggleTranscript}
                className="rounded-full px-3 py-1.5 text-sm text-gray-500 hover:bg-gray-200 dark:text-gray-400 dark:hover:bg-white/10"
              >
                Show transcript
              </button>
            </div>
          ) : (
            <>
              <div className="flex shrink-0 flex-col items-center gap-3 px-4 pb-2 pt-1">
                <div
                  className={
                    messages.length > 0 ? "origin-center scale-75" : undefined
                  }
                >
                  <VoiceOrb
                    state={state}
                    microphoneLevel={audioLevels.microphone}
                    speakerLevel={audioLevels.speaker}
                  />
                </div>
                <ConnectionStatus state={state} elapsedTime={elapsedTime} />
              </div>

              <div className="relative min-h-0 flex-1 overflow-hidden">
                {loadingChat ? (
                  <p className="py-10 text-center text-sm text-gray-500 dark:text-gray-400">
                    Loading transcript…
                  </p>
                ) : (
                  <ChatThread
                    key={activeId ?? "none"}
                    conversationId={activeId}
                    messages={messages}
                  />
                )}
              </div>
            </>
          )}
        </main>

        <footer className="shrink-0 space-y-4 px-4 pt-3 pb-6 safe-area-bottom">
          <Composer
            uploading={uploading}
            onSendText={handleSendText}
            onUpload={handleUpload}
          />
          <VoiceControls
            state={state}
            isMuted={isMuted}
            sttProvider={sttProvider}
            onSttProviderChange={handleSttProviderChange}
            tibetanRecording={tibetanStatus === "recording"}
            tibetanUploading={tibetanStatus === "uploading"}
            tibetanSpeaking={tibetanSpeaking}
            onStart={handleStart}
            onEnd={handleEnd}
            onToggleMute={handleToggleMute}
            onToggleTranscript={handleToggleTranscript}
            onToggleTibetanRecord={() => {
              void toggleTibetanRecord();
            }}
            onSettings={handleSettings}
          />
        </footer>
      </div>

      <TranscriptPanel
        messages={messages}
        isVisible={isTranscriptVisible}
        onClose={() => setTranscriptVisible(false)}
      />

      <ErrorDisplay
        error={error}
        onRetry={handleRetry}
        onDismiss={handleDismissError}
      />
    </div>
  );
}

export function VoiceScreen() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-gradient-to-b from-gray-50 to-gray-100 text-sm text-gray-500 dark:from-neutral-950 dark:to-black dark:text-gray-400">
          Loading…
        </div>
      }
    >
      <VoiceScreenInner />
    </Suspense>
  );
}
