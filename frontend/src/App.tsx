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
  BookOpen,
  ChevronUp,
  FileCheck2,
  FileText,
  Landmark,
  LayoutDashboard,
  LogOut,
  PlusCircle,
  ShieldCheck,
} from "lucide-react";
import {
  fetchCurrentUser,
  getActiveCaseId,
  getStoredToken,
  setStoredToken,
} from "./api";
import { AssistantDrawer } from "./components/AssistantDrawer";
import { HowToReadDrawer } from "./components/HowToReadDrawer";
import { LienGuardLogo } from "./components/Icons";
import { LanguageSwitcher } from "./components/LanguageSwitcher";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarSeparator,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { BankCaseReview } from "./pages/BankCaseReview";
import { BankDashboard } from "./pages/BankDashboard";
import { Case } from "./pages/Case";
import { Home } from "./pages/Home";
import { Login } from "./pages/Login";
import { MerchantDashboard } from "./pages/MerchantDashboard";
import { OfficerCaseView } from "./pages/OfficerCaseView";
import { OfficerDashboard } from "./pages/OfficerDashboard";
import { Report } from "./pages/Report";
import {
  LanguageProvider,
  useLanguage,
  type TranslationKey,
} from "./i18n/translations";
import type { UserAccount, UserRole } from "./types";
import { formatRoleName, roleBadgeClasses } from "./utils/display";

function roleHome(role: UserRole): string {
  if (role === "BANK_REVIEWER") return "/bank";
  if (role === "INVESTIGATING_OFFICER") return "/officer";
  return "/merchant";
}

function pageHeadingKey(pathname: string, role: UserRole): TranslationKey {
  if (pathname.startsWith("/merchant/new")) return "heading.merchantNew";
  if (pathname.startsWith("/case")) return "heading.caseEditor";
  if (pathname.startsWith("/report")) return "heading.report";
  if (pathname.startsWith("/bank/cases")) return "heading.bankCase";
  if (pathname.startsWith("/bank")) return "heading.bankQueue";
  if (pathname.startsWith("/officer/cases")) return "heading.officerCase";
  if (pathname.startsWith("/officer")) return "heading.officerQueue";
  if (role === "MERCHANT") return "heading.presentTracker";
  return "heading.workspace";
}

