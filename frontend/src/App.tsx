import { useEffect, useState, type ReactNode } from "react";
import {
  BrowserRouter,
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  fetchCurrentUser,
  getActiveCaseId,
  getStoredToken,
  setStoredToken,
} from "./api";
import { AssistantDrawer } from "./components/AssistantDrawer";
import { HowToReadDrawer } from "./components/HowToReadDrawer";
import { LienGuardLogo } from "./components/Icons";
import { BankCaseReview } from "./pages/BankCaseReview";
import { BankDashboard } from "./pages/BankDashboard";
import { Case } from "./pages/Case";
import { Home } from "./pages/Home";
import { Login } from "./pages/Login";
import { MerchantDashboard } from "./pages/MerchantDashboard";
import { OfficerCaseView } from "./pages/OfficerCaseView";
import { OfficerDashboard } from "./pages/OfficerDashboard";
import { Report } from "./pages/Report";
import type { UserAccount, UserRole } from "./types";
import { formatRoleName, roleBadgeClasses } from "./utils/display";

function roleHome(role: UserRole): string {
  if (role === "BANK_REVIEWER") return "/bank";
  if (role === "INVESTIGATING_OFFICER") return "/officer";
  return "/merchant";
}

function AccessRestricted({
  user,
  requiredRole,
}: {
  user: UserAccount;
  requiredRole: UserRole;
}) {
  return (
    <section
      role="alert"
      className="mx-auto max-w-xl rounded-2xl border border-rose-200 bg-white p-6 shadow-sm"
    >
      <div className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-bold text-rose-700">
        Access Restricted (403)
      </div>
      <h1 className="mt-2 text-xl font-bold text-[#0F2942]">
        This section is restricted to {formatRoleName(requiredRole)} accounts
      </h1>
      <p className="mt-2 text-sm text-slate-600">
        You are signed in as <span className="font-semibold text-slate-900">{user.display_name}</span>{" "}
        ({formatRoleName(user.role)}). Your role does not have permission to open this workspace.
      </p>
      <div className="mt-5">
        <Link to={roleHome(user.role)} className="lg-btn-primary text-sm">
          Return to Your Dashboard
        </Link>
      </div>
    </section>
  );
}

function RequireRole({
  user,
  role,
  children,
}: {
  user: UserAccount;
  role: UserRole;
  children: ReactNode;
}) {
  if (user.role !== role) {
    return <AccessRestricted user={user} requiredRole={role} />;
  }
  return <>{children}</>;
}

function HeaderNav({
  user,
  onOpenGuide,
  onLogout,
}: {
  user: UserAccount | null;
  onOpenGuide: () => void;
  onLogout: () => void;
}) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [activeCaseId, setLocalActiveId] = useState<string | null>(() => getActiveCaseId());

  useEffect(() => {
    const sync = () => setLocalActiveId(getActiveCaseId());
    window.addEventListener("lienguard:active-case", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("lienguard:active-case", sync);
      window.removeEventListener("storage", sync);
    };
  }, [pathname]);

  function navLinkClass(active: boolean) {
    return `rounded-lg px-3 py-1.5 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
      active
        ? "bg-[#0F2942] text-white shadow-xs"
        : "text-slate-600 hover:bg-blue-50/70 hover:text-[#0F2942]"
    }`;
  }

  return (
    <header className="sticky top-0 z-30 border-b-[1.5px] border-slate-300/90 bg-white/95 shadow-xs backdrop-blur-sm">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-3.5">
        <Link
          to={user ? roleHome(user.role) : "/login"}
          className="flex items-center gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          <LienGuardLogo className="h-11 w-11 shrink-0" />
          <div>
            <div className="text-lg font-extrabold tracking-tight text-[#0F2942]">LienGuard</div>
            <div className="text-xs font-medium text-slate-600">
              Easy Bank Hold &amp; Dispute Helper
            </div>
          </div>
        </Link>

        <nav
          aria-label="Main navigation"
          className="flex flex-wrap items-center gap-1.5"
        >
          {user?.role === "MERCHANT" && (
            <>
              <Link to="/merchant" className={navLinkClass(pathname === "/merchant")}>
                Present Case
              </Link>
              <Link
                to={activeCaseId ? `/case/${activeCaseId}` : "/case"}
                className={navLinkClass(pathname.startsWith("/case"))}
              >
                Edit Folder
              </Link>
              <Link
                to={activeCaseId ? `/report/${activeCaseId}` : "/report"}
                className={navLinkClass(pathname.startsWith("/report"))}
              >
                Report
              </Link>
              <Link
                to="/merchant/new"
                className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                  pathname === "/merchant/new"
                    ? "bg-blue-600 text-white shadow-xs"
                    : "border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100"
                }`}
              >
                + New Case
              </Link>
            </>
          )}

          {user?.role === "BANK_REVIEWER" && (
            <Link to="/bank" className={navLinkClass(pathname.startsWith("/bank"))}>
              Bank Review Queue
            </Link>
          )}

          {user?.role === "INVESTIGATING_OFFICER" && (
            <Link to="/officer" className={navLinkClass(pathname.startsWith("/officer"))}>
              Forwarded Cases
            </Link>
          )}

          <button
            type="button"
            onClick={onOpenGuide}
            className="ml-1 cursor-pointer rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            How to read this page
          </button>

          {user && (
            <div className="ml-2 flex items-center gap-3 border-l border-slate-200 pl-3">
              <div className="hidden text-right sm:block">
                <div className="flex items-center justify-end gap-2">
                  <span
                    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${roleBadgeClasses(user.role)}`}
                  >
                    {formatRoleName(user.role)}
                  </span>
                  <span className="text-xs font-semibold text-[#0F2942]">
                    {user.display_name}
                  </span>
                </div>
                {(user.bank_name || user.department) && (
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {user.bank_name || user.department}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  onLogout();
                  navigate("/login");
                }}
                className="lg-btn-secondary px-2.5 py-1.5 text-xs"
              >
                Sign Out
              </button>
            </div>
          )}
        </nav>
      </div>
    </header>
  );
}

