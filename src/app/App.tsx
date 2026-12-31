import { GuideCharacter } from "../components/LearningCompanion";
import { startActivityTracking } from "../services/activityService";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/react";
import { roleHome, selectCurrentUser, useAppStore } from "../store/useAppStore";
import { Suspense, lazy, useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { UserRole } from "../types";
import { trackMetaPage } from "../../shared/metaPixel";
import { syncMetaBilling } from "../services/metaConversions";
import { isNativeApp } from "../services/platform";
import { brand, brandName } from "../brand";
import { misc } from "../locales/misc";
import { currentApp } from "../services/currentApp";
import { useT } from "../i18n";
import "../styles/globals.css";
import "../styles/student-experience.css";
import "../styles/native.css";

const AdminLayout = lazy(() => import("../features/admin/AdminScreens").then(m => ({ default: m.AdminLayout })));
const ForgotPassword = lazy(() => import("../features/auth/AuthScreens").then(m => ({ default: m.ForgotPassword })));
const GoogleDone = lazy(() => import("../features/auth/AuthScreens").then(m => ({ default: m.GoogleDone })));
const Login = lazy(() => import("../features/auth/AuthScreens").then(m => ({ default: m.Login })));
const Register = lazy(() => import("../features/auth/AuthScreens").then(m => ({ default: m.Register })));
const ResetPassword = lazy(() => import("../features/auth/AuthScreens").then(m => ({ default: m.ResetPassword })));
const Onboarding = lazy(() => import("../features/student/Onboarding").then(m => ({ default: m.Onboarding })));
const PaymentCancel = lazy(() => import("../features/student/StudentScreens").then(m => ({ default: m.PaymentCancel })));
const PaymentSuccess = lazy(() => import("../features/student/StudentScreens").then(m => ({ default: m.PaymentSuccess })));
const PlacementTest = lazy(() => import("../features/student/PlacementTest").then(m => ({ default: m.PlacementTest })));
const StudentLayout = lazy(() => import("../features/student/StudentScreens").then(m => ({ default: m.StudentLayout })));
const TeacherLayout = lazy(() => import("../features/teacher/TeacherScreens").then(m => ({ default: m.TeacherLayout })));
const LandingPage = lazy(() => import("../features/landing/LandingPage").then(m => ({ default: m.LandingPage })));
const DemoLesson = lazy(() => import("../features/landing/DemoLesson").then(m => ({ default: m.DemoLesson })));

function RequireRole({ roles, children }: { roles: UserRole[]; children: ReactNode }) {
  const location = useLocation();
  const { data, currentUserId } = useAppStore();
  const user = selectCurrentUser(data, currentUserId);
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  if (!roles.includes(user.role)) return <Navigate to={roleHome(user.role)} replace />;
  return children;
}

function EntryRedirect() {
  const { data, currentUserId } = useAppStore();
  const user = selectCurrentUser(data, currentUserId);
  // New iPhone users land on sign-up (Apple first); "Увійти" is one tap away there.
  if (!user) return isNativeApp || !currentApp.web ? <Navigate to="/register" replace /> : <LandingPage />;
  if (user.role === "student" && !user.onboardingDone) {
    return <Navigate to="/onboarding" replace />;
  }
  return <Navigate to={roleHome(user.role)} replace />;
}

function AppLoadingScreen({ message }: { message?: string }) {
  const { lang } = useT();
  return (
    <main className="app-loading-screen" role="status" aria-live="polite">
      <div className="app-loading-brand">
        <GuideCharacter className="app-loading-companion" />
        <strong>{brandName(lang)}</strong>
      </div>
      <div className="app-loading-bar" aria-hidden="true"><span /></div>
      <p>{message ?? misc(lang).loadingPath}</p>
    </main>
  );
}

export function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const { lang } = useT();
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  useEffect(() => {
    if (!isNativeApp) return;
    const openNotification = (event: Event) => {
      const route: unknown = (event as CustomEvent).detail;
      if (route === '/app/path' || route === '/app/settings') navigate(route);
    };
    window.addEventListener('slovakgo:native-route', openNotification);
    return () => window.removeEventListener('slovakgo:native-route', openNotification);
  }, [navigate]);
  const activityUserId = useAppStore(s => s.currentUserId);
  useEffect(() => { trackMetaPage(); }, [location.pathname]);
  useEffect(() => {
    if (!activityUserId) return;
    const sync = () => {
      if (document.visibilityState !== "hidden") void syncMetaBilling();
    };
    sync();
    window.addEventListener("slovakgo:marketing-consent", sync);
    window.addEventListener("focus", sync);
    return () => {
      window.removeEventListener("slovakgo:marketing-consent", sync);
      window.removeEventListener("focus", sync);
    };
  }, [activityUserId]);
  useEffect(() => {
    if (activityUserId && !localStorage.getItem("slovakgo.admin-return")) return startActivityTracking();
  }, [activityUserId]);
  // The "new version" banner must never cover sign-up/login buttons, onboarding
  // or a lesson in progress; it is shown only on regular in-app screens.
  useEffect(() => {
    const p = location.pathname;
    const allowed = /^\/(app|teacher|admin)(\/|$)/.test(p) && !p.startsWith("/app/lesson/");
    document.documentElement.dataset.swBanner = allowed ? "show" : "hide";
  }, [location.pathname]);
  // Cached sessions render immediately; the server refresh stays a background task.
  const [restoring, setRestoring] = useState(() => !useAppStore.getState().currentUserId);
  const autoRestoreSession = useAppStore((s) => s.autoRestoreSession);

  useEffect(() => {
    autoRestoreSession().finally(() => {
      setRestoring(false);
    });
  }, [autoRestoreSession]);

  const isPublicAuthRoute = ["/", "/demo", "/login", "/register", "/forgot-password", "/reset-password"].includes(location.pathname);

  if (restoring && !isPublicAuthRoute) {
    return <AppLoadingScreen />;
  }

  return (
    <>
    {!isNativeApp && <Analytics />}
    {!isNativeApp && <SpeedInsights />}
    <Suspense fallback={<AppLoadingScreen message={misc(lang).opening} />}>
      <Routes>
        <Route path="/" element={<EntryRedirect />} />
        <Route path="/demo" element={brand.slovakExtras ? <DemoLesson /> : <Navigate to="/register" replace />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/auth/google/done" element={<GoogleDone />} />
        <Route path="/payment/success" element={<PaymentSuccess />} />
        <Route path="/payment/cancel" element={<PaymentCancel />} />
        <Route path="/onboarding" element={<Onboarding />} />
        <Route path="/placement-test" element={brand.slovakExtras ? <PlacementTest /> : <Navigate to="/onboarding" replace />} />
        <Route
          path="/app/*"
          element={
            <RequireRole roles={["student", "admin"]}>
              <StudentLayout />
            </RequireRole>
          }
        />
        <Route
          path="/teacher/*"
          element={
            <RequireRole roles={["teacher", "admin"]}>
              <TeacherLayout />
            </RequireRole>
          }
        />
        <Route
          path="/admin/*"
          element={
            <RequireRole roles={["admin"]}>
              <AdminLayout />
            </RequireRole>
          }
        />
        <Route path="*" element={<EntryRedirect />} />
      </Routes>
    </Suspense>
    </>
  );
}
