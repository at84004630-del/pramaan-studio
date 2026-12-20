import { useCallback, useEffect, useState } from "react";
import { FileSearch, KeyRound, LogIn, LogOut, Terminal } from "lucide-react";
import {
  getStoredSessionToken,
  pramaanApi,
  setStoredSessionToken,
} from "./api/client";
import { IntegrationConsoleView } from "./components/IntegrationConsoleView";
import { LoginPage } from "./components/LoginPage";
import { PramaanLogoMark } from "./components/PramaanLogo";
import { ProofLedgerView } from "./components/ProofLedgerView";
import { VerifyStudio } from "./components/VerifyStudio";
import type {
  AuthResponse,
  HealthResponse,
  HttpTelemetryMeta,
  SpecimenDescriptor,
  UserProfile,
  VerificationResponse,
} from "./types/pramaan";

type WorkspaceTab = "studio" | "ledger" | "console";

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase() || "PR";
}

export function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("studio");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [isConnecting, setIsConnecting] = useState(true);
  const [specimens, setSpecimens] = useState<SpecimenDescriptor[]>([]);
  const [activeResult, setActiveResult] = useState<VerificationResponse | null>(null);
  const [lastTelemetry, setLastTelemetry] = useState<HttpTelemetryMeta | null>(null);
  const [backendError, setBackendError] = useState<string | null>(null);

  const [user, setUser] = useState<UserProfile | null>(null);
  const [guestMode, setGuestMode] = useState<boolean>(false);
  const [checkingSession, setCheckingSession] = useState<boolean>(() =>
    Boolean(getStoredSessionToken())
  );

  const refreshBootstrap = useCallback(async () => {
    setIsConnecting(true);
    try {
      const [h, s] = await Promise.all([
        pramaanApi.getHealth(),
        pramaanApi.getSpecimens(),
      ]);
      setHealth(h.data);
      setSpecimens(s.data);
      setLastTelemetry(h.telemetry);
      setBackendError(null);
    } catch (err) {
      setBackendError(
        err instanceof Error
          ? err.message
          : "Unable to connect to the Pramaan verification server."
      );
    } finally {
      setIsConnecting(false);
    }
  }, []);

  useEffect(() => {
    refreshBootstrap();
    const token = getStoredSessionToken();
    if (token) {
      pramaanApi
        .getCurrentUser()
        .then(({ data }) => setUser(data))
        .catch(() => {
          setStoredSessionToken(null);
          setUser(null);
        })
        .finally(() => setCheckingSession(false));
    }
  }, [refreshBootstrap]);

  const handleAuthenticated = (auth: AuthResponse) => {
    setStoredSessionToken(auth.access_token);
    setUser(auth.user);
    setGuestMode(false);
  };

  const handleSignOut = () => {
    setStoredSessionToken(null);
    setUser(null);
    setGuestMode(false);
    setActiveTab("studio");
  };

  const handleResultChange = (res: VerificationResponse, meta: HttpTelemetryMeta) => {
    setActiveResult(res);
    setLastTelemetry(meta);
    pramaanApi.getHealth().then(({ data }) => setHealth(data)).catch(() => {});
  };

  if (checkingSession) {
    return (
      <div className="paper-grid flex min-h-screen items-center justify-center bg-[#F6F5F1] text-[#141619]">
        <div className="flex items-center gap-3 rounded-2xl border border-[#E2DFD6] bg-white px-5 py-3.5 text-sm font-medium shadow-xs">
          <PramaanLogoMark className="h-8 w-8 animate-pulse" />
          <span>Restoring Pramaan session…</span>
        </div>
      </div>
    );
  }

  if (!user && !guestMode) {
    return (
      <LoginPage
        health={health}
        isConnecting={isConnecting}
        onAuthenticated={handleAuthenticated}
        onContinueAsGuest={() => setGuestMode(true)}
      />
    );
  }

  return (
    <div className="paper-grid min-h-screen bg-[#F6F5F1] text-[#141619]">
      {/* Architectural Top Header */}
      <header className="sticky top-0 z-30 border-b border-[#E2DFD6] bg-[#F6F5F1]/94 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          {/* Bespoke Brand Lockup */}
          <button
            type="button"
            onClick={() => setActiveTab("studio")}
            className="group flex items-center gap-3.5 text-left focus:outline-none"
          >
            <PramaanLogoMark className="h-11 w-11 shrink-0 transition-transform duration-200 group-hover:scale-[1.03]" />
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
          </button>

          {/* Primary Navigation Segmented Bar */}
          <nav
            aria-label="Primary workspaces"
            className="flex flex-wrap items-center gap-1 rounded-2xl border border-[#DDD9CE] bg-[#ECE9DF] p-1.5 shadow-[inset_0_1px_2px_rgba(20,22,25,0.04)]"
          >
            {[
              { id: "studio" as const, label: "Check Media", Icon: FileSearch },
              {
                id: "ledger" as const,
                label: "Saved Receipts",
                badge: health?.stored_proofs,
                Icon: KeyRound,
              },
              { id: "console" as const, label: "Developer API", Icon: Terminal },
            ].map(({ id, label, badge, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-[13.5px] font-semibold tracking-[-0.01em] transition sm:text-[14px] ${
                    active
                      ? "bg-white text-[#111315] shadow-[0_1px_3px_rgba(17,19,21,0.10)] ring-1 ring-[#141619]/8"
                      : "text-[#525866] hover:bg-white/45 hover:text-[#111315]"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 ${active ? "text-[#0F766E]" : "text-[#6B7280]"}`}
                  />
                  <span>{label}</span>
                  {typeof badge === "number" && badge > 0 && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 font-mono text-[11px] font-semibold leading-none ${
                        active
                          ? "bg-[#ECFDF5] text-[#065F46]"
                          : "bg-[#DFDCD2] text-[#374151]"
                      }`}
                    >
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Status & Account Pill */}
          <div className="flex items-center gap-2.5 text-[13px]">
            {health ? (
              <div
                title={`Signing authority key: ${health.key_id}`}
                className="hidden items-center gap-2 rounded-full border border-[#D5D1C7] bg-white px-3 py-1.5 font-medium text-[#334155] shadow-2xs xl:inline-flex"
              >
                <span className="h-2 w-2 rounded-full bg-[#10B981] ring-4 ring-[#ECFDF5]" />
                <span className="font-semibold text-[#111315]">Engine Ready</span>
              </div>
            ) : isConnecting ? (
              <div className="hidden items-center gap-2 rounded-full border border-[#D5D1C7] bg-white px-3 py-1.5 font-medium text-[#525866] xl:inline-flex">
                <span className="h-2 w-2 animate-pulse rounded-full bg-[#D97706]" />
                <span>Connecting…</span>
              </div>
            ) : (
              <button
                type="button"
                onClick={refreshBootstrap}
                className="inline-flex items-center gap-2 rounded-full border border-[#FECDD3] bg-[#FFF1F2] px-3 py-1.5 font-semibold text-[#9F1239]"
              >
                <span className="h-2 w-2 rounded-full bg-[#E11D48]" />
                <span>Server Offline</span>
              </button>
            )}

            {user ? (
              <div className="inline-flex items-center gap-2 rounded-full border border-[#D5D1C7] bg-white py-1 pr-1.5 pl-1.5 shadow-2xs">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#141619] text-[11px] font-bold text-white">
                  {getInitials(user.full_name)}
                </span>
                <div className="hidden leading-tight sm:block">
                  <div className="text-xs font-semibold text-[#111315]">
                    {user.full_name}
                  </div>
                  <div className="text-[10px] text-[#6B7280]">{user.role}</div>
                </div>
                <button
                  type="button"
                  onClick={handleSignOut}
                  title="Sign out"
                  aria-label="Sign out"
                  className="rounded-full p-1.5 text-[#525866] transition hover:bg-[#FFF1F2] hover:text-[#9F1239]"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setGuestMode(false)}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#141619] bg-[#141619] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#2A2E35]"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>Sign In</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
        {backendError && (
          <div className="mb-5 rounded-xl border border-[#FECDD3] bg-[#FFF1F2] px-4 py-3 text-xs text-[#9F1239]">
            <strong>Server Connection Notice:</strong> {backendError}. Ensure the FastAPI server is running on port 8000.
          </div>
        )}

        {activeTab === "studio" && (
          <VerifyStudio
            specimens={specimens}
            activeResult={activeResult}
            onResultChange={handleResultChange}
            onOpenTamperLab={(res) => {
              setActiveResult(res);
              setActiveTab("ledger");
            }}
            onOpenApiConsoleWithResult={(res) => {
              setActiveResult(res);
              setActiveTab("console");
            }}
          />
        )}

        {activeTab === "ledger" && (
          <ProofLedgerView
            initialProofCard={activeResult?.proof_card || null}
            onInspectInStudio={(res, meta) => {
              handleResultChange(res, meta);
              setActiveTab("studio");
            }}
            onDeletedProof={() => {
              pramaanApi.getHealth().then(({ data }) => setHealth(data)).catch(() => {});
            }}
            onTelemetry={setLastTelemetry}
          />
        )}

        {activeTab === "console" && (
          <IntegrationConsoleView
            activeResult={activeResult}
            onTelemetry={setLastTelemetry}
          />
        )}
      </main>

      {/* Subtle Footer */}
      <footer className="mt-8 border-t border-[#E2DFD6] bg-white/75">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[11px] text-[#6B7280] sm:px-6">
          <div>
            Pramaan — Digital Media Origin &amp; Edit Verification (Raw uploads are never stored)
          </div>
          {lastTelemetry && (
            <div className="hidden items-center gap-3 font-mono text-[10px] sm:flex">
              <span>
                {lastTelemetry.method} {lastTelemetry.url} → {lastTelemetry.status}
              </span>
              <span>{lastTelemetry.responseTimeMs} ms</span>
            </div>
          )}
        </div>
      </footer>
    </div>
  );
}

export default App;