export function App() {
  const [guideOpen, setGuideOpen] = useState(false);
  const [user, setUser] = useState<UserAccount | null>(null);
  const [checkingSession, setCheckingSession] = useState(() => Boolean(getStoredToken()));

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setCheckingSession(false);
      return;
    }
    let active = true;
    fetchCurrentUser()
      .then((me) => {
        if (active) setUser(me);
      })
      .catch(() => {
        setStoredToken(null);
        if (active) setUser(null);
      })
      .finally(() => {
        if (active) setCheckingSession(false);
      });
    return () => {
      active = false;
    };
  }, []);

  function handleLogout() {
    setStoredToken(null);
    setUser(null);
  }

  return (
    <BrowserRouter>
      <div className="flex min-h-screen flex-col bg-[#F4F6F9] text-slate-900 antialiased">
        <HeaderNav
          user={user}
          onOpenGuide={() => setGuideOpen(true)}
          onLogout={handleLogout}
        />

        <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">
          {checkingSession ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600 shadow-sm">
              Checking active session...
            </div>
          ) : !user ? (
            <Routes>
              <Route path="/login" element={<Login onLoggedIn={setUser} />} />
              <Route path="*" element={<Navigate to="/login" replace />} />
            </Routes>
          ) : (
            <Routes>
              <Route path="/" element={<Navigate to={roleHome(user.role)} replace />} />
              <Route path="/login" element={<Navigate to={roleHome(user.role)} replace />} />

              <Route
                path="/merchant"
                element={
                  <RequireRole user={user} role="MERCHANT">
                    <MerchantDashboard user={user} />
                  </RequireRole>
                }
              />
              <Route
                path="/merchant/new"
                element={
                  <RequireRole user={user} role="MERCHANT">
                    <Home />
                  </RequireRole>
                }
              />
              <Route
                path="/case"
                element={
                  <RequireRole user={user} role="MERCHANT">
                    <Case />
                  </RequireRole>
                }
              />
              <Route
                path="/case/:id"
                element={
                  <RequireRole user={user} role="MERCHANT">
                    <Case />
                  </RequireRole>
                }
              />
              <Route path="/demo" element={<Navigate to={roleHome(user.role)} replace />} />

              <Route
                path="/bank"
                element={
                  <RequireRole user={user} role="BANK_REVIEWER">
                    <BankDashboard user={user} />
                  </RequireRole>
                }
              />
              <Route
                path="/bank/cases/:id"
                element={
                  <RequireRole user={user} role="BANK_REVIEWER">
                    <BankCaseReview />
                  </RequireRole>
                }
              />

              <Route
                path="/officer"
                element={
                  <RequireRole user={user} role="INVESTIGATING_OFFICER">
                    <OfficerDashboard user={user} />
                  </RequireRole>
                }
              />
              <Route
                path="/officer/cases/:id"
                element={
                  <RequireRole user={user} role="INVESTIGATING_OFFICER">
                    <OfficerCaseView />
                  </RequireRole>
                }
              />

              <Route path="/report" element={<Report userRole={user.role} />} />
              <Route path="/report/:id" element={<Report userRole={user.role} />} />
              <Route path="*" element={<Navigate to={roleHome(user.role)} replace />} />
            </Routes>
          )}
        </main>

        <footer className="border-t border-slate-200 bg-white px-6 py-4 text-center text-sm text-slate-600">
          LienGuard organises evidence. It does not decide innocence and cannot release money.
        </footer>

        <HowToReadDrawer open={guideOpen} onClose={() => setGuideOpen(false)} />
        {user?.role === "MERCHANT" && <AssistantDrawer user={user} />}
      </div>
    </BrowserRouter>
  );
}

export default App;
