import { useEffect, useState } from "react";
import { getDemoAccounts, login } from "../api";
import { LockClosedIcon, LienGuardLogo } from "../components/Icons";
import type { DemoAccountHint, UserAccount } from "../types";
import { cleanDisplayLabel, formatRoleName, roleBadgeClasses } from "../utils/display";

interface LoginProps {
  onLoggedIn: (user: UserAccount) => void;
}

const PRIMARY_DEMO_EMAILS = new Set([
  "merchant@ravi.example",
  "reviewer@demonational.example",
  "officer@cybercell.example",
]);

function roleSummary(role: DemoAccountHint["role"]): string {
  if (role === "MERCHANT") {
    return "Organise your active freeze case, upload notice & bills, and submit to your bank.";
  }
  if (role === "BANK_REVIEWER") {
    return "Compare customer uploads with bank records, check hold size, or escalate to an officer.";
  }
  return "Inspect escalated case packages, inspect fund-flow transfers, and issue official updates.";
}

export function Login({ onLoggedIn }: LoginProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [demoAccounts, setDemoAccounts] = useState<DemoAccountHint[]>([]);

  useEffect(() => {
    let active = true;
    getDemoAccounts()
      .then((list) => {
        if (active) setDemoAccounts(list);
      })
      .catch(() => {
        // Ignore if backend is still starting
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await login(email.trim(), password);
      onLoggedIn(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed.");
    } finally {
      setLoading(false);
    }
  }

  async function handleRoleSignIn(hint: DemoAccountHint) {
    setEmail(hint.email);
    setPassword(hint.password);
    setLoading(true);
    setError(null);
    try {
      const res = await login(hint.email, hint.password);
      onLoggedIn(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed.");
    } finally {
      setLoading(false);
    }
  }

  const primaryAccounts = demoAccounts.filter((a) => PRIMARY_DEMO_EMAILS.has(a.email));
  const secondaryAccounts = demoAccounts.filter((a) => !PRIMARY_DEMO_EMAILS.has(a.email));

  return (
    <div className="mx-auto max-w-5xl py-6">
      <div className="mb-6 rounded-2xl bg-gradient-to-r from-[#0F2942] to-[#1E40AF] px-7 py-6 text-white shadow-sm">
        <div className="flex flex-wrap items-center gap-4">
          <LienGuardLogo className="h-14 w-14 shrink-0" />
          <div className="max-w-2xl">
            <h1 className="text-2xl font-extrabold tracking-tight">
              LienGuard — Easy Bank Hold &amp; Dispute Helper
            </h1>
            <p className="mt-1 text-[15px] text-blue-100">
              A simple step-by-step workspace for account holders, bank reviewers, and police
              investigating officers.
            </p>
          </div>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-sm lg:col-span-5">
          <div className="flex items-center gap-2.5 border-b border-slate-100 pb-4">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-700">
              <LockClosedIcon className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-lg font-bold text-[#0F2942]">Account Sign In</h2>
              <p className="text-xs text-slate-500">Enter your credentials or select a portal</p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div>
              <label htmlFor="login-email" className="block text-sm font-semibold text-slate-800">
                Email address
              </label>
              <input
                id="login-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.in"
                className="lg-input mt-1.5"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="block text-sm font-semibold text-slate-800">
                Password
              </label>
              <input
                id="login-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="lg-input mt-1.5"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="lg-btn-primary w-full py-3 text-base"
            >
              {loading ? "Signing in..." : "Sign in"}
            </button>
          </form>
        </section>

        <aside className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-sm lg:col-span-7">
          <h2 className="text-lg font-bold text-[#0F2942]">Quick Portal Access</h2>
          <p className="mt-1 text-sm text-slate-600">
            Choose a role below to step through the shared case workflow from customer submission
            to officer review.
          </p>

          <div className="mt-4 space-y-3">
            {primaryAccounts.map((hint) => (
              <div
                key={hint.email}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 transition hover:border-blue-200 hover:bg-blue-50/30"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${roleBadgeClasses(hint.role)}`}
                    >
                      {formatRoleName(hint.role)}
                    </span>
                    <span className="text-sm font-semibold text-[#0F2942]">
                      {cleanDisplayLabel(hint.display_name)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">{roleSummary(hint.role)}</p>
                  <div className="mt-1 text-[11px] text-slate-500">
                    {cleanDisplayLabel(hint.scope_label)}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleRoleSignIn(hint)}
                  className="lg-btn-primary px-4 py-2 text-xs"
                >
                  Open {hint.role === "MERCHANT" ? "User Portal" : hint.role === "BANK_REVIEWER" ? "Bank Portal" : "Officer Portal"}
                </button>
              </div>
            ))}
          </div>

          {secondaryAccounts.length > 0 && (
            <details className="mt-4 rounded-xl border border-slate-200 bg-slate-50/50 p-3 text-xs text-slate-600">
              <summary className="cursor-pointer font-semibold text-slate-700 hover:text-[#0F2942]">
                Additional branch &amp; account logins
              </summary>
              <div className="mt-3 space-y-2">
                {secondaryAccounts.map((hint) => (
                  <div
                    key={hint.email}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-2.5"
                  >
                    <div>
                      <span className="font-semibold text-slate-900">
                        {cleanDisplayLabel(hint.display_name)}
                      </span>{" "}
                      · <span className="font-mono text-[11px] text-slate-500">{hint.email}</span>
                    </div>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => handleRoleSignIn(hint)}
                      className="lg-btn-secondary px-2.5 py-1 text-xs"
                    >
                      Sign in
                    </button>
                  </div>
                ))}
              </div>
            </details>
          )}
        </aside>
      </div>
    </div>
  );
}