function localizedRole(role: UserRole, t: (k: TranslationKey) => string): string {
  if (role === "MERCHANT") return t("role.MERCHANT");
  if (role === "BANK_REVIEWER") return t("role.BANK_REVIEWER");
  if (role === "INVESTIGATING_OFFICER") return t("role.INVESTIGATING_OFFICER");
  return formatRoleName(role);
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
      className="mx-auto max-w-xl rounded-2xl border-[1.5px] border-rose-200 bg-white p-6 shadow-sm"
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

function AppSidebar({
  user,
  activeCaseId,
  onOpenGuide,
  onLogout,
}: {
  user: UserAccount;
  activeCaseId: string | null;
  onOpenGuide: () => void;
  onLogout: () => void;
}) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebar();
  const { t } = useLanguage();

  function closeMobileIfOpen() {
    if (isMobile) setOpenMobile(false);
  }

  const merchantNav = [
    {
      label: t("nav.presentCase"),
      to: "/merchant",
      active: pathname === "/merchant",
      icon: LayoutDashboard,
    },
    {
      label: t("nav.editFolder"),
      to: activeCaseId ? `/case/${activeCaseId}` : "/case",
      active: pathname.startsWith("/case"),
      icon: FileText,
    },
    {
      label: t("nav.reportLetters"),
      to: activeCaseId ? `/report/${activeCaseId}` : "/report",
      active: pathname.startsWith("/report"),
      icon: FileCheck2,
    },
    {
      label: t("nav.newCase"),
      to: "/merchant/new",
      active: pathname === "/merchant/new",
      icon: PlusCircle,
    },
  ];

  const bankNav = [
    {
      label: t("nav.bankQueue"),
      to: "/bank",
      active: pathname.startsWith("/bank"),
      icon: Landmark,
    },
  ];

  const officerNav = [
    {
      label: t("nav.forwardedCases"),
      to: "/officer",
      active: pathname.startsWith("/officer"),
      icon: ShieldCheck,
    },
  ];

  const navItems =
    user.role === "BANK_REVIEWER"
      ? bankNav
      : user.role === "INVESTIGATING_OFFICER"
        ? officerNav
        : merchantNav;

  return (
    <Sidebar collapsible="icon" className="border-r-[1.5px] border-slate-200 bg-white">
      <SidebarHeader className="border-b border-slate-200 px-3 py-3.5">
        <Link
          to={roleHome(user.role)}
          onClick={closeMobileIfOpen}
          className="flex items-center gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          <LienGuardLogo className="h-10 w-10 shrink-0" />
          <div className="min-w-0 group-data-[collapsible=icon]:hidden">
            <div className="truncate text-base font-extrabold tracking-tight text-[#0F2942]">
              {t("brand.name")}
            </div>
            <div className="truncate text-[11px] font-medium text-slate-600">
              {t("brand.subtitleShort")}
            </div>
          </div>
        </Link>
      </SidebarHeader>

      <SidebarContent className="overflow-x-hidden px-2 py-3">
        <SidebarGroup>
          <SidebarGroupLabel className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            {t("nav.workspace")}
          </SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {navItems.map((item) => (
                <SidebarMenuItem key={item.label}>
                  <SidebarMenuButton
                    asChild
                    isActive={item.active}
                    tooltip={item.label}
                    className={
                      item.active
                        ? "h-10 rounded-xl bg-[#0F2942] font-semibold text-white hover:bg-[#163A5F] hover:text-white"
                        : "h-10 rounded-xl font-medium text-slate-700 hover:bg-blue-50 hover:text-[#0F2942]"
                    }
                  >
                    <Link to={item.to} onClick={closeMobileIfOpen}>
                      <item.icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarSeparator className="mx-0 my-2 w-full" />

        <SidebarGroup>
          <SidebarGroupLabel className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            {t("nav.guidance")}
          </SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  tooltip={t("nav.howToRead")}
                  onClick={() => {
                    closeMobileIfOpen();
                    onOpenGuide();
                  }}
                  className="h-10 cursor-pointer rounded-xl font-medium text-slate-700 hover:bg-blue-50 hover:text-[#0F2942]"
                >
                  <BookOpen className="h-4 w-4 shrink-0" />
                  <span>{t("nav.howToRead")}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="border-t border-slate-200 p-2">
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton
                  size="lg"
                  className="h-auto cursor-pointer rounded-xl border border-slate-200 bg-[#F4F6F9] px-2.5 py-2 hover:bg-blue-50"
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#0F2942] text-xs font-bold text-white">
                    {user.display_name.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1 text-left group-data-[collapsible=icon]:hidden">
                    <div className="truncate text-xs font-bold text-[#0F2942]">
                      {user.display_name}
                    </div>
                    <div className="truncate text-[11px] text-slate-600">
                      {localizedRole(user.role, t)}
                    </div>
                  </div>
                  <ChevronUp className="ml-auto h-4 w-4 text-slate-500 group-data-[collapsible=icon]:hidden" />
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="start" className="w-64">
                <DropdownMenuLabel className="font-normal">
                  <div className="text-sm font-bold text-[#0F2942]">{user.display_name}</div>
                  <div className="text-xs text-slate-600">{user.email}</div>
                  {(user.bank_name || user.department) && (
                    <div className="mt-1 text-xs font-medium text-blue-700">
                      {user.bank_name || user.department}
                    </div>
                  )}
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => {
                    onLogout();
                    navigate("/login");
                  }}
                  className="cursor-pointer font-semibold text-rose-700 focus:text-rose-700"
                >
                  <LogOut className="mr-2 h-4 w-4" />
                  <span>{t("nav.signOut")}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}

function AuthenticatedShell({
  user,
  onOpenGuide,
  onLogout,
  children,
}: {
  user: UserAccount;
  onOpenGuide: () => void;
  onLogout: () => void;
  children: ReactNode;
}) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { t } = useLanguage();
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

  return (
    <SidebarProvider defaultOpen>
      <AppSidebar
        user={user}
        activeCaseId={activeCaseId}
        onOpenGuide={onOpenGuide}
        onLogout={onLogout}
      />
      <SidebarInset className="flex min-h-screen flex-col bg-[#F4F6F9]">
        <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b-[1.5px] border-slate-200 bg-white/95 px-4 py-3 shadow-xs backdrop-blur-sm md:px-6">
          <div className="flex items-center gap-3">
            <SidebarTrigger className="h-9 w-9 cursor-pointer rounded-lg border border-slate-300 bg-white text-[#0F2942] hover:bg-slate-100" />
            <div className="hidden h-5 w-px bg-slate-200 sm:block" />
            <div>
              <div className="text-sm font-bold text-[#0F2942] md:text-base">
                {t(pageHeadingKey(pathname, user.role))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${roleBadgeClasses(user.role)}`}
            >
              {localizedRole(user.role, t)}
            </span>

            <span className="hidden text-xs font-semibold text-slate-700 md:inline">
              {user.display_name}
            </span>

            <LanguageSwitcher />

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onOpenGuide}
              className="cursor-pointer border-slate-300 text-xs font-semibold text-slate-700"
            >
              {t("nav.howToRead")}
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                onLogout();
                navigate("/login");
              }}
              className="cursor-pointer border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              {t("nav.signOut")}
            </Button>
          </div>
        </header>

        <main className="w-full max-w-none flex-1 px-6 pt-5 pb-24">
          {children}
        </main>

        <footer
          className={`border-t border-slate-200 bg-white px-6 py-4 text-center text-sm text-slate-600 ${
            user.role === "MERCHANT" ? "pb-20 md:pb-16" : ""
          }`}
        >
          {t("footer.disclaimer")}
        </footer>
      </SidebarInset>
    </SidebarProvider>
  );
}

function PublicHeader({ onOpenGuide }: { onOpenGuide: () => void }) {
  const { t } = useLanguage();
  return (
    <header className="sticky top-0 z-30 border-b-[1.5px] border-slate-300/90 bg-white/95 shadow-xs backdrop-blur-sm">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-3.5">
        <Link
          to="/login"
          className="flex items-center gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          <LienGuardLogo className="h-11 w-11 shrink-0" />
          <div>
            <div className="text-lg font-extrabold tracking-tight text-[#0F2942]">
              {t("brand.name")}
            </div>
            <div className="text-xs font-medium text-slate-600">
              {t("brand.subtitle")}
            </div>
          </div>
        </Link>
        <div className="flex flex-wrap items-center gap-2.5">
          <LanguageSwitcher />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onOpenGuide}
            className="cursor-pointer border-slate-300 text-xs font-semibold text-slate-700"
          >
            {t("nav.howToRead")}
          </Button>
        </div>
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
    <LanguageProvider>
      <TooltipProvider>
        <BrowserRouter>
        {checkingSession ? (
          <div className="flex min-h-screen flex-col bg-[#F4F6F9] text-slate-900 antialiased">
            <PublicHeader onOpenGuide={() => setGuideOpen(true)} />
            <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">
              <div className="lg-card p-6 text-sm text-slate-600">
                Checking active session...
              </div>
            </main>
          </div>
        ) : !user ? (
          <div className="flex min-h-screen flex-col bg-[#F4F6F9] text-slate-900 antialiased">
            <PublicHeader onOpenGuide={() => setGuideOpen(true)} />
            <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">
              <Routes>
                <Route path="/login" element={<Login onLoggedIn={setUser} />} />
                <Route path="*" element={<Navigate to="/login" replace />} />
              </Routes>
            </main>
            <footer className="border-t border-slate-200 bg-white px-6 py-4 text-center text-sm text-slate-600">
              LienGuard organises evidence. It does not decide innocence and cannot release money.
            </footer>
          </div>
        ) : (
          <AuthenticatedShell
            user={user}
            onOpenGuide={() => setGuideOpen(true)}
            onLogout={handleLogout}
          >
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
                    <BankCaseReview user={user} />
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
          </AuthenticatedShell>
        )}

        <HowToReadDrawer open={guideOpen} onClose={() => setGuideOpen(false)} />
        {user?.role === "MERCHANT" && <AssistantDrawer user={user} />}
      </BrowserRouter>
    </TooltipProvider>
    </LanguageProvider>
  );
}

export default App;
