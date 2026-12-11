"use client";

import { useEffect, useRef, useState } from "react";
import { VerifyPanel } from "./VerifyPanel";
import { ArrowLeft } from "lucide-react";
import { Card } from "./ui/Card";
import { VideoPlayer } from "./VideoPlayer";
import { ScriptPanel } from "./ScriptPanel";
import { PlaybackControls } from "./PlaybackControls";
import { GracePeriodBanner } from "./GracePeriodBanner";
import { VideoInfo, TranscriptEntry } from "@/lib/youtube/types";
import { QuotaErrorCode, UsageInfo, isUsageInfo } from "@/lib/quota-types";

interface LearnViewProps {
  videoId: string;
  videoInfo: VideoInfo | null;
  transcript: TranscriptEntry[];
  activeIndex: number;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  playerRef: React.RefObject<HTMLDivElement | null>;
  onSeek: (time: number) => void;
  onPlay: () => void;
  onPause: () => void;
  onBack: () => void;
  transcriptError?: string;
}

export function LearnView({
  videoId,
  videoInfo,
  transcript,
  activeIndex,
  currentTime,
  duration,
  isPlaying,
  playerRef,
  onSeek,
  onPlay,
  onPause,
  onBack,
  transcriptError,
}: LearnViewProps) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [usage, setUsage] = useState<UsageInfo | null>(null);
  const [loginUrl, setLoginUrl] = useState<string | null>(null);
  const [graceUntil, setGraceUntil] = useState<string | null>(null);
  const usageUpdatedByVerifyRef = useRef(false);
  const lastTrackedQuotaCodeRef = useRef<QuotaErrorCode | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadUsage() {
      try {
        const res = await fetch("/api/verify/usage", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (cancelled || !data || typeof data !== "object") return;
        if (!usageUpdatedByVerifyRef.current && isUsageInfo(data.usage)) {
          setUsage(data.usage);
        }
        if (typeof data.loginUrl === "string" || data.loginUrl === null) {
          setLoginUrl(data.loginUrl);
        }
      } catch {
        // Ignore usage load failures; VerifyPanel will still update usage on POST /api/verify.
      }
    }

    loadUsage();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (usage?.plan !== "pro_grace") {
      setGraceUntil(null);
      return;
    }

    let cancelled = false;
    async function loadGraceUntil() {
      try {
        const res = await fetch("/api/billing/status", { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const data = (await res.json().catch(() => null)) as {
          graceUntil?: unknown;
          expiresAt?: unknown;
        } | null;
        if (cancelled || !data || typeof data !== "object") return;
        const raw =
          typeof data.graceUntil === "string"
            ? data.graceUntil
            : typeof data.expiresAt === "string"
              ? data.expiresAt
              : null;
        setGraceUntil(raw);
      } catch {
        // Ignore status lookup failures; GracePeriodBanner still displays fallback copy.
      }
    }

    loadGraceUntil();
    return () => {
      cancelled = true;
    };
  }, [usage?.plan]);

  function handleUsageChange(nextUsage: UsageInfo) {
    usageUpdatedByVerifyRef.current = true;
    setUsage(nextUsage);
  }

  return (
    <main className="min-h-screen flex flex-col gap-4 p-4 md:p-6">
      {usage?.plan === "pro_grace" && (
        <GracePeriodBanner
          graceUntil={graceUntil}
          ctaHref="/account"
          ctaLabel="구독 갱신하기"
        />
      )}

      <div className="flex-1 flex flex-col md:flex-row gap-4 min-h-0">
        {/* 좌 사이드바: 플레이어 + 영상 정보. */}
        {/* ponytail: native resize:horizontal — 커스텀 드래그 핸들 스킵. iOS Safari 미지원이나 모바일은 스택이라 무관. */}
        <aside className="w-full md:w-80 md:min-w-64 md:max-w-[40vw] md:resize-x md:overflow-auto shrink-0 space-y-4">
          <button
            onClick={onBack}
            className="flex items-center gap-1.5 font-body text-sm text-muted hover:text-foreground transition-colors duration-100 cursor-pointer"
          >
            <ArrowLeft size={16} /> 뒤로
          </button>

          <VideoPlayer playerRef={playerRef} />

          {videoInfo && (
            <Card>
              <h1 className="font-heading text-[16.5px] font-extrabold -tracking-[0.01em] text-foreground">
                {videoInfo.title}
              </h1>
              <p className="font-body text-[13px] text-faint mt-1">
                {videoInfo.channelTitle}
              </p>
            </Card>
          )}
          {transcript[selectedIndex] && (
            <VerifyPanel
              key={`${videoId}:${selectedIndex}`}
              videoId={videoId}
              entry={transcript[selectedIndex]}
              usage={usage}
              loginUrl={loginUrl}
              onUsageChange={handleUsageChange}
              trackedQuotaCodeRef={lastTrackedQuotaCodeRef}
            />
          )}
        </aside>

        {/* 중앙 메인: 자막(클릭=seek) + 재생 컨트롤. */}
        <div className="flex-1 min-w-0 flex flex-col gap-4">
          <div className="flex-1 min-h-0">
            <ScriptPanel
              transcript={transcript}
              activeIndex={activeIndex}
              onClickEntry={(time) => {
                setSelectedIndex(transcript.findIndex((entry) => entry.start === time));
                onSeek(time);
              }}
              transcriptError={transcriptError}
            />
          </div>
          <div className="bg-card border border-line rounded-[18px] shadow-card px-4 py-2">
            <PlaybackControls
              isPlaying={isPlaying}
              currentTime={currentTime}
              duration={duration}
              onPlay={onPlay}
              onPause={onPause}
            />
          </div>
        </div>
      </div>
    </main>
  );
}
