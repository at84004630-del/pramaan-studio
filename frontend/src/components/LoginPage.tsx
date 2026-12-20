import React, { useState } from "react";
import {
  ArrowRight,
  Eye,
  EyeOff,
  FileKey2,
  Loader2,
  Mic,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { pramaanApi } from "../api/client";
import type { AuthResponse, HealthResponse } from "../types/pramaan";
import { PramaanLogoMark } from "./PramaanLogo";

interface LoginPageProps {
  health: HealthResponse | null;
  isConnecting: boolean;
  onAuthenticated: (auth: AuthResponse) => void;
  onContinueAsGuest: () => void;
}

const ROLE_OPTIONS = [
  "Journalist / Fact-Checker",
  "Compliance / KYC Reviewer",
  "Security / Developer",
  "Everyday User",
];

export function LoginPage({
  health,
  isConnecting,
  onAuthenticated,
  onContinueAsGuest,
}: LoginPageProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState(ROLE_OPTIONS[0]);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      if (mode === "login") {
        const { data } = await pramaanApi.login({
          email: email.trim(),
          password,
        });
        onAuthenticated(data);
      } else {
        const { data } = await pramaanApi.register({
          email: email.trim(),
          password,
          full_name: fullName.trim(),
          role,
        });
        onAuthenticated(data);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not complete sign in."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoLogin = async () => {
    setErrorMsg(null);
    setDemoLoading(true);
    try {
      const { data } = await pramaanApi.loginDemo();
      onAuthenticated(data);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Demo sign-in unavailable."
      );
    } finally {
      setDemoLoading(false);
    }
  };

  return (
    <div className="paper-grid flex min-h-screen flex-col bg-[#F6F5F1] text-[#141619]">
      {/* Matching Minimal Header */}
      <header className="border-b border-[#E2DFD6] bg-[#F6F5F1]/94 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3.5">
            <PramaanLogoMark className="h-11 w-11 shrink-0" />
            <div>
              <div className="flex items-baseline gap-2.5">
                <span className="font-display text-[26px] font-bold leading-none tracking-[-0.03em] text-[#111315] sm:text-[30px]">
                  Pramaan
                </span>
                <span className="rounded-full border border-[#CBE7DE] bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-semibold tracking-wide text-[#065F46]">
                  प्रमाण · PROOF
                </span>
              </div>
              <p className="mt-1 hidden text-[12.5px] font-medium tracking-[-0.01em] text-[#525866] sm:block">
                Photo &amp; Voice Authenticity Checker
              </p>
            </div>
          </div>

          <div className="text-[13px]">
            {health ? (
              <div className="inline-flex items-center gap-2 rounded-full border border-[#D5D1C7] bg-white px-3.5 py-1.5 font-medium text-[#334155]">
                <span className="h-2.5 w-2.5 rounded-full bg-[#10B981] ring-4 ring-[#ECFDF5]" />
                <span className="font-semibold text-[#111315]">Engine Ready</span>
              </div>
            ) : isConnecting ? (
              <div className="inline-flex items-center gap-2 rounded-full border border-[#D5D1C7] bg-white px-3.5 py-1.5 font-medium text-[#525866]">
                <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#D97706]" />
                <span>Connecting…</span>
              </div>
            ) : (
              <div className="inline-flex items-center gap-2 rounded-full border border-[#FECDD3] bg-[#FFF1F2] px-3.5 py-1.5 font-semibold text-[#9F1239]">
                <span className="h-2.5 w-2.5 rounded-full bg-[#E11D48]" />
                <span>Server Offline</span>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Editorial Split Stage */}
      <main className="mx-auto flex w-full max-w-[1200px] flex-1 items-center px-4 py-10 sm:px-6">
        <div className="grid w-full grid-cols-1 items-center gap-10 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)]">
          {/* LEFT: EDITORIAL PRODUCT OVERVIEW */}
          <section className="space-y-6">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#CBE7DE] bg-[#ECFDF5] px-3 py-1 text-[11px] font-semibold tracking-wide text-[#065F46]">
                MEDIA PROVENANCE &amp; AUTHENTICITY LAB
              </span>
              <h1 className="mt-4 font-serif text-4xl leading-[1.08] tracking-tight text-[#111315] sm:text-5xl">
                Know whether a photo or voice clip is real before you trust it.
              </h1>
              <p className="mt-3.5 max-w-xl text-sm leading-relaxed text-[#525866]">
                When images or voice notes are forwarded over chat apps, hidden camera stamps get
                stripped away. Sign in to verify media origin, inspect edit heat maps, and issue
                tamper-proof authenticity certificates.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {[
                {
                  Icon: ShieldCheck,
                  title: "Camera Seal Check",
                  desc: "Validates C2PA camera & AI disclosure tags automatically.",
                },
                {
                  Icon: Mic,
                  title: "Photo & Voice Scans",
                  desc: "Spot pasted edits and synthetic voice pauses without guesswork.",
                },
                {
                  Icon: FileKey2,
                  title: "Shareable Receipts",
                  desc: "Raw media is deleted after scan; only signed receipts remain.",
                },
              ].map(({ Icon, title, desc }) => (
                <div
                  key={title}
                  className="rounded-xl border border-[#E2DFD6] bg-white p-4 shadow-[0_1px_2px_rgba(20,22,25,0.04)]"
                >
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#E2DFD6] bg-[#FAF9F6] text-[#0F766E]">
                    <Icon className="h-4 w-4" />
                  </div>
                  <h2 className="mt-2.5 text-xs font-semibold text-[#141619]">{title}</h2>
                  <p className="mt-1 text-[11px] leading-relaxed text-[#6B7280]">{desc}</p>
                </div>
              ))}
            </div>

            <div className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-[#E2DFD6] bg-white/80 px-3.5 py-2 text-xs text-[#525866]">
              <span>Demo credentials:</span>
              <code className="rounded bg-[#EFEDE7] px-1.5 py-0.5 font-mono text-[11px] text-[#141619]">
                demo@pramaan.app
              </code>
              <span>/</span>
              <code className="rounded bg-[#EFEDE7] px-1.5 py-0.5 font-mono text-[11px] text-[#141619]">
                pramaan2026
              </code>
            </div>
          </section>

          {/* RIGHT: AUTHENTICATION CARD */}
          <section className="overflow-hidden rounded-2xl border border-[#DDD9CE] bg-white shadow-[0_10px_30px_rgba(20,22,25,0.06)]">
            <div className="h-1.5 w-full bg-gradient-to-r from-[#141619] via-[#0F766E] to-[#10B981]" />

            <div className="p-6 sm:p-7">
              {/* Segmented Sign In / Create Account Toggle */}
              <div className="grid grid-cols-2 rounded-xl border border-[#E2DFD6] bg-[#F2EFE8] p-1">
                <button
                  type="button"
                  onClick={() => {
                    setMode("login");
                    setErrorMsg(null);
                  }}
                  className={`rounded-lg py-2 text-xs font-semibold transition ${
                    mode === "login"
                      ? "bg-white text-[#111315] shadow-xs"
                      : "text-[#525866] hover:text-[#111315]"
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("register");
                    setErrorMsg(null);
                  }}
                  className={`rounded-lg py-2 text-xs font-semibold transition ${
                    mode === "register"
                      ? "bg-white text-[#111315] shadow-xs"
                      : "text-[#525866] hover:text-[#111315]"
                  }`}
                >
                  Create Account
                </button>
              </div>

              <div className="mt-5">
                <h2 className="font-serif text-2xl text-[#141619]">
                  {mode === "login"
                    ? "Welcome back to Pramaan"
                    : "Create your Pramaan workspace"}
                </h2>
                <p className="mt-1 text-xs text-[#6B7280]">
                  {mode === "login"
                    ? "Sign in with your workspace email or enter instantly with the demo account."
                    : "Set up a profile to attribute your verification receipts."}
                </p>
              </div>

              <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
                {mode === "register" && (
                  <>
                    <div>
                      <label
                        htmlFor="auth-fullname"
                        className="mb-1 block text-xs font-medium text-[#374151]"
                      >
                        Full Name
                      </label>
                      <input
                        id="auth-fullname"
                        type="text"
                        required
                        minLength={2}
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="e.g. Meera Nair"
                        className="w-full rounded-xl border border-[#D4D0C5] bg-[#FAF9F6] px-3.5 py-2.5 text-xs text-[#141619] placeholder:text-[#9CA3AF] focus:border-[#141619] focus:bg-white focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="auth-role"
                        className="mb-1 block text-xs font-medium text-[#374151]"
                      >
                        Workspace Role
                      </label>
                      <select
                        id="auth-role"
                        value={role}
                        onChange={(e) => setRole(e.target.value)}
                        className="w-full rounded-xl border border-[#D4D0C5] bg-[#FAF9F6] px-3.5 py-2.5 text-xs font-medium text-[#141619] focus:border-[#141619] focus:bg-white focus:outline-none"
                      >
                        {ROLE_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}

                <div>
                  <label
                    htmlFor="auth-email"
                    className="mb-1 block text-xs font-medium text-[#374151]"
                  >
                    Email Address
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@organization.org"
                    className="w-full rounded-xl border border-[#D4D0C5] bg-[#FAF9F6] px-3.5 py-2.5 text-xs text-[#141619] placeholder:text-[#9CA3AF] focus:border-[#141619] focus:bg-white focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="auth-password"
                    className="mb-1 block text-xs font-medium text-[#374151]"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="auth-password"
                      type={showPassword ? "text" : "password"}
                      required
                      minLength={mode === "register" ? 6 : 1}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={
                        mode === "register" ? "At least 6 characters" : "Enter your password"
                      }
                      className="w-full rounded-xl border border-[#D4D0C5] bg-[#FAF9F6] py-2.5 pr-10 pl-3.5 text-xs text-[#141619] placeholder:text-[#9CA3AF] focus:border-[#141619] focus:bg-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-[#6B7280] hover:text-[#141619]"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                {errorMsg && (
                  <div className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] px-3.5 py-2.5 text-xs text-[#9F1239]">
                    {errorMsg}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting || demoLoading}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#141619] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#2A2E35] disabled:opacity-50"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {mode === "login" ? "Signing in…" : "Creating account…"}
                    </>
                  ) : (
                    <>
                      <span>
                        {mode === "login" ? "Sign In to Pramaan" : "Create Account"}
                      </span>
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </button>
              </form>

              <div className="my-4 flex items-center gap-3 text-[11px] text-[#7A808E]">
                <div className="h-px flex-1 bg-[#E5E2D9]" />
                <span>or</span>
                <div className="h-px flex-1 bg-[#E5E2D9]" />
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  disabled={submitting || demoLoading}
                  onClick={handleDemoLogin}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[#CBE7DE] bg-[#ECFDF5] px-4 py-2.5 text-xs font-semibold text-[#065F46] transition hover:bg-[#D1FAE5] disabled:opacity-50"
                >
                  {demoLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4" />
                  )}
                  Try Demo Account (Instant Access)
                </button>

                <button
                  type="button"
                  onClick={onContinueAsGuest}
                  className="w-full rounded-xl py-2 text-center text-xs font-medium text-[#525866] transition hover:bg-[#FAF9F6] hover:text-[#141619]"
                >
                  Continue without signing in (Guest)
                </button>
              </div>
            </div>
          </section>
        </div>
      </main>

      <footer className="border-t border-[#E2DFD6] bg-white/70">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[11px] text-[#6B7280] sm:px-6">
          <span>Pramaan — Digital Media Origin &amp; Edit Verification</span>
          <span>Ed25519 Signed Sessions · Raw Media Auto-Deleted</span>
        </div>
      </footer>
    </div>
  );
}
