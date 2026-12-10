"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  KIKO_GO_HOME_EVENT,
  KIKO_GO_PRICING_EVENT,
  KIKO_OPEN_HISTORY_EVENT,
} from "@/components/Header";
import { HistoryView } from "@/components/HistoryView";
import { loadHistory, StudyRecord } from "@/lib/history/storage";
import { Landing } from "@/components/Landing";
import { LearnView } from "@/components/LearnView";
import { useYouTubePlayer } from "@/hooks/useYouTubePlayer";
import { useTranscriptSync } from "@/hooks/useTranscriptSync";
import { VideoInfo, TranscriptEntry } from "@/lib/youtube/types";

export default function Home() {
  const [history, setHistory] = useState<StudyRecord[] | null>(null);
  const [videoId, setVideoId] = useState("");
  const [videoInfo, setVideoInfo] = useState<VideoInfo | null>(null);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [transcriptError, setTranscriptError] = useState("");
  const [pendingScrollToPricing, setPendingScrollToPricing] = useState(false);

  const { currentTime, duration, isPlaying, playerRef, seekTo, play, pause } =
    useYouTubePlayer(videoId);
  const activeIndex = useTranscriptSync(transcript, currentTime);

  const playerStateRef = useRef({ videoId, isPlaying, pause });
  playerStateRef.current = { videoId, isPlaying, pause };

  const handleSubmit = async (id: string) => {
    setLoading(true);
    setError("");
    setTranscriptError("");
    setVideoInfo(null);
    setTranscript([]);

    try {
      const response = await fetch(`/api/youtube?videoId=${id}`);
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || "영상 로드 실패");
      }

      const data = await response.json();
      setVideoId(id);
      setVideoInfo(data.info);
      setTranscript(data.transcript ?? []);
      if (data.transcriptError) {
        setTranscriptError(data.transcriptError);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "알 수 없는 오류");
    } finally {
      setLoading(false);
    }
  };

  const handleBack = useCallback(() => {
    setVideoId("");
    setVideoInfo(null);
    setTranscript([]);
    setTranscriptError("");
    setError("");
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("view") === "history") {
      setHistory(loadHistory());
      window.history.replaceState(null, "", "/");
    }

    const handleOpenHistory = () => {
      if (playerStateRef.current.videoId && playerStateRef.current.isPlaying) {
        playerStateRef.current.pause();
      }
      setHistory(loadHistory());
    };

    const handleGoHome = () => {
      setHistory(null);
      handleBack();
    };

    const handleGoPricing = () => {
      setHistory(null);
      handleBack();
      setPendingScrollToPricing(true);
    };

    window.addEventListener(KIKO_OPEN_HISTORY_EVENT, handleOpenHistory);
    window.addEventListener(KIKO_GO_HOME_EVENT, handleGoHome);
    window.addEventListener(KIKO_GO_PRICING_EVENT, handleGoPricing);

    return () => {
      window.removeEventListener(KIKO_OPEN_HISTORY_EVENT, handleOpenHistory);
      window.removeEventListener(KIKO_GO_HOME_EVENT, handleGoHome);
      window.removeEventListener(KIKO_GO_PRICING_EVENT, handleGoPricing);
    };
  }, [handleBack]);

  useEffect(() => {
    if (!pendingScrollToPricing || history !== null || videoId !== "") {
      return;
    }
    setPendingScrollToPricing(false);
    document.getElementById("pricing")?.scrollIntoView({ behavior: "smooth" });
  }, [pendingScrollToPricing, history, videoId]);

  return (
    <>
      {history && <HistoryView records={history} onBack={() => setHistory(null)} />}
      <div hidden={history !== null}>
        {!videoId ? (
          <Landing onSubmit={handleSubmit} loading={loading} error={error} />
        ) : (
          <LearnView
            videoId={videoId}
            videoInfo={videoInfo}
            transcript={transcript}
            activeIndex={activeIndex}
            currentTime={currentTime}
            duration={duration}
            isPlaying={isPlaying}
            playerRef={playerRef}
            onSeek={seekTo}
            onPlay={play}
            onPause={pause}
            onBack={handleBack}
            transcriptError={transcriptError}
          />
        )}
      </div>
    </>
  );
}
