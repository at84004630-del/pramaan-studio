import React, { useEffect, useRef, useState } from "react";
import {
  Activity,
  AudioWaveform,
  Columns2,
  Crosshair,
  Eye,
  Flame,
  Info,
  Maximize2,
  Minimize2,
  Play,
  SlidersHorizontal,
  Square,
  Volume2,
  X,
} from "lucide-react";
import type {
  AssetMetadata,
  ElaHotspot,
  ForensicArtifacts,
  RadialSpectrumPoint,
} from "../types/pramaan";

type LightboxTab = "split" | "side_by_side" | "original" | "ela" | "fft" | "curve";

const TAB_EXPLAINERS: Record<LightboxTab, string> = {
  split:
    "Click or drag anywhere across the image to compare the full Original photo against the Edit Heat Map.",
  side_by_side:
    "View the full Original photo and full Edit Heat Map next to each other at the same time.",
  original: "The complete original photo uploaded for inspection.",
  ela: "Heat map of image compression. Uniform dark/teal areas are normal; bright yellow or red patches can indicate pasted or altered regions.",
  fft: "Texture pattern scan. Natural photos fade outward smoothly from the center; bright symmetric dots can suggest AI generation grids.",
  curve:
    "Compares this photo's texture curve (gold line) against a typical natural camera curve (teal dashed line).",
};

function RadialSpectrumChart({ points }: { points: RadialSpectrumPoint[] }) {
  if (!points.length) {
    return (
      <div className="flex h-64 items-center justify-center text-xs text-zinc-400">
        Texture graph not needed when a valid camera stamp already verified the photo.
      </div>
    );
  }

  const width = 620;
  const height = 240;
  const padL = 46;
  const padR = 20;
  const padT = 22;
  const padB = 34;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const allY = points.flatMap((p) => [p.observed_power, p.expected_natural]);
  const minY = Math.min(...allY) - 0.35;
  const maxY = Math.max(...allY) + 0.35;
  const minX = points[0].freq_bin;
  const maxX = points[points.length - 1].freq_bin;

  const xScale = (f: number) =>
    padL + ((f - minX) / Math.max(maxX - minX, 0.01)) * innerW;
  const yScale = (v: number) =>
    padT + innerH - ((v - minY) / Math.max(maxY - minY, 0.01)) * innerH;

  const observedPath = points
    .map(
      (p, i) =>
        `${i === 0 ? "M" : "L"} ${xScale(p.freq_bin).toFixed(1)} ${yScale(p.observed_power).toFixed(1)}`
    )
    .join(" ");

  const expectedPath = points
    .map(
      (p, i) =>
        `${i === 0 ? "M" : "L"} ${xScale(p.freq_bin).toFixed(1)} ${yScale(p.expected_natural).toFixed(1)}`
    )
    .join(" ");

  const areaPoints = [
    ...points.map(
      (p) => `${xScale(p.freq_bin).toFixed(1)},${yScale(p.observed_power).toFixed(1)}`
    ),
    ...points
      .slice()
      .reverse()
      .map(
        (p) => `${xScale(p.freq_bin).toFixed(1)},${yScale(p.expected_natural).toFixed(1)}`
      ),
  ].join(" ");

  return (
    <div className="w-full p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-300">
        <span>Texture Detail Curve (Coarse Details → Fine Grain)</span>
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5 text-amber-300">
            <span className="h-0.5 w-3.5 bg-amber-400" />
            This Photo
          </span>
          <span className="inline-flex items-center gap-1.5 text-teal-300">
            <span className="h-0.5 w-3.5 border-t border-dashed border-teal-400" />
            Typical Camera Photo
          </span>
        </div>
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full overflow-visible">
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const y = padT + t * innerH;
          const val = maxY - t * (maxY - minY);
          return (
            <g key={t}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke="rgba(255,255,255,0.08)"
                strokeDasharray="2 3"
              />
              <text
                x={padL - 8}
                y={y + 3}
                textAnchor="end"
                className="fill-zinc-500 font-mono text-[9px]"
              >
                {val.toFixed(1)}
              </text>
            </g>
          );
        })}

        <polygon points={areaPoints} fill="rgba(245, 158, 11, 0.12)" />
        <path
          d={expectedPath}
          fill="none"
          stroke="#2DD4BF"
          strokeWidth="1.5"
          strokeDasharray="5 4"
        />
        <path d={observedPath} fill="none" stroke="#FBBF24" strokeWidth="2.2" />

        {points.map((p, idx) =>
          Math.abs(p.residual) > 0.22 ? (
            <circle
              key={idx}
              cx={xScale(p.freq_bin)}
              cy={yScale(p.observed_power)}
              r="3.5"
              fill="#FB7185"
              stroke="#111317"
              strokeWidth="1.2"
            />
          ) : null
        )}

        {[
          { f: 0.1, label: "Coarse" },
          { f: 0.5, label: "Medium" },
          { f: 0.9, label: "Fine Detail" },
        ].map((tick) => (
          <text
            key={tick.f}
            x={xScale(tick.f)}
            y={height - 10}
            textAnchor="middle"
            className="fill-zinc-400 text-[10px]"
          >
            {tick.label}
          </text>
        ))}
      </svg>
    </div>
  );
}

