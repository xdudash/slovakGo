import { useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { Button, Card, Field } from "../../components/ui";
import { roleHome, useAppStore } from "../../store/useAppStore";
import { apiClient } from "../../services/apiClient";
import { track } from "../../services/analytics";
import { getGuestLanguage, setGuestLanguage, useT } from "../../i18n";
import type { User } from "../../types";
import { checkEmail } from "../../../shared/email";
import { brandName } from "../../brand";
import { misc } from "../../locales/misc";
import { offerText } from "../../locales/offerText";
import { supportedLocales } from "../../services/localePreference";
import { isNativeApp } from "../../services/platform";

function postAuthRoute(user: User): string {
  if (user.role === "student" && !user.onboardingDone) {
    return "/onboarding";
  }
  return roleHome(user.role);
}

function AuthShell({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  const { lang } = useT();
  const langOptions = supportedLocales.map((code) => ({ code, label: code === "uk" ? "UA" : code.toUpperCase() }));

  return (
    <main className="auth-screen auth-screen--refined">
      <section className="brand-panel">
        <img src="/brand-avatar-v1.webp" className="auth-companion auth-brand-avatar" alt={brandName(getGuestLanguage())} width={150} height={150} />
        <h1>{brandName(getGuestLanguage())}</h1>
        <p>{text}</p>
      </section>
      <Card className="auth-card">
        <div className="auth-card-heading">
          <h2 style={{ margin: 0 }}>{title}</h2>
          <div className="auth-languages" aria-label="Language">
            {langOptions.map((opt) => (
              <button
                key={opt.code}
                type="button"
                onClick={() => setGuestLanguage(opt.code)}
                aria-pressed={lang === opt.code}
                className={lang === opt.code ? "active" : ""}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        {children}
      </Card>
    </main>
  );
}

export function Login() {
  const navigate = useNavigate();
  const { login, loginAsUser, resetLocal, currentUserId, authError } = useAppStore();
  const { t } = useT();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (currentUserId) {
      const { data } = useAppStore.getState();
      const user = data.users.find((u) => u.id === currentUserId);
      if (user) {
        navigate(postAuthRoute(user), { replace: true });
      }
    }
  }, [currentUserId, navigate]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    try {
      const user = await login(email, password);
      if (user) navigate(postAuthRoute(user), { replace: true });
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell title={t("auth.login_title")} text={t("auth.login_subtitle")}>
      {import.meta.env.DEV && (
        <Button
          type="button"
          onClick={() => {
            resetLocal();
            loginAsUser("user-student");
            window.location.assign(`${import.meta.env.BASE_URL}app/lesson/lesson-1-a0`);
          }}
        >
          {t("auth.try_demo")}
        </Button>
      )}
      {isNativeApp ? <AppleSignInBlock first /> : null}
      <form onSubmit={submit} className="form-stack" noValidate>
        <Field label={t("auth.email")} type="email" value={email} autoComplete="email" autoFocus={!isNativeApp} onChange={(event) => setEmail(event.target.value)} />
        <Field label={t("auth.password")} type="password" value={password} autoComplete="current-password" onChange={(event) => setPassword(event.target.value)} />
        {authError ? <p className="error-text">{authError}</p> : null}
        <Button type="submit" disabled={loading}>{loading ? "…" : t("auth.sign_in")}</Button>
      </form>
      {isNativeApp ? null : <>
      <div className="auth-divider"><span>{t("auth.or")}</span></div>
      <button type="button" className="btn btn-google" onClick={() => { window.location.href = "/api/auth/google/start"; }}>
        <GoogleIcon />
        {t("auth.google_sign_in")}
      </button>
      </>}
      <p className="auth-link">{t("auth.no_account")} <Link to="/register">{t("auth.register_link")}</Link></p>
      <p className="auth-link"><Link to="/forgot-password" className="auth-forgot-link">{t("auth.forgot_link")}</Link></p>
    </AuthShell>
  );
}

export function Register() {
  const navigate = useNavigate();
  const { register, currentUserId, authError } = useAppStore();
  const { t, lang } = useT();
  const [searchParams] = useSearchParams();
  const refParam = searchParams.get("ref");
  const demoDoneParam = searchParams.get("demoDone") === "true";

  const [form, setForm] = useState({ email: "", password: "" });
  const [marketingConsent, setMarketingConsent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [emailIssue, setEmailIssue] = useState<{ error: string; suggestion?: string } | null>(null);

  useEffect(() => {
    if (!currentUserId) return;
    const { data } = useAppStore.getState();
    const user = data.users.find((item) => item.id === currentUserId);
    if (user) navigate(postAuthRoute(user), { replace: true });
  }, [currentUserId, navigate]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const emailCheck = checkEmail(form.email);
    if (!emailCheck.ok) {
      const text = misc(lang);
      setEmailIssue({
        error: emailCheck.suggestion ? text.emailSuggestion(emailCheck.suggestion) : emailCheck.reason === "disposable" ? text.emailDisposable : text.emailTypo,
        suggestion: emailCheck.suggestion,
      });
      return;
    }
    setEmailIssue(null);
    setLoading(true);
    try {
      const defaultName = emailCheck.email.split("@")[0] || misc(lang).student;
      const user = await register({
        name: defaultName,
        email: emailCheck.email,
        password: form.password,
        marketingConsent,
      });

      if (user) {
        track("register", { referred: Boolean(refParam) });
        useAppStore.getState().updateUser({ settings: { ...user.settings, language: lang } });
        const savedDemoXp = localStorage.getItem("slovakgo.demo-xp");
        if (savedDemoXp) {
          await apiClient.claimDemoCompletion().catch(() => undefined);
          await useAppStore.getState().refreshUser();
          localStorage.removeItem("slovakgo.demo-xp");
          localStorage.removeItem("slovakgo.demo-streak");
        }

        if (refParam) apiClient.claimReferral(refParam).catch(() => undefined);
        navigate("/onboarding", { replace: true });
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell
      title={t("auth.register_title")}
      text={t("auth.register_subtitle")}
    >
      <p className="auth-free-note">{offerText(lang).free}</p>
      {demoDoneParam && (
        <div className="referred-banner" style={{ background: "#ecfdf5", border: "1px solid #10b981", color: "#065f46" }}>
          🎉 {t("auth.demo_completed")}
        </div>
      )}
      {refParam && (
        <div className="referred-banner">
          👋 {t("auth.referred_banner")}
        </div>
      )}
      {isNativeApp ? <AppleSignInBlock first /> : null}
      <form onSubmit={submit} className="form-stack" noValidate>
        <Field label={t("auth.email")} type="email" value={form.email} autoComplete="email" autoFocus={!isNativeApp} onChange={(event) => { setForm({ ...form, email: event.target.value }); setEmailIssue(null); }} />
        {emailIssue ? (
          <p className="error-text" role="alert">
            {emailIssue.error}{" "}
            {emailIssue.suggestion ? (
              <button type="button" className="link-button" onClick={() => { setForm({ ...form, email: emailIssue.suggestion! }); setEmailIssue(null); }}>
                {misc(lang).fix}
              </button>
            ) : null}
          </p>
        ) : null}
        <Field label={t("auth.password")} type="password" autoComplete="new-password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} />
        <p>{misc(lang).passwordRule}</p>
        <label><input type="checkbox" checked={marketingConsent} onChange={e => setMarketingConsent(e.target.checked)} /> {misc(lang).marketing}</label>
        {authError ? <p className="error-text">{authError}</p> : null}
        <Button type="submit" disabled={loading} loading={loading}>
          {loading
            ? t("auth.creating")
            : (demoDoneParam
                ? t("auth.save_continue")
                : t("auth.create_account")
              )
          }
        </Button>
      </form>
      {isNativeApp ? null : <>
      <div className="auth-divider"><span>{t("auth.or")}</span></div>
      <button type="button" className="btn btn-google" onClick={() => {
        if (refParam) localStorage.setItem("slovakgo.pending-referral", refParam);
        window.location.href = "/api/auth/google/start";
      }}>
        <GoogleIcon />
        {t("auth.google_register")}
      </button>
      </>}
      <p className="auth-link">{t("auth.has_account")} <Link to="/login">{t("auth.sign_in")}</Link></p>
    </AuthShell>
  );
}

export function ForgotPassword() {
  const { t } = useT();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      await apiClient.forgotPassword(email.trim().toLowerCase());
      setSent(true);
    } catch {
      setError(t("auth.forgot_error"));
    } finally {
      setLoading(false);
    }
  }

  if (sent) {
    return (
      <AuthShell title={t("auth.forgot_sent_title")} text="">
        <p className="auth-info-text">{t("auth.forgot_sent_text").replace("{email}", email)}</p>
        <Link to="/login" className="btn btn-secondary">{t("auth.forgot_back")}</Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell title={t("auth.forgot_title")} text={t("auth.forgot_subtitle")}>
      <form onSubmit={submit} className="form-stack" noValidate>
        <Field label={t("auth.email")} type="email" autoFocus value={email} autoComplete="email" onChange={(e) => setEmail(e.target.value)} />
        {error && <p className="error-text">{error}</p>}
        <Button type="submit" disabled={!email || loading}>{loading ? t("auth.forgot_loading") : t("auth.forgot_btn")}</Button>
      </form>
      <p className="auth-link"><Link to="/login">{t("auth.forgot_back")}</Link></p>
    </AuthShell>
  );
}

export function ResetPassword() {
  const { t } = useT();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  if (!token) return <Navigate to="/login" replace />;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (password.length < 8) { setError(t("auth.reset_error_short")); return; }
    setLoading(true);
    setError("");
    try {
      await apiClient.resetPassword(token, password);
      setDone(true);
      setTimeout(() => navigate("/login", { replace: true }), 3000);
    } catch {
      setError(t("auth.reset_error_invalid"));
    } finally {
      setLoading(false);
    }
  }

  if (done) {
    return (
      <AuthShell title={t("auth.reset_done_title")} text={t("auth.reset_done_text")}>
        <Button onClick={() => navigate("/login", { replace: true })}>{t("auth.reset_to_login")}</Button>
      </AuthShell>
    );
  }

  return (
    <AuthShell title={t("auth.reset_title")} text={t("auth.reset_subtitle")}>
      <form onSubmit={submit} className="form-stack" noValidate>
        <Field label={t("auth.password")} type="password" autoFocus value={password} autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} />
        {error && <p className="error-text">{error}</p>}
        <Button type="submit" disabled={password.length < 8 || loading}>{loading ? t("auth.reset_loading") : t("auth.reset_btn")}</Button>
      </form>
    </AuthShell>
  );
}

/** iOS: Sign in with Apple, styled per Apple's button guidelines (black / white in dark mode). */
/**
 * On iOS, Sign in with Apple is the one-tap path, so it sits above the email form
 * (about a third of installs never got past the email/password screen).
 */
function AppleSignInBlock({ first = false }: { first?: boolean }) {
  const { t } = useT();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function start() {
    setBusy(true);
    setError("");
    track("apple_tap");
    try {
      const { signInWithApple } = await import("../../services/appleSignIn");
      const result = await signInWithApple();
      if (result) navigate(`/auth/google/done?method=apple${result.isNew ? "&new=1" : ""}`, { replace: true });
    } catch {
      setError(t("auth.apple_failed"));
    } finally {
      setBusy(false);
    }
  }

  const divider = <div className="auth-divider"><span>{t("auth.or")}</span></div>;
  return (
    <>
      {first ? null : divider}
      <button type="button" className="btn btn-apple" onClick={() => void start()} disabled={busy}>
        <svg viewBox="0 0 17 20" width="17" height="20" aria-hidden="true" fill="currentColor">
          <path d="M14.1 10.6c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.7-2-1.6-.2-3.1.9-3.9.9-.8 0-2.1-.9-3.4-.9-1.7 0-3.3 1-4.2 2.6-1.8 3.1-.5 7.7 1.3 10.2.8 1.2 1.8 2.6 3.1 2.5 1.3-.1 1.7-.8 3.3-.8s2 .8 3.3.8c1.4 0 2.2-1.2 3-2.5 1-1.4 1.4-2.8 1.4-2.8 0-.1-2.4-1-2.4-4.1zM11.6 3c.7-.9 1.2-2 1-3.2-1 0-2.3.7-3 1.5-.7.8-1.2 2-1.1 3.1 1.2.1 2.3-.6 3.1-1.4z" />
        </svg>
        {t("auth.apple_continue")}
      </button>
      {error ? <p className="error-text">{error}</p> : null}
      {first ? divider : null}
    </>
  );
}

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" fill="#FBBC05"/>
      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
    </svg>
  );
}

export function GoogleDone() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isNew = searchParams.get("new") === "1";
  const method = searchParams.get("method") === "apple" ? "apple" : "google";
  const autoRestoreSession = useAppStore((state) => state.autoRestoreSession);

  useEffect(() => {
    let cancelled = false;

    async function finishGoogleLogin() {
      const restored = await autoRestoreSession();
      if (!restored || cancelled) {
        if (!cancelled) navigate(`/login?error=${method}_failed`, { replace: true });
        return;
      }

      const pendingReferral = localStorage.getItem("slovakgo.pending-referral");
      if (isNew) track("register", { method, referred: Boolean(pendingReferral) });
      if (pendingReferral) {
        await apiClient.claimReferral(pendingReferral).catch(() => undefined);
        localStorage.removeItem("slovakgo.pending-referral");
      }

      if (localStorage.getItem("slovakgo.demo-xp")) {
        await apiClient.claimDemoCompletion().catch(() => undefined);
        await useAppStore.getState().refreshUser();
        localStorage.removeItem("slovakgo.demo-xp");
        localStorage.removeItem("slovakgo.demo-streak");
      }

      if (cancelled) return;
      const state = useAppStore.getState();
      const user = state.data.users.find((item) => item.id === state.currentUserId);
      if (!user) {
        navigate(`/login?error=${method}_failed`, { replace: true });
        return;
      }

      if (isNew || !user.onboardingDone) {
        navigate("/onboarding", { replace: true });
      } else {
        navigate(roleHome(user.role), { replace: true });
      }
    }

    finishGoogleLogin();
    return () => { cancelled = true; };
  }, [autoRestoreSession, isNew, method, navigate]);

  return (
    <main className="auth-screen auth-screen--refined">
      <section className="brand-panel">
        <img src="/brand-avatar-v1.webp" className="auth-companion auth-brand-avatar" alt={brandName(getGuestLanguage())} width={150} height={150} />
        <h1>{brandName(getGuestLanguage())}</h1>
      </section>
      <p style={{ textAlign: "center", color: "var(--muted)", fontWeight: 600 }}>{misc().loading}</p>
    </main>
  );
}
