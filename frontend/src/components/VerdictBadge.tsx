import React from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  HelpCircle,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import type { MediaModality, PipelinePath, VerdictType } from "../types/pramaan";
import { getFriendlyPathLabel, getFriendlyVerdict } from "../utils/humanize";

interface VerdictVisual {
  bg: string;
  border: string;
  text: string;
  dot: string;
  bar: string;
  Icon: React.ComponentType<{ className?: string }>;
}

export const VERDICT_STYLES: Record<VerdictType, VerdictVisual> = {
  AUTHENTIC_PROVENANCE: {
    bg: "bg-[#ECFDF5]",
    border: "border-[#A7F3D0]",
    text: "text-[#065F46]",
    dot: "bg-[#059669]",
    bar: "bg-[#0D7A5F]",
    Icon: ShieldCheck,
  },
  PROVENANCE_AI_DISCLOSED: {
    bg: "bg-[#ECFEFF]",
    border: "border-[#A5F3FC]",
    text: "text-[#155E75]",
    dot: "bg-[#0891B2]",
    bar: "bg-[#0E7490]",
    Icon: Bot,
  },
  PROVENANCE_TAMPERED: {
    bg: "bg-[#FFF1F2]",
    border: "border-[#FECDD3]",
    text: "text-[#9F1239]",
    dot: "bg-[#E11D48]",
    bar: "bg-[#C81E3A]",
    Icon: ShieldAlert,
  },
  FORENSIC_ANOMALIES_DETECTED: {
    bg: "bg-[#FFF1F2]",
    border: "border-[#FECDD3]",
    text: "text-[#9F1239]",
    dot: "bg-[#E11D48]",
    bar: "bg-[#C81E3A]",
    Icon: AlertTriangle,
  },
  LIKELY_AUTHENTIC_SIGNALS: {
    bg: "bg-[#F0FDF9]",
    border: "border-[#99F6E4]",
    text: "text-[#115E59]",
    dot: "bg-[#0D9488]",
    bar: "bg-[#0F766E]",
    Icon: CheckCircle2,
  },
  INCONCLUSIVE: {
    bg: "bg-[#FFFBEB]",
    border: "border-[#FDE68A]",
    text: "text-[#92400E]",
    dot: "bg-[#D97706]",
    bar: "bg-[#B45309]",
    Icon: HelpCircle,
  },
};

export function VerdictBadge({
  verdict,
  label,
  modality = "image",
}: {
  verdict: VerdictType;
  label?: string;
  modality?: MediaModality;
}) {
  const style = VERDICT_STYLES[verdict] || VERDICT_STYLES.INCONCLUSIVE;
  const friendly = getFriendlyVerdict(verdict, modality);
  const Icon = style.Icon;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold tracking-wide ${style.bg} ${style.border} ${style.text}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span>{label || friendly.badge}</span>
    </span>
  );
}

export function PipelinePathPill({
  path,
  cacheHit,
}: {
  path: PipelinePath;
  cacheHit?: boolean;
}) {
  const label = getFriendlyPathLabel(path, cacheHit);
  if (cacheHit || path === "CACHE_HIT") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md border border-[#D4D0C5] bg-[#EFEDE7] px-2 py-0.5 text-[11px] font-medium text-[#374151]">
        <span className="h-1.5 w-1.5 rounded-full bg-[#0F766E]" />
        {label}
      </span>
    );
  }
  if (path === "FAST_PATH_PROVENANCE") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-medium text-[#065F46]">
        <span className="h-1.5 w-1.5 rounded-full bg-[#059669]" />
        {label}
      </span>
    );
  }
  if (path === "AUDIO_BASELINE") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md border border-[#C7D2FE] bg-[#EEF2FF] px-2 py-0.5 text-[11px] font-medium text-[#3730A3]">
        <span className="h-1.5 w-1.5 rounded-full bg-[#4F46E5]" />
        {label}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border border-[#D4D0C5] bg-[#FFFFFF] px-2 py-0.5 text-[11px] font-medium text-[#334155]">
      <span className="h-1.5 w-1.5 rounded-full bg-[#D97706]" />
      {label}
    </span>
  );
}