function base64DataUriToBlob(dataUri: string): Blob {
  const [header, b64] = dataUri.split(",", 2);
  const mimeMatch = header.match(/data:([^;]+)/);
  const mime = mimeMatch ? mimeMatch[1] : "audio/wav";
  const binStr = atob(b64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

function AudioPlate({ artifacts }: { artifacts: ForensicArtifacts }) {
  const wave = artifacts.audio_waveform || [];
  const spec = artifacts.audio_spectrum_bins || [];
  const maxSpec = Math.max(...spec, 1);

  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [isPlayingBoost, setIsPlayingBoost] = useState(false);
  const [playErr, setPlayErr] = useState<string | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const srcNodeRef = useRef<AudioBufferSourceNode | null>(null);

  useEffect(() => {
    setPlayErr(null);
    setIsPlayingBoost(false);
    if (!artifacts.audio_preview_b64) {
      setBlobUrl(null);
      return;
    }
    const blob = base64DataUriToBlob(artifacts.audio_preview_b64);
    const url = URL.createObjectURL(blob);
    setBlobUrl(url);
    return () => {
      URL.revokeObjectURL(url);
      try {
        srcNodeRef.current?.stop();
      } catch {
        // ignore
      }
      void audioCtxRef.current?.close().catch(() => {});
    };
  }, [artifacts.audio_preview_b64]);

  const toggleWebAudioPlay = async () => {
    if (isPlayingBoost) {
      try {
        srcNodeRef.current?.stop();
      } catch {
        // ignore
      }
      setIsPlayingBoost(false);
      return;
    }
    if (!artifacts.audio_preview_b64) return;
    setPlayErr(null);
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      if (ctx.state === "suspended") await ctx.resume();

      const blob = base64DataUriToBlob(artifacts.audio_preview_b64);
      const arrBuf = await blob.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arrBuf);

      // Compute peak to boost quiet clips cleanly for listening
      const ch = decoded.getChannelData(0);
      let peak = 0;
      for (let i = 0; i < ch.length; i++) {
        const a = Math.abs(ch[i]);
        if (a > peak) peak = a;
      }
      const gainVal = peak > 0.002 && peak < 0.75 ? Math.min(0.85 / peak, 10) : 1.0;

      const src = ctx.createBufferSource();
      src.buffer = decoded;
      const gain = ctx.createGain();
      gain.gain.value = gainVal;
      src.connect(gain);
      gain.connect(ctx.destination);
      src.onended = () => {
        setIsPlayingBoost(false);
      };
      srcNodeRef.current = src;
      setIsPlayingBoost(true);
      src.start(0);
    } catch (err) {
      setIsPlayingBoost(false);
      setPlayErr(err instanceof Error ? err.message : "Could not play audio clip.");
    }
  };

  return (
    <div className="space-y-5 p-5">
      {blobUrl && (
        <div className="space-y-2.5 rounded-lg border border-zinc-800 bg-[#0B0D11] p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-200">
              <Volume2 className="h-4 w-4 text-emerald-400" />
              <span>Listen to Checked Audio Clip</span>
            </div>
            <button
              type="button"
              onClick={toggleWebAudioPlay}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition ${
                isPlayingBoost
                  ? "bg-rose-500 text-white hover:bg-rose-600"
                  : "bg-emerald-500 text-zinc-950 hover:bg-emerald-400"
              }`}
            >
              {isPlayingBoost ? (
                <>
                  <Square className="h-3 w-3 fill-current" />
                  Stop Playback
                </>
              ) : (
                <>
                  <Play className="h-3 w-3 fill-current" />
                  Play Louder (Boosted)
                </>
              )}
            </button>
          </div>
          <audio
            key={blobUrl}
            controls
            preload="auto"
            src={blobUrl}
            className="h-9 w-full"
          />
          {playErr && <div className="text-[11px] text-rose-300">{playErr}</div>}
        </div>
      )}

      <div>
        <div className="mb-2 flex items-center justify-between text-xs text-zinc-300">
          <span className="inline-flex items-center gap-1.5">
            <AudioWaveform className="h-4 w-4 text-indigo-400" />
            Voice Loudness Over Time
          </span>
          <span className="font-mono text-[11px] text-zinc-400">{wave.length} segments</span>
        </div>
        <div className="flex h-28 items-center gap-[3px] rounded-lg border border-zinc-800 bg-[#0B0D11] px-3 py-2">
          {wave.map((amp, i) => {
            const pct = Math.max(6, Math.min(100, amp * 100));
            return (
              <div
                key={i}
                className="flex-1 rounded-full bg-gradient-to-t from-teal-500 via-emerald-400 to-amber-300 opacity-90"
                style={{ height: `${pct}%` }}
                title={`Segment ${i + 1}: ${(amp * 100).toFixed(0)}% volume`}
              />
            );
          })}
        </div>
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between text-xs text-zinc-300">
          <span>Tone Pitch Distribution (Low Bass → High Treble)</span>
          <span className="font-mono text-[11px] text-zinc-400">{spec.length} bands</span>
        </div>
        <div className="flex h-24 items-end gap-1 rounded-lg border border-zinc-800 bg-[#0B0D11] px-3 py-2">
          {spec.map((val, i) => {
            const pct = Math.max(4, Math.round((val / maxSpec) * 100));
            return (
              <div
                key={i}
                className="flex-1 rounded-t-sm bg-indigo-400/85"
                style={{ height: `${pct}%` }}
                title={`Band ${i + 1}: ${val.toFixed(2)}`}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function ForensicLightbox({
  asset,
  artifacts,
}: {
  asset: AssetMetadata;
  artifacts: ForensicArtifacts;
}) {
  const hasEla = Boolean(artifacts.ela_heatmap_b64);
  const hasFft = Boolean(artifacts.fft_spectrum_b64);
  const [tab, setTab] = useState<LightboxTab>(hasEla ? "split" : "original");
  const [splitPct, setSplitPct] = useState<number>(50);
  const [showHotspots, setShowHotspots] = useState<boolean>(true);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [selectedHotspot, setSelectedHotspot] = useState<ElaHotspot | null>(
    artifacts.ela_hotspots[0] || null
  );
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSelectedHotspot(artifacts.ela_hotspots[0] || null);
    setTab(artifacts.ela_heatmap_b64 ? "split" : "original");
    setSplitPct(50);
  }, [asset.sha256, artifacts.ela_heatmap_b64, artifacts.ela_hotspots]);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isFullscreen]);

  const activeTab: LightboxTab =
    (tab === "split" || tab === "side_by_side" || tab === "ela") && !hasEla
      ? "original"
      : tab === "fft" && !hasFft
      ? "original"
      : tab;

  const updateSplitFromClientX = (clientX: number) => {
    if (!stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    const pct = ((clientX - rect.left) / Math.max(rect.width, 1)) * 100;
    setSplitPct(Math.max(0, Math.min(100, Math.round(pct))));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activeTab !== "split") return;
    if ((e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateSplitFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activeTab !== "split" || e.buttons !== 1) return;
    updateSplitFromClientX(e.clientX);
  };

  if (asset.modality === "audio") {
    return (
      <div className="darkroom-grid overflow-hidden rounded-xl border border-[#272B34] text-zinc-100 shadow-sm">
        <div className="flex items-center justify-between border-b border-[#252932] bg-[#161920] px-4 py-2.5">
          <div className="flex items-center gap-2 text-xs font-medium text-zinc-200">
            <span className="h-2 w-2 rounded-full bg-indigo-400" />
            <span>Audio Inspection View · {asset.filename}</span>
          </div>
          <span className="font-mono text-[11px] text-zinc-400">
            {asset.duration_sec ? `${asset.duration_sec}s` : "WAV"} ·{" "}
            {(asset.byte_size / 1024).toFixed(1)} KB
          </span>
        </div>
        <AudioPlate artifacts={artifacts} />
      </div>
    );
  }

  const maxImgHeightClass = isFullscreen ? "max-h-[76vh]" : "max-h-[520px]";

  const renderHotspotBoxes = () =>
    showHotspots &&
    artifacts.ela_hotspots.map((spot, idx) => (
      <button
        key={idx}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setSelectedHotspot(spot);
        }}
        style={{
          left: `${spot.x_pct}%`,
          top: `${spot.y_pct}%`,
          width: `${spot.w_pct}%`,
          height: `${spot.h_pct}%`,
        }}
        title={`Suspicious zone #${idx + 1}: mismatch strength ${spot.z_score}`}
        className={`absolute border-2 transition ${
          selectedHotspot === spot
            ? "border-rose-400 bg-rose-500/15"
            : "border-amber-400/75 bg-amber-400/10 hover:border-rose-400"
        }`}
      >
        <span className="absolute -top-4 left-0 rounded bg-rose-600 px-1 text-[9px] font-semibold text-white">
          Area #{idx + 1}
        </span>
      </button>
    ));

  const lightboxBody = (
    <div
      className={`darkroom-grid flex flex-col overflow-hidden border border-[#272B34] text-zinc-100 shadow-sm ${
        isFullscreen ? "h-full w-full rounded-none" : "rounded-xl"
      }`}
    >
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#252932] bg-[#161920] px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-1">
          {[
            {
              id: "split" as const,
              label: "Compare (Before / After)",
              icon: SlidersHorizontal,
              disabled: !hasEla,
            },
            {
              id: "side_by_side" as const,
              label: "Side by Side",
              icon: Columns2,
              disabled: !hasEla,
            },
            { id: "original" as const, label: "Original Photo", icon: Eye, disabled: false },
            { id: "ela" as const, label: "Edit Heat Map", icon: Flame, disabled: !hasEla },
            { id: "fft" as const, label: "Texture Grid", icon: Activity, disabled: !hasFft },
            {
              id: "curve" as const,
              label: "Detail Graph",
              icon: Activity,
              disabled: !artifacts.radial_spectrum.length,
            },
          ].map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                disabled={item.disabled}
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition ${
                  active
                    ? "bg-zinc-100 font-semibold text-zinc-900"
                    : item.disabled
                    ? "cursor-not-allowed text-zinc-600"
                    : "text-zinc-300 hover:bg-zinc-800 hover:text-white"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {artifacts.ela_hotspots.length > 0 &&
            (activeTab === "split" ||
              activeTab === "side_by_side" ||
              activeTab === "ela" ||
              activeTab === "original") && (
              <button
                type="button"
                onClick={() => setShowHotspots((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                  showHotspots
                    ? "border-rose-500/50 bg-rose-500/15 text-rose-200"
                    : "border-zinc-700 bg-zinc-800/70 text-zinc-400"
                }`}
              >
                <Crosshair className="h-3 w-3" />
                {showHotspots ? "Hide" : "Show"} {artifacts.ela_hotspots.length} Flagged Area
                {artifacts.ela_hotspots.length > 1 ? "s" : ""}
              </button>
            )}
          <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
            {asset.width}×{asset.height}px
          </span>
          <button
            type="button"
            onClick={() => setIsFullscreen((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-800/80 px-2.5 py-1 text-[11px] font-medium text-zinc-200 transition hover:bg-zinc-700"
            title={isFullscreen ? "Exit full screen (Esc)" : "View full-screen image"}
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="h-3.5 w-3.5" />
                Exit Full Screen
              </>
            ) : (
              <>
                <Maximize2 className="h-3.5 w-3.5" />
                Full Image
              </>
            )}
          </button>
          {isFullscreen && (
            <button
              type="button"
              onClick={() => setIsFullscreen(false)}
              aria-label="Close full screen"
              className="rounded-md p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Plain-English Guide Line */}
      <div className="flex items-center gap-2 border-b border-[#20242C] bg-[#14171D] px-4 py-2 text-[11px] text-zinc-300">
        <Info className="h-3.5 w-3.5 shrink-0 text-amber-300" />
        <span>
          {hasEla
            ? TAB_EXPLAINERS[activeTab]
            : "This photo was already verified via its intact camera seal, so heat-map edit scans were skipped."}
        </span>
      </div>

      {/* Stage */}
      {activeTab === "curve" ? (
        <RadialSpectrumChart points={artifacts.radial_spectrum} />
      ) : activeTab === "fft" && artifacts.fft_spectrum_b64 ? (
        <div className="flex flex-col items-center justify-center gap-4 p-5 sm:flex-row">
          <img
            src={artifacts.fft_spectrum_b64}
            alt="Texture frequency scan"
            className="h-72 w-72 rounded-lg border border-zinc-800 object-contain shadow-md"
          />
          <div className="max-w-xs space-y-2 text-xs text-zinc-300">
            <div className="font-semibold text-amber-300">How to read this texture map</div>
            <p className="leading-relaxed text-zinc-400">
              In natural camera photos, brightness fades smoothly outward from the center. Distinct
              bright stars or symmetric grid dots away from the crosshairs can indicate AI
              upscaling or synthetic textures.
            </p>
          </div>
        </div>
      ) : activeTab === "side_by_side" && artifacts.ela_heatmap_b64 && artifacts.original_preview_b64 ? (
        <div className="grid grid-cols-1 gap-4 p-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <div className="text-center text-[11px] font-semibold text-zinc-300">
              Full Original Photo
            </div>
            <div className="relative flex items-center justify-center overflow-hidden rounded-lg border border-zinc-800 bg-black">
              <img
                src={artifacts.original_preview_b64}
                alt={`Original ${asset.filename}`}
                className={`block h-auto w-full ${maxImgHeightClass} object-contain`}
              />
              {renderHotspotBoxes()}
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="text-center text-[11px] font-semibold text-amber-300">
              Full Edit Heat Map
            </div>
            <div className="relative flex items-center justify-center overflow-hidden rounded-lg border border-zinc-800 bg-black">
              <img
                src={artifacts.ela_heatmap_b64}
                alt={`Edit Heat Map ${asset.filename}`}
                className={`block h-auto w-full ${maxImgHeightClass} object-contain`}
              />
              {renderHotspotBoxes()}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center p-4">
          <div className="flex w-full max-w-full items-center justify-center">
            {artifacts.original_preview_b64 ? (
              <div
                ref={stageRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                className={`relative inline-block select-none overflow-hidden rounded-lg border border-zinc-800 bg-black shadow-lg ${
                  activeTab === "split" ? "cursor-ew-resize" : ""
                }`}
              >
                <img
                  src={
                    activeTab === "ela" && artifacts.ela_heatmap_b64
                      ? artifacts.ela_heatmap_b64
                      : artifacts.original_preview_b64
                  }
                  alt={asset.filename}
                  draggable={false}
                  className={`block h-auto max-w-full ${maxImgHeightClass} object-contain`}
                />

                {activeTab === "split" && artifacts.ela_heatmap_b64 && (
                  <>
                    <img
                      src={artifacts.ela_heatmap_b64}
                      alt="Edit Heat Map"
                      draggable={false}
                      style={{ clipPath: `inset(0 0 0 ${splitPct}%)` }}
                      className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                    />
                    <div
                      style={{ left: `${splitPct}%` }}
                      className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white/95 shadow-[0_0_8px_rgba(0,0,0,0.9)]"
                    >
                      <div className="absolute top-1/2 -left-3.5 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-white/85 bg-zinc-950/90 text-[10px] font-mono text-white shadow">
                        ⇄
                      </div>
                    </div>
                    {splitPct > 10 && (
                      <span className="pointer-events-none absolute top-2 left-2 rounded bg-black/75 px-2 py-0.5 text-[10px] font-semibold text-zinc-100">
                        Original ({splitPct}%)
                      </span>
                    )}
                    {splitPct < 90 && (
                      <span className="pointer-events-none absolute top-2 right-2 rounded bg-black/75 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                        Edit Heat Map ({100 - splitPct}%)
                      </span>
                    )}
                  </>
                )}

                {renderHotspotBoxes()}
              </div>
            ) : (
              <div className="flex h-60 w-80 items-center justify-center text-xs text-zinc-500">
                No visual preview available
              </div>
            )}
          </div>

          {activeTab === "split" && hasEla && (
            <div className="mt-3 flex w-full max-w-lg items-center gap-3">
              <button
                type="button"
                onClick={() => setSplitPct(100)}
                className="text-[11px] font-medium text-zinc-300 hover:text-white"
              >
                Full Original
              </button>
              <input
                type="range"
                min={0}
                max={100}
                value={splitPct}
                onChange={(e) => setSplitPct(Number(e.target.value))}
                aria-label="Compare original photo and edit heat map"
                className="h-1.5 flex-1 cursor-ew-resize accent-amber-400"
              />
              <button
                type="button"
                onClick={() => setSplitPct(0)}
                className="text-[11px] font-medium text-amber-300 hover:text-amber-200"
              >
                Full Heat Map
              </button>
            </div>
          )}

          {showHotspots && selectedHotspot && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-md border border-rose-500/30 bg-rose-950/30 px-3 py-1.5 text-xs text-rose-200">
              <span>
                <strong>Possible edited area:</strong> differs strongly from surrounding photo
                (mismatch strength {selectedHotspot.z_score.toFixed(1)}× above normal).
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );

  if (isFullscreen) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-3 backdrop-blur-xs">
        {lightboxBody}
      </div>
    );
  }

  return lightboxBody;
}
