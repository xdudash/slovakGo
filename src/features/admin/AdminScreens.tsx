import { IntegrationHealth } from "../../components/IntegrationHealth";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Route, Routes, useNavigate, useParams } from "react-router-dom";
import {
  AlertCircle, Bell, BookOpen, CheckCircle2, ChevronRight, Crown, Download,
  Eye, EyeOff, FileJson, Medal, Play, RefreshCw, Search, Send, Trash2, Upload, UserRound, Users, X
} from "lucide-react";
import { APPS, type AppId } from "../../../shared/apps";
import { getAdminLessonApp, useAdminScope } from "../../services/adminScope";
import { AdminAppSwitcher, AppBadge } from "./AdminAppSwitcher";
import { AppShell } from "../../components/AppShell";
import { Button, Card, Field, Modal, PageHeader } from "../../components/ui";
import { apiClient, fetchAllLessons, type CoursePlan } from "../../services/apiClient";
import { selectCurrentUser, useAppStore } from "../../store/useAppStore";
import type { Lesson, UserLevel, UserRole } from "../../types";
import { toPlainText } from "../../utils/lessonLocale";
import { parseImportJson } from "../../services/lessonImport";

export function AdminLayout() {
  const scope = useAdminScope();
  return (
    <AppShell role="admin" sidebar={<AdminAppSwitcher placement="sidebar" />}>
      <AdminAppSwitcher placement="top" />
      {/* A new key reloads the open screen for the chosen app. */}
      <Routes key={scope}>
        <Route path="/"             element={<Dashboard />} />
        <Route path="users"         element={<UsersScreen />} />
        <Route path="users/:userId" element={<UserDetail />} />
        <Route path="lessons"       element={<OneApp><LessonsScreen /></OneApp>} />
        <Route path="import"        element={<OneApp><ImportScreen /></OneApp>} />
        <Route path="subscriptions" element={<Subscriptions />} />
        <Route path="stats"         element={<Stats />} />
        <Route path="errors"        element={<Errors />} />
        <Route path="notify"        element={<NotifyScreen />} />
      </Routes>
    </AppShell>
  );
}

/** Lessons are edited, imported and deleted for one app at a time. */
function OneApp({ children }: { children: ReactNode }) {
  if (useAdminScope() !== "all") return children;
  return (
    <main className="page-content">
      <PageHeader title="Уроки" />
      <Card><p>Обери один застосунок. Уроки кожної мови змінюються окремо, щоб не зачепити інші курси.</p></Card>
    </main>
  );
}

function useScopeName(): string {
  const scope = useAdminScope();
  return scope === "all" ? "Усі застосунки" : APPS[scope].name;
}

function useAdminData() {
  const store = useAppStore();
  const user = selectCurrentUser(store.data, store.currentUserId);
  return { ...store, user };
}

// ── DASHBOARD ───────────────────────────────────────────────────────────────
function Dashboard() {
  const scope = useAdminScope();
  const scopeName = useScopeName();
  const navigate = useNavigate();
  const [apps, setApps] = useState<Awaited<ReturnType<typeof apiClient.getAdminApps>>["apps"]>([]);
  const inScope = apps.filter((a) => scope === "all" || a.app === scope);
  const lessonTotals = apps.length ? inScope.reduce((sum, a) => ({ published: sum.published + a.published, all: sum.all + a.lessons }), { published: 0, all: 0 }) : null;
  const [summary, setSummary] = useState<{ totalUsers: number; active7d: number; plusUsers: number } | null>(null);
  const [summaryError, setSummaryError] = useState(false);

  useEffect(() => {
    apiClient.getAdminStats()
      .then((d) => {
        setSummary({ totalUsers: d.summary.totalUsers, active7d: d.summary.active7d, plusUsers: d.summary.plusUsers });
        setSummaryError(false);
      })
      .catch(() => setSummaryError(true));
    apiClient.getAdminApps().then((d) => setApps(d.apps)).catch(() => setSummaryError(true));
  }, []);

  return (
    <main className="page-content">
      <PageHeader title="Адмін-панель" subtitle={scopeName} />
      <IntegrationHealth />
      {summaryError && <p className="error-text">Не вдалося завантажити серверну статистику.</p>}
      <div className="admin-stats-grid">
        <Card className="admin-stat-card">
          <Users size={22} color="var(--accent)" />
          <strong>{summary?.totalUsers ?? "…"}</strong>
          <span>Користувачів</span>
        </Card>
        <Card className="admin-stat-card">
          <UserRound size={22} color="var(--success)" />
          <strong>{summary?.active7d ?? "…"}</strong>
          <span>Активні (7д)</span>
        </Card>
        <Card className="admin-stat-card">
          <Crown size={22} color="var(--yellow-dark)" />
          <strong>{summary?.plusUsers ?? "…"}</strong>
          <span>Plus</span>
        </Card>
        <Card className="admin-stat-card">
          <BookOpen size={22} color="var(--orange)" />
          <strong>{lessonTotals ? `${lessonTotals.published} / ${lessonTotals.all}` : "…"}</strong>
          <span>Уроків (опубл.)</span>
        </Card>
      </div>

      {scope === "all" && apps.length > 0 && (
        <>
          <h3 className="admin-section-title">Порівняння застосунків</h3>
          <Card className="admin-table-card">
            <table className="admin-apps-table">
              <thead><tr><th scope="col">Застосунок</th><th scope="col">Користувачів</th><th scope="col">Активні (7д)</th><th scope="col">Plus</th><th scope="col">Уроків (опубл.)</th></tr></thead>
              <tbody>
                {apps.map((a) => (
                  <tr key={a.app}><th scope="row">{APPS[a.app].name}</th><td>{a.users}</td><td>{a.active7d}</td><td>{a.plus}</td><td>{a.published} / {a.lessons}</td></tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}

      <h3 className="admin-section-title">Швидкий доступ</h3>
      <div className="admin-quick-links">
        {[
          { icon: BookOpen,  label: "Уроки",                  to: "/admin/lessons" },
          { icon: Upload,    label: "Масовий імпорт",          to: "/admin/import" },
          { icon: Users,     label: "Користувачі",             to: "/admin/users" },
          { icon: Crown,     label: "Підписки",                to: "/admin/subscriptions" },
          { icon: Bell,      label: "Push-сповіщення",         to: "/admin/notify" },
          { icon: Medal,     label: "Статистика (сервер)",     to: "/admin/stats" },
        ].map(({ icon: Icon, label, to }) => (
          <button key={to} type="button" className="admin-quick-link" onClick={() => navigate(to)}>
            <Icon size={20} />
            <span>{label}</span>
            <ChevronRight size={16} className="admin-quick-arrow" />
          </button>
        ))}
      </div>
    </main>
  );
}

// ── LESSONS SCREEN ───────────────────────────────────────────────────────────
type ImportState =
  | { phase: "idle" }
  | { phase: "preview"; lessons: Lesson[]; errors: string[] }
  | { phase: "done"; imported: number; updated: number };

async function exportJson(fallback: Lesson[]) {
  // The catalog holds content-less shells for most lessons, so export fetches
  // every lesson in full from the server.
  const app = getAdminLessonApp();
  const lessons = await fetchAllLessons(app).catch(() => fallback.filter((l) => !l.contentDeferred));
  const blob = new Blob([JSON.stringify({ lessons }, null, 2)], { type: "application/json" });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement("a");
  a.href     = url;
  a.download = `lessons-${app}-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

interface AdminServerUser {
  id: string; app: AppId; email: string; name: string; avatar: string | null;
  role: string; level: string; country: string;
  subscriptionStatus: string; billingProvider: "app_store" | "stripe" | null; isBlocked: boolean;
  createdAt: string; lastSeenAt: string | null;
  xpTotal: number; streakDays: number; completedCount: number;
  activeSeconds: number; sessionCount: number; visits: number; marketingConsent: boolean;
}

const LEVEL_ORDER: UserLevel[] = ["A0", "A1", "A2", "B1", "B2", "C1", "C2"];

function LevelPill({ level }: { level: UserLevel }) {
  return <span className={`level-pill level-pill--${level.toLowerCase()}`}>{level}</span>;
}

function LessonsScreen() {
  const { data, upsertLesson, deleteLesson, refreshLessons } = useAdminData();
  const navigate = useNavigate();
  const [search,     setSearch]     = useState("");
  const [filterLvl,  setFilterLvl]  = useState<UserLevel | "all">("all");
  const [filterPub,  setFilterPub]  = useState<"all" | "published" | "draft">("all");
  const [importState, setImportState] = useState<ImportState>({ phase: "idle" });
  const [deleteId,   setDeleteId]   = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // The lesson list is served from a browser-cached delta sync (see
  // useAppStore.refreshLessons) that only runs after login/register — opening
  // this screen mid-session could otherwise keep showing a stale, smaller set
  // than what's actually in the DB. Force a refresh on mount.
  useEffect(() => {
    refreshLessons();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleRefresh() {
    setRefreshing(true);
    await refreshLessons();
    setRefreshing(false);
  }

  const lessons = data.lessons
    .filter((l) => filterLvl === "all" || l.level === filterLvl)
    .filter((l) => filterPub === "all" || (filterPub === "published" ? l.isPublished : !l.isPublished))
    .filter((l) => !search || toPlainText(l.title).toLowerCase().includes(search.toLowerCase()) || toPlainText(l.topic).toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level) || a.order - b.order);

  function handleFile(file: File) {
    const reader = new FileReader();
    reader.onload = (e) => {
      const { lessons: parsed, errors } = parseImportJson(e.target?.result as string);
      setImportState({ phase: "preview", lessons: parsed, errors });
    };
    reader.readAsText(file);
  }

  async function confirmImport() {
    if (importState.phase !== "preview" || importState.errors.length > 0) return;
    const lessonsToImport = importState.lessons;
    const existing = new Set(data.lessons.map((lesson) => lesson.id));
    const imported = lessonsToImport.filter((lesson) => !existing.has(lesson.id)).length;
    const updated = lessonsToImport.length - imported;

    try {
      const response = await apiClient.importLessons(lessonsToImport, "overwrite");
      if (response.errors.length > 0) {
        setImportState({
          phase: "preview",
          lessons: lessonsToImport,
          errors: response.errors.map((item) => `${item.id}: ${item.error}`),
        });
        return;
      }
      await refreshLessons();
      setImportState({ phase: "done", imported, updated });
    } catch (err) {
      setImportState({
        phase: "preview",
        lessons: lessonsToImport,
        errors: [(err as { message?: string }).message || "Не вдалося імпортувати уроки на сервер."],
      });
    }
  }

  function confirmDelete() {
    if (deleteId) { deleteLesson(deleteId); setDeleteId(null); }
  }

  return (
    <main className="page-content">
      <PageHeader title="Уроки" subtitle={`${useScopeName()} · ${data.lessons.length} уроків · ${data.lessons.filter((l) => l.isPublished).length} опубліковано`} />

      {/* Toolbar */}
      <div className="admin-toolbar">
        <div className="admin-search-box">
          <Search size={15} />
          <input placeholder="Пошук за назвою або темою…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="admin-toolbar-right">
          <Button variant="ghost" onClick={handleRefresh} disabled={refreshing}>
            <RefreshCw size={15} className={refreshing ? "spin" : ""} /> Оновити
          </Button>
          <Button variant="secondary" onClick={() => fileRef.current?.click()}>
            <Upload size={15} /> Імпорт JSON
          </Button>
          <input ref={fileRef} type="file" accept=".json,application/json" style={{ display: "none" }}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) { handleFile(f); e.target.value = ""; } }} />
          <Button variant="secondary" onClick={() => { void exportJson(data.lessons); }}>
            <Download size={15} /> Експорт
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="admin-filter-row">
        <div className="filter-row">
          {(["all", ...LEVEL_ORDER] as const).map((lvl) => (
            <button key={lvl} type="button"
              className={`chip chip--sm ${filterLvl === lvl ? "active" : ""}`}
              onClick={() => setFilterLvl(lvl)}>
              {lvl === "all" ? "Всі рівні" : lvl}
            </button>
          ))}
        </div>
        <div className="filter-row">
          {(["all", "published", "draft"] as const).map((s) => (
            <button key={s} type="button"
              className={`chip chip--sm ${filterPub === s ? "active" : ""}`}
              onClick={() => setFilterPub(s)}>
              {s === "all" ? "Всі" : s === "published" ? "Опубліковані" : "Чернетки"}
            </button>
          ))}
        </div>
      </div>

      {/* Lesson list */}
      <div className="admin-lesson-list">
        {lessons.length === 0 && (
          <Card><p style={{ textAlign: "center", color: "var(--muted)" }}>Нічого не знайдено</p></Card>
        )}
        {lessons.map((lesson) => (
          <div key={lesson.id} className="admin-lesson-row">
            <LevelPill level={lesson.level} />
            <div className="admin-lesson-info">
              <strong>{toPlainText(lesson.title)}</strong>
              <span>{toPlainText(lesson.topic)} · {lesson.wordsCount ?? lesson.words.length} слів · {lesson.exercises.length} вправ · {lesson.xpReward} XP</span>
            </div>
            <div className="admin-lesson-actions">
              <button type="button" className="admin-icon-btn" title="Відкрити урок"
                onClick={() => navigate(`/app/lesson/${lesson.id}`)}>
                <Play size={16} />
              </button>
              <button
                type="button"
                className={`admin-icon-btn ${lesson.isPublished ? "published" : "draft"}`}
                title={lesson.isPublished ? "Зняти з публікації" : "Опублікувати"}
                onClick={() => upsertLesson({ ...lesson, isPublished: !lesson.isPublished, updatedAt: new Date().toISOString() })}>
                {lesson.isPublished ? <Eye size={16} /> : <EyeOff size={16} />}
              </button>
              <button type="button" className="admin-icon-btn danger" title="Видалити"
                onClick={() => setDeleteId(lesson.id)}>
                <Trash2 size={16} />
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Import preview modal */}
      {importState.phase === "preview" && (
        <Modal onClose={() => setImportState({ phase: "idle" })}>
          <Card className="modal-card import-preview-card">
            <h2>Підтвердити імпорт</h2>
            {importState.errors.length > 0 && (
              <div className="import-errors">
                <AlertCircle size={15} />
                <div>
                  {importState.errors.map((e, i) => <p key={i}>{e}</p>)}
                </div>
              </div>
            )}
            {importState.lessons.length > 0 ? (
              <>
                <p className="import-summary">
                  Буде додано / оновлено <strong>{importState.lessons.length}</strong> уроків:
                </p>
                <div className="import-preview-list">
                  {importState.lessons.map((l) => (
                    <div key={l.id} className="import-preview-row">
                      <LevelPill level={l.level} />
                      <span>{toPlainText(l.title)}</span>
                      <span className="import-meta">{l.words.length} сл · {l.exercises.length} вп</span>
                      {data.lessons.some((x) => x.id === l.id) && <span className="import-update-tag">оновлення</span>}
                    </div>
                  ))}
                </div>
                <Button onClick={confirmImport}>Імпортувати {importState.lessons.length} уроків</Button>
              </>
            ) : (
              <p>Не вдалося розпізнати жодного урока.</p>
            )}
            <Button variant="ghost" onClick={() => setImportState({ phase: "idle" })}>Скасувати</Button>
          </Card>
        </Modal>
      )}

      {/* Import done modal */}
      {importState.phase === "done" && (
        <Modal onClose={() => setImportState({ phase: "idle" })}>
          <Card className="modal-card">
            <div style={{ fontSize: "2.5rem" }}>✅</div>
            <h2>Імпорт завершено</h2>
            <p><strong>{importState.imported}</strong> нових · <strong>{importState.updated}</strong> оновлено</p>
            <Button onClick={() => setImportState({ phase: "idle" })}>Готово</Button>
          </Card>
        </Modal>
      )}

      {/* Delete confirm modal */}
      {deleteId && (
        <Modal onClose={() => setDeleteId(null)}>
          <Card className="modal-card">
            <Trash2 size={36} color="var(--red)" />
            <h2>Видалити урок?</h2>
            <p>«{toPlainText(data.lessons.find((l) => l.id === deleteId)?.title)}» — цю дію не можна скасувати.</p>
            <Button variant="danger" onClick={confirmDelete}>Видалити</Button>
            <Button variant="ghost" onClick={() => setDeleteId(null)}>Скасувати</Button>
          </Card>
        </Modal>
      )}
    </main>
  );
}

// ── BULK IMPORT SCREEN ───────────────────────────────────────────────────────
type BulkImportPhase =
  | { phase: "idle" }
  | { phase: "preview"; files: Array<{ name: string; lessons: Lesson[]; errors: string[] }> }
  | { phase: "importing"; done: number; total: number }
  | { phase: "done"; imported: number; skipped: number; errors: Array<{ id: string; error: string }> };

// ── COURSE DEPLOY ────────────────────────────────────────────────────────────
type CourseRun =
  | { phase: "idle" }
  | { phase: "running"; label: string; done: number; total: number }
  | { phase: "done"; deleted: number; lessons: number; backupId: string }
  | { phase: "error"; message: string };

/** Packed courses arrive hidden; whole levels are opened and closed for learners here. */
function CourseLevels({ app, plan, disabled, onChange }: { app: AppId; plan: CoursePlan; disabled: boolean; onChange: () => void }) {
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function publish(level: string, published: boolean) {
    setSaving(level); setError(null);
    try {
      await apiClient.courseStep(app, { step: "publish", level, published });
      await useAppStore.getState().refreshLessons();
      onChange();
    } catch (e) { setError((e as Error).message); }
    finally { setSaving(null); }
  }

  return (
    <>
      <table className="admin-apps-table">
        <thead><tr><th scope="col">Рівень</th><th scope="col">Уроків у курсі</th><th scope="col">Завантажено</th><th scope="col">Бачать учні</th><th scope="col"><span className="sr-only">Дія</span></th></tr></thead>
        <tbody>
          {Object.entries(plan.state).map(([level, { loaded, published }]) => (
            <tr key={level}>
              <th scope="row"><LevelPill level={level as UserLevel} /></th><td>{plan.levels[level]}</td><td>{loaded}</td><td>{published}</td>
              <td>
                <button type="button" className="chip chip--sm" disabled={disabled || saving !== null || loaded === 0} onClick={() => publish(level, published < loaded)}>
                  {saving === level ? "Зберігаємо…" : loaded > 0 && published === loaded ? "Приховати" : "Опублікувати"}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {error && <p className="error-text">{error}</p>}
    </>
  );
}

function CourseDeployCard() {
  // Fixed for the whole run: switching apps mid-deploy must not redirect the remaining steps.
  const [app] = useState(getAdminLessonApp);
  const [plan, setPlan] = useState<CoursePlan | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [run, setRun] = useState<CourseRun>({ phase: "idle" });

  const load = useCallback(() => {
    setLoadError(null);
    apiClient.getCoursePlan(app)
      .then((r) => setPlan(r.plan))
      .catch((e: Error) => setLoadError(e.message));
  }, [app]);
  useEffect(() => { load(); }, [load]);

  async function deploy(open = false) {
    setConfirming(false);
    try {
      if (app !== "sk" && plan && !plan.prepared) {
        setRun({ phase: "running", label: "Готуємо базу: зберігаємо копію користувачів…", done: 0, total: 0 });
        await apiClient.courseStep(app, { step: "prepare" });
      }
      setRun({ phase: "running", label: "Резервна копія поточних уроків…", done: 0, total: plan?.course ?? 0 });
      const backup = await apiClient.courseStep(app, { step: "backup" });
      let offset = 0;
      for (;;) {
        setRun({ phase: "running", label: "Завантаження уроків курсу…", done: offset, total: plan?.course ?? 0 });
        const r = await apiClient.courseStep(app, { step: "upsert", offset, limit: 40 });
        offset = r.next ?? offset;
        if (r.done || !r.written) break;
      }
      setRun({ phase: "running", label: "Прибираємо старі уроки…", done: offset, total: offset });
      const cleanup = await apiClient.courseStep(app, { step: "cleanup" });
      if (open) {
        const levels = Object.keys(plan?.levels ?? {});
        for (const [i, level] of levels.entries()) {
          setRun({ phase: "running", label: "Відкриваємо рівні учням…", done: i, total: levels.length });
          await apiClient.courseStep(app, { step: "publish", level, published: true });
        }
      }
      setRun({ phase: "done", deleted: cleanup.deleted ?? 0, lessons: cleanup.lessons ?? 0, backupId: backup.backupId ?? "" });
      await useAppStore.getState().refreshLessons().catch(() => undefined);
      load();
    } catch (e) {
      setRun({ phase: "error", message: (e as Error).message });
    }
  }

  const busy = run.phase === "running";
  return (
    <Card className="course-deploy-card">
      <h3 style={{ marginTop: 0 }}>Курс «{APPS[app].name}»</h3>
      {loadError && <p className="error-text">Не вдалося прочитати курс: {loadError} <button type="button" className="link-button" onClick={load}>Ще раз</button></p>}
      {!plan && !loadError && <p style={{ color: "var(--muted)" }}>Перевіряємо файли курсу…</p>}
      {plan && plan.course === 0 && <p>Уроків цього курсу ще немає в репозиторії.</p>}
      {plan && plan.course > 0 && (
        <>
          <p>
            У курсі <strong>{plan.course}</strong> уроків ({Object.entries(plan.levels).map(([l, n]) => `${l}: ${n}`).join(", ")}).
            Зараз у застосунку <strong>{plan.existing}</strong>.
          </p>
          <ul style={{ margin: "0 0 1rem", paddingLeft: "1.2rem" }}>
            <li>Нових уроків: <strong>{plan.toInsert}</strong>, оновиться: <strong>{plan.toUpdate}</strong></li>
            <li>Старих уроків, яких немає в курсі: <strong>{plan.toDelete}</strong> (спершу збережуться в резервну копію)</li>
            {plan.lastBackup && <li>Остання резервна копія: {new Date(plan.lastBackup.at).toLocaleString()} · {plan.lastBackup.lessons} уроків</li>}
          </ul>
          {app !== "sk" && <CourseLevels app={app} plan={plan} disabled={busy} onChange={load} />}
          {plan.toInsert === 0 && plan.toDelete === 0 && run.phase !== "done" && <p>✓ Курс уже розгорнуто.</p>}
          {(plan.toInsert > 0 || plan.toDelete > 0 || plan.toUpdate > 0) && (
            <Button disabled={busy} onClick={() => setConfirming(true)}>Розгорнути курс</Button>
          )}
        </>
      )}
      {run.phase === "running" && (
        <div style={{ marginTop: "1rem" }}>
          <p>{run.label} {run.total ? `${Math.min(run.done, run.total)} / ${run.total}` : ""}</p>
          <div className="admin-bar-wrap"><div className="admin-bar" style={{ width: `${run.total ? Math.round((Math.min(run.done, run.total) / run.total) * 100) : 0}%` }} /></div>
          <p style={{ color: "var(--muted)" }}>Не закривай сторінку до завершення.</p>
        </div>
      )}
      {run.phase === "done" && <p style={{ marginTop: "1rem" }}>✓ Готово: у застосунку {run.lessons} уроків, прибрано старих: {run.deleted}. Резервна копія: {run.backupId}.</p>}
      {run.phase === "error" && <p className="error-text" style={{ marginTop: "1rem" }}>Помилка: {run.message}. Можна натиснути «Розгорнути курс» ще раз — кроки безпечно повторюються.</p>}
      {confirming && plan && (
        <Modal label="Підтвердження розгортання курсу">
          <Card className="modal-card">
            <h2>Розгорнути курс «{APPS[app].name}»?</h2>
            <p>Буде завантажено {plan.course} уроків курсу. {plan.toDelete > 0 ? `${plan.toDelete} старих уроків буде видалено після резервної копії.` : ""}</p>
            <p>{app !== "sk" && !plan.prepared && "Спочатку збережемо копію користувачів і дозволимо одному email мати акаунт у кількох застосунках. "}{app !== "sk" && "Уроки можна одразу відкрити учням або завантажити прихованими. "}{app === "sk" && "Учні, які проходили старі уроки, почнуть новий курс з початку свого рівня. XP і серії залишаться, а старі уроки не забиратимуть безкоштовний ліміт."}</p>
            {app !== "sk" && <Button onClick={() => void deploy(true)}>Завантажити й відкрити учням</Button>}
            <Button variant={app === "sk" ? "primary" : "secondary"} onClick={() => void deploy()}>{app === "sk" ? "Так, розгорнути" : "Завантажити прихованими"}</Button>
            <Button variant="secondary" onClick={() => setConfirming(false)}>Скасувати</Button>
          </Card>
        </Modal>
      )}
    </Card>
  );
}

function ImportScreen() {
  const { data, bulkSetLessons } = useAdminData();
  const [state,    setState]   = useState<BulkImportPhase>({ phase: "idle" });
  const [mode,     setMode]    = useState<"skip" | "overwrite">("skip");
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const processFiles = useCallback((files: FileList | File[]) => {
    const arr = Array.from(files).filter((f) => f.name.endsWith(".json") || f.type === "application/json");
    if (!arr.length) return;

    const results: Array<{ name: string; lessons: Lesson[]; errors: string[] }> = [];
    let done = 0;

    for (const file of arr) {
      const reader = new FileReader();
      reader.onload = (e) => {
        const { lessons: parsed, errors } = parseImportJson(e.target?.result as string);
        results.push({ name: file.name, lessons: parsed, errors });
        done++;
        if (done === arr.length) {
          setState({ phase: "preview", files: results });
        }
      };
      reader.readAsText(file);
    }
  }, []);

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    processFiles(e.dataTransfer.files);
  }, [processFiles]);

  const allLessons = state.phase === "preview" ? state.files.flatMap((f) => f.lessons) : [];
  const allErrors  = state.phase === "preview" ? state.files.flatMap((f) => f.errors) : [];
  const totalCount = allLessons.length;

  async function runImport() {
    if (!allLessons.length) return;
    setState({ phase: "importing", done: 0, total: totalCount });

    // Update local store in one shot (no syncQueue mutations)
    bulkSetLessons(allLessons);

    // Server import in batches of 10
    const batchSize = 10;
    let imported = 0, skipped = 0;
    const errors: Array<{ id: string; error: string }> = [];

    for (let i = 0; i < allLessons.length; i += batchSize) {
      const batch = allLessons.slice(i, i + batchSize);
      try {
        const res = await apiClient.importLessons(batch, mode);
        imported += res.imported;
        skipped  += res.skipped;
        errors.push(...res.errors);
      } catch {
        for (const l of batch) errors.push({ id: l.id, error: "Помилка мережі" });
      }
      setState({ phase: "importing", done: Math.min(i + batchSize, allLessons.length), total: totalCount });
    }

    setState({ phase: "done", imported, skipped, errors });
  }

  async function retryErrors() {
    if (state.phase !== "done" || !state.errors.length) return;
    const failedIds = new Set(state.errors.map((e) => e.id));
    const retryLessons = allLessons.filter((l) => failedIds.has(l.id));
    if (!retryLessons.length) return;
    setState({ phase: "importing", done: 0, total: retryLessons.length });
    let imported = 0, skipped = 0;
    const errors: Array<{ id: string; error: string }> = [];
    for (let i = 0; i < retryLessons.length; i += 10) {
      const batch = retryLessons.slice(i, i + 10);
      try {
        const res = await apiClient.importLessons(batch, "overwrite");
        imported += res.imported; skipped += res.skipped; errors.push(...res.errors);
      } catch {
        for (const l of batch) errors.push({ id: l.id, error: "Помилка мережі" });
      }
      setState({ phase: "importing", done: Math.min(i + 10, retryLessons.length), total: retryLessons.length });
    }
    setState({ phase: "done", imported, skipped, errors });
  }

  return (
    <main className="page-content">
      <PageHeader title="Масовий імпорт уроків" subtitle="JSON, до 100 уроків за раз" />

      <CourseDeployCard />

      {/* Mode selector */}
      <div className="import-mode-row">
        <span className="import-mode-label">Дублікати:</span>
        <button type="button" className={`chip chip--sm ${mode === "skip" ? "active" : ""}`} onClick={() => setMode("skip")}>
          Пропустити
        </button>
        <button type="button" className={`chip chip--sm ${mode === "overwrite" ? "active" : ""}`} onClick={() => setMode("overwrite")}>
          Перезаписати
        </button>
      </div>

      {/* Drop zone */}
      {(state.phase === "idle" || state.phase === "preview") && (
        <div
          className={`import-dropzone ${dragging ? "dragging" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          onClick={() => fileRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => e.key === "Enter" && fileRef.current?.click()}
        >
          <FileJson size={36} className="import-dropzone-icon" />
          <strong>Перетягни JSON-файли сюди</strong>
          <span>або натисни, щоб вибрати · підтримуються кілька файлів</span>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            multiple
            style={{ display: "none" }}
            onChange={(e) => { if (e.target.files) { processFiles(e.target.files); e.target.value = ""; } }}
          />
        </div>
      )}

      {/* Preview */}
      {state.phase === "preview" && (
        <>
          {allErrors.length > 0 && (
            <div className="import-errors">
              <AlertCircle size={15} />
              <div>{allErrors.map((e, i) => <p key={i}>{e}</p>)}</div>
            </div>
          )}

          {allLessons.length > 0 && (
            <>
              <p className="import-summary">
                <strong>{allLessons.length}</strong> уроків з <strong>{state.files.length}</strong> {state.files.length === 1 ? "файлу" : "файлів"} · режим: <strong>{mode === "skip" ? "пропустити дублікати" : "перезаписати"}</strong>
              </p>
              <div className="import-table-wrap">
                <table className="import-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Назва</th>
                      <th>Рівень</th>
                      <th>Тема</th>
                      <th>Слова</th>
                      <th>Вправи</th>
                      <th>Статус</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allLessons.map((l) => {
                      const isExisting = data.lessons.some((x) => x.id === l.id);
                      return (
                        <tr key={l.id}>
                          <td><code className="import-id">{l.id}</code></td>
                          <td>{toPlainText(l.title)}</td>
                          <td><LevelPill level={l.level} /></td>
                          <td>{toPlainText(l.topic) || "—"}</td>
                          <td>{l.words.length}</td>
                          <td>{l.exercises.length}</td>
                          <td>
                            {isExisting
                              ? <span className="import-tag import-tag--update">оновлення</span>
                              : <span className="import-tag import-tag--new">новий</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="import-actions">
                <Button onClick={runImport} disabled={allLessons.length === 0}>
                  <Upload size={15} /> Імпортувати {allLessons.length} уроків
                </Button>
                <Button variant="ghost" onClick={() => setState({ phase: "idle" })}>
                  <X size={15} /> Скасувати
                </Button>
              </div>
            </>
          )}

          {allLessons.length === 0 && allErrors.length > 0 && (
            <Button variant="ghost" onClick={() => setState({ phase: "idle" })}>Почати знову</Button>
          )}
        </>
      )}

      {/* Progress */}
      {state.phase === "importing" && (
        <div className="import-progress-wrap">
          <div className="import-progress-label">
            Імпорт… {state.done} / {state.total}
          </div>
          <div className="import-progress-bar">
            <div className="import-progress-fill" style={{ width: `${state.total > 0 ? Math.round((state.done / state.total) * 100) : 0}%` }} />
          </div>
        </div>
      )}

      {/* Done */}
      {state.phase === "done" && (
        <div className="import-result">
          <div className="import-result-header">
            <CheckCircle2 size={28} color="var(--success)" />
            <h3>Імпорт завершено</h3>
          </div>
          <div className="import-result-stats">
            <div className="import-result-stat">
              <strong>{state.imported}</strong>
              <span>Додано</span>
            </div>
            <div className="import-result-stat">
              <strong>{state.skipped}</strong>
              <span>Пропущено</span>
            </div>
            <div className="import-result-stat import-result-stat--error">
              <strong>{state.errors.length}</strong>
              <span>Помилок</span>
            </div>
          </div>

          {state.errors.length > 0 && (
            <>
              <div className="import-errors" style={{ marginTop: 12 }}>
                <AlertCircle size={15} />
                <div>
                  {state.errors.map((e) => <p key={e.id}><code>{e.id}</code>: {e.error}</p>)}
                </div>
              </div>
              <Button variant="secondary" onClick={retryErrors}>
                <RefreshCw size={14} /> Повторити помилки ({state.errors.length})
              </Button>
            </>
          )}

          <Button variant="ghost" onClick={() => setState({ phase: "idle" })}>
            Новий імпорт
          </Button>
        </div>
      )}
    </main>
  );
}

// ── USERS SCREEN ─────────────────────────────────────────────────────────────
function UsersScreen() {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<UserRole | "all">("all");
  const requestSequence = useRef(0);
  const [users, setUsers] = useState<AdminServerUser[]>([]);
  const [subFilter, setSubFilter] = useState("all");
  const [activityFilter, setActivityFilter] = useState("all");
  const [progressFilter, setProgressFilter] = useState("all");
  const [page, setPage] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  function fetchUsers() {
    const sequence = ++requestSequence.current;
    setLoading(true);
    setError(null);
    apiClient.getAdminUsers({ search, role: roleFilter, sub: subFilter, activity: activityFilter, progress: progressFilter, offset: page * 100, limit: 100 })
      .then((d) => { if (sequence === requestSequence.current) { setUsers(d.users); setTotal(d.total); setError(null); } })
      .catch(() => { if (sequence === requestSequence.current) { setUsers([]); setTotal(0); setError("Не вдалося завантажити користувачів."); } })
      .finally(() => { if (sequence === requestSequence.current) setLoading(false); });
  }

  useEffect(() => { fetchUsers(); }, [search, roleFilter, subFilter, activityFilter, progressFilter, page]); // eslint-disable-line react-hooks/exhaustive-deps

  async function exportCSV(extra: Record<string, string> = {}) {
    setExporting(true); setError(null);
    try { await apiClient.exportAdminUsers({ search, role: roleFilter, sub: subFilter, activity: activityFilter, progress: progressFilter, ...extra }); }
    catch (e) { setError((e as Error).message); }
    finally { setExporting(false); }
  }
  async function patchUser(id: string, patch: Parameters<typeof apiClient.directAdminUpdateUser>[1]) {
    setError(null);
    try {
      await apiClient.directAdminUpdateUser(id, patch);
    } catch {
      setError("Не вдалося оновити користувача.");
      return;
    }
    fetchUsers();
  }

  function cycleRole(current: string): UserRole {
    const roles: UserRole[] = ["student", "teacher", "admin"];
    return roles[(roles.indexOf(current as UserRole) + 1) % roles.length];
  }

  return (
    <main className="page-content">
      <PageHeader title="Користувачі" subtitle={`${useScopeName()} · ${loading ? "…" : error ? "Помилка завантаження" : `${total} акаунтів`}`} />
      <div className="admin-toolbar">
        <div className="admin-search-box">
          <Search size={15} />
          <input placeholder="Пошук за ім'ям або email…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} />
        </div>
        <div className="admin-toolbar-right">
          <Button variant="secondary" disabled={exporting} onClick={() => exportCSV()}>
            <Download size={15} /> Експорт усього списку CSV
          </Button>
          <Button variant="secondary" disabled={exporting} onClick={() => exportCSV({ search: "", role: "all", sub: "all", activity: "inactive", progress: "all" })}>Усі неактивні · CSV</Button>
          <Button variant="secondary" disabled={exporting} onClick={() => exportCSV({ search: "", role: "all", sub: "all", activity: "inactive", progress: "all", marketing: "consented" })}>Неактивні зі згодою · CSV</Button>
        </div>
      </div>
      <p>Неактивні: без активності щонайменше 7 днів. Для розсилки використовуйте список зі згодою.</p>
      <div className="filter-row" style={{ marginBottom: 12 }}>
        {(["all", "student", "teacher", "admin"] as const).map((r) => (
          <button key={r} type="button" className={`chip chip--sm ${roleFilter === r ? "active" : ""}`}
            onClick={() => { setRoleFilter(r); setPage(0); }}>
            {r === "all" ? "Всі" : r}
          </button>
        ))}
      </div>

      <div className="filter-row">
        <label>Підписка <select value={subFilter} onChange={e => { setSubFilter(e.target.value); setPage(0); }}>{["all", "free", "trial", "plus", "past_due", "expired", "cancelled"].map(v => <option key={v} value={v}>{v === "all" ? "Усі" : v}</option>)}</select></label>
        <label>Активність <select value={activityFilter} onChange={e => { setActivityFilter(e.target.value); setPage(0); }}><option value="all">Усі</option><option value="active">Активні за 7 днів</option><option value="inactive">Неактивні 7+ днів</option></select></label>
        <label>Прогрес <select value={progressFilter} onChange={e => { setProgressFilter(e.target.value); setPage(0); }}><option value="all">Усі</option><option value="none">0 уроків</option><option value="started">1–9 уроків</option><option value="ten_plus">10+ уроків</option></select></label>
      </div>
      {loading && <p style={{ color: "var(--muted)" }}>Завантаження…</p>}
      {error && (
        <Card className="form-stack">
          <p className="error-text">{error}</p>
          <Button variant="secondary" onClick={fetchUsers}>Повторити</Button>
        </Card>
      )}
      <div className="admin-user-list">
        {users.map((u) => (
          <div key={u.id} className="admin-user-row" onClick={() => navigate(`/admin/users/${u.id}`)} role="button" tabIndex={0}
            onKeyDown={(e) => e.key === "Enter" && navigate(`/admin/users/${u.id}`)}>
            <div className="admin-user-avatar">{u.avatar || u.name.slice(0, 2).toUpperCase()}</div>
            <div className="admin-user-info">
              <strong>{u.name}</strong>
              <span>{u.email}</span>
            </div>
            <div className="admin-user-badges">
              <AppBadge app={u.app} />
              <span className={`admin-role-badge role-${u.role}`}>{u.role}</span>
              {u.subscriptionStatus === "plus" && <Crown size={14} color="var(--yellow-dark)" />}
              {u.subscriptionStatus === "trial" && <span className="sub-badge sub-badge--trial">trial</span>}
              {u.billingProvider === "app_store" && <span className="admin-role-badge" title="Оплата через App Store">App Store</span>}
              {u.isBlocked && <span className="admin-blocked-badge">заблок.</span>}
            </div>
            <div className="admin-user-stats">
              <span>{u.xpTotal} XP</span>
              <span>{u.completedCount} уроків · {Math.floor(u.activeSeconds / 60)} хв · {u.sessionCount} сеансів</span>
            </div>
            <div className="admin-user-actions" onClick={(e) => e.stopPropagation()}>
              <button type="button" className="chip chip--sm"
                onClick={() => patchUser(u.id, { role: cycleRole(u.role) })}
                title="Змінити роль">
                {u.role}
              </button>
              <button type="button" className={`chip chip--sm ${u.subscriptionStatus === "plus" ? "active" : ""}`}
                disabled={u.billingProvider === "app_store"}
                onClick={() => patchUser(u.id, { subscriptionStatus: u.subscriptionStatus === "plus" ? "free" : "plus" })}
                title={u.billingProvider === "app_store" ? "Підпискою керує App Store" : "Перемкнути Plus"}>
                <Crown size={12} /> Plus
              </button>
              <button type="button" className={`chip chip--sm ${u.isBlocked ? "active" : ""}`}
                onClick={() => patchUser(u.id, { isBlocked: !u.isBlocked })}
                title="Блокування">
                {u.isBlocked ? "Розблок." : "Блок."}
              </button>
            </div>
          </div>
        ))}
      </div>
      <div className="filter-row"><Button variant="secondary" disabled={page === 0 || loading} onClick={() => setPage(p => p - 1)}>Назад</Button><span>{page * 100 + (users.length ? 1 : 0)}–{page * 100 + users.length} із {total}</span><Button variant="secondary" disabled={(page + 1) * 100 >= total || loading} onClick={() => setPage(p => p + 1)}>Далі</Button></div>
    </main>
  );
}

// ── USER DETAIL ──────────────────────────────────────────────────────────────
function UserDetail() {
  const { userId } = useParams();
  const { data, loginAsUser } = useAdminData();
  const navigate = useNavigate();

  type ServerUser = Awaited<ReturnType<typeof apiClient.getAdminUser>>;
  const [detail, setDetail] = useState<ServerUser | null>(null);
  const [loading, setLoading] = useState(true);

  function fetchDetail() {
    if (!userId) return;
    setLoading(true);
    apiClient.getAdminUser(userId)
      .then(setDetail)
      .catch(() => setDetail(null))
      .finally(() => setLoading(false));
  }

  useEffect(() => { fetchDetail(); }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function patchUser(patch: Parameters<typeof apiClient.directAdminUpdateUser>[1]) {
    if (!userId) return;
    await apiClient.directAdminUpdateUser(userId, patch).catch(() => undefined);
    fetchDetail();
  }

  if (loading) return (
    <main className="page-content">
      <PageHeader title="…" action={<button type="button" className="back-btn" onClick={() => navigate("/admin/users")}>←</button>} />
    </main>
  );

  if (!detail) return (
    <main className="page-content">
      <PageHeader title="Користувач не знайдений" action={<button type="button" className="back-btn" onClick={() => navigate("/admin/users")}>←</button>} />
    </main>
  );

  const { user: u, progress: p } = detail;

  // Lesson completion rate vs published lessons at user's level
  const totalLessons = data.lessons.filter((l) => l.isPublished && l.level === u.level).length;
  const levelCompleted = data.lessons.filter(l => l.isPublished && l.level === u.level && p.completedLessons.includes(l.id)).length;
  const completionPct = totalLessons > 0 ? Math.round((levelCompleted / totalLessons) * 100) : 0;

  // Most mistakes by lesson
  const mistakesByLesson: Record<string, number> = {};
  for (const m of p.mistakes as Array<{ lessonId?: string }>) {
    if (m.lessonId) mistakesByLesson[m.lessonId] = (mistakesByLesson[m.lessonId] ?? 0) + 1;
  }
  const topMistakeLessons = Object.entries(mistakesByLesson)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 3)
    .map(([lessonId, count]) => ({ title: toPlainText(data.lessons.find((l) => l.id === lessonId)?.title) || lessonId, count }));

  // XP last 7 days
  const today = new Date();
  const last7 = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(today);
    d.setDate(d.getDate() - (6 - i));
    const key = d.toISOString().slice(0, 10);
    return { day: key.slice(5), xp: (p.xpDailyHistory as Record<string, number>)?.[key] ?? 0 };
  });
  const maxXp = Math.max(...last7.map((d) => d.xp), 1);

  return (
    <main className="page-content">
      <PageHeader
        title={u.name}
        subtitle={u.email}
        action={<button type="button" className="back-btn" onClick={() => navigate("/admin/users")}>←</button>}
      />

      {/* Key metrics */}
      <div className="admin-stats-grid">
        <Card className="admin-stat-card"><strong>{p.xpTotal}</strong><span>XP всього</span></Card>
        <Card className="admin-stat-card"><strong>{p.streakDays}🔥</strong><span>Серія</span></Card>
        <Card className="admin-stat-card"><strong>{p.completedLessons.length}</strong><span>Уроків</span></Card>
        <Card className="admin-stat-card"><strong>{completionPct}%</strong><span>Прогрес рівня</span></Card>
        <Card className="admin-stat-card"><strong>{p.xpWeekly}</strong><span>XP цього тижня</span></Card>
        <Card className="admin-stat-card"><strong>{(p.mistakes as unknown[]).length}</strong><span>Помилок</span></Card>
      </div>

      <h3 className="admin-section-title">Активність у застосунку</h3>
      <Card>
        <p>Активний час: {Math.floor(detail.activity.activeSeconds / 60)} хв {detail.activity.activeSeconds % 60} с · Сеансів: {detail.activity.sessionCount} · Відвідувань: {detail.activity.visits}</p>
        <p>Остання активність: {detail.activity.lastActiveAt ? new Date(detail.activity.lastActiveAt).toLocaleString("uk-UA") : "Ще не зафіксована"}</p>
        <p>Новий сеанс після 5 хв бездіяльності. Час без взаємодії понад 60 с та приховані вкладки не враховуються. Дані збираються після оновлення застосунку.</p>
        {detail.activity.sessions.map(s => <div key={s.id} className="admin-detail-row"><span>{new Date(s.started_at).toLocaleString("uk-UA")} · {s.ended_at ? "завершено" : "відкритий"}</span><strong>{Math.floor(s.active_seconds / 60)} хв {s.active_seconds % 60} с · {s.visits} відвід.</strong></div>)}
      </Card>
      {/* XP bar chart — last 7 days */}
      <h3 className="admin-section-title">XP за останні 7 днів</h3>
      <Card>
        <div className="user-xp-chart">
          {last7.map(({ day, xp }) => (
            <div key={day} className="user-xp-col">
              <span className="user-xp-val">{xp > 0 ? xp : ""}</span>
              <div className="user-xp-bar-wrap">
                <div className="user-xp-bar" style={{ height: `${Math.round((xp / maxXp) * 100)}%` }} />
              </div>
              <span className="user-xp-day">{day}</span>
            </div>
          ))}
        </div>
      </Card>

      {/* Profile info */}
      <h3 className="admin-section-title">Профіль</h3>
      <Card>
        <div className="admin-detail-row"><span>Застосунок</span><strong>{APPS[u.app ?? "sk"].name}</strong></div>
        <div className="admin-detail-row"><span>Роль</span><strong>{u.role}</strong></div>
        <div className="admin-detail-row"><span>Рівень</span><LevelPill level={u.level as UserLevel} /></div>
        <div className="admin-detail-row"><span>Підписка</span><strong>{u.subscriptionStatus}{u.billingProvider === "app_store" ? " · App Store" : u.billingProvider === "stripe" ? " · Stripe" : ""}</strong></div>
        <div className="admin-detail-row"><span>Країна</span><strong>{u.country || "—"}</strong></div>
        <div className="admin-detail-row"><span>Реєстрація</span><strong>{new Date(u.createdAt).toLocaleDateString("uk-UA")}</strong></div>
        <div className="admin-detail-row"><span>Остання активність</span><strong>{u.lastActiveAt ? new Date(u.lastActiveAt).toLocaleDateString("uk-UA") : "—"}</strong></div>
        <div className="admin-detail-row"><span>Заблокований</span><strong>{u.isBlocked ? "Так" : "Ні"}</strong></div>
        <div className="admin-detail-row"><span>Остання практика</span><strong>{p.lastPracticeDate || "—"}</strong></div>
      </Card>

      {/* Top mistake lessons */}
      {topMistakeLessons.length > 0 && (
        <>
          <h3 className="admin-section-title">Найбільше помилок</h3>
          <Card>
            {topMistakeLessons.map(({ title, count }) => (
              <div key={title} className="admin-detail-row">
                <span>{title}</span>
                <strong style={{ color: "var(--red)" }}>{count}×</strong>
              </div>
            ))}
          </Card>
        </>
      )}

      {/* Actions */}
      <h3 className="admin-section-title">Керування</h3>
      <div className="admin-detail-actions">
        <Button variant="secondary" onClick={async () => {
          const opened = await loginAsUser(u.id);
          if (opened) navigate("/app/path");
        }}>
          <UserRound size={15} /> Переглянути як {u.name}
        </Button>
        <Button variant="secondary" onClick={() => patchUser({ role: u.role === "student" ? "teacher" : "student" })}>
          Роль → {u.role === "student" ? "teacher" : "student"}
        </Button>
        <Button variant="secondary" disabled={u.billingProvider === "app_store"} title={u.billingProvider === "app_store" ? "Підпискою керує App Store" : undefined}
          onClick={() => patchUser({ subscriptionStatus: u.subscriptionStatus === "plus" ? "free" : "plus" })}>
          <Crown size={15} /> {u.subscriptionStatus === "plus" ? "Скасувати Plus" : "Видати Plus"}
        </Button>
        <Button variant={u.isBlocked ? "secondary" : "danger"} onClick={() => patchUser({ isBlocked: !u.isBlocked })}>
          {u.isBlocked ? "Розблокувати" : "Заблокувати"}
        </Button>
      </div>
    </main>
  );
}

// ── SUBSCRIPTIONS ────────────────────────────────────────────────────────────
function Subscriptions() {
  const [search, setSearch] = useState("");
  const [allUsers, setAllUsers] = useState<AdminServerUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const SUB_ORDER = ["plus", "trial", "free", "expired", "cancelled"];

  function fetchUsers() {
    setLoading(true);
    setError(null);
    apiClient.getAdminUsers({ limit: 500 })
      .then((d) => { setAllUsers(d.users); setError(null); })
      .catch(() => { setAllUsers([]); setError("Не вдалося завантажити підписки."); })
      .finally(() => setLoading(false));
  }

  useEffect(() => { fetchUsers(); }, []);

  async function patchUser(id: string, patch: Parameters<typeof apiClient.directAdminUpdateUser>[1]) {
    setError(null);
    try {
      await apiClient.directAdminUpdateUser(id, patch);
    } catch {
      setError("Не вдалося оновити підписку.");
      return;
    }
    fetchUsers();
  }

  const users = allUsers
    .filter((u) => !search || u.name.toLowerCase().includes(search.toLowerCase()) || u.email.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => SUB_ORDER.indexOf(a.subscriptionStatus) - SUB_ORDER.indexOf(b.subscriptionStatus));

  const counts = { plus: 0, trial: 0, free: 0, other: 0 };
  for (const u of allUsers) {
    if (u.subscriptionStatus === "plus") counts.plus++;
    else if (u.subscriptionStatus === "trial") counts.trial++;
    else if (u.subscriptionStatus === "free") counts.free++;
    else counts.other++;
  }

  return (
    <main className="page-content">
      <PageHeader title="Підписки" subtitle={useScopeName()} />
      <div className="admin-stats-grid">
        <Card className="admin-stat-card"><Crown size={20} color="var(--yellow-dark)" /><strong>{loading ? "…" : counts.plus}</strong><span>Plus</span></Card>
        <Card className="admin-stat-card"><strong>{loading ? "…" : counts.trial}</strong><span>Пробний</span></Card>
        <Card className="admin-stat-card"><strong>{loading ? "…" : counts.free}</strong><span>Безкоштовний</span></Card>
        <Card className="admin-stat-card"><strong>{loading ? "…" : counts.other}</strong><span>Інші</span></Card>
      </div>
      <div className="admin-toolbar">
        <div className="admin-search-box">
          <Search size={15} /><input placeholder="Пошук…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>
      {error && (
        <Card className="form-stack">
          <p className="error-text">{error}</p>
          <Button variant="secondary" onClick={fetchUsers}>Повторити</Button>
        </Card>
      )}
      <div className="admin-user-list">
        {users.map((u) => (
          <div key={u.id} className="admin-user-row">
            <div className="admin-user-avatar">{u.avatar || u.name.slice(0, 2).toUpperCase()}</div>
            <div className="admin-user-info"><strong>{u.name}</strong><span>{u.email}</span></div>
            <AppBadge app={u.app} />
            <span className={`sub-badge sub-badge--${u.subscriptionStatus}`}>{u.subscriptionStatus}</span>
            {u.billingProvider === "app_store"
              ? <span className="admin-role-badge" title="Підпискою керує App Store">App Store</span>
              : <Button variant="secondary" onClick={() => patchUser(u.id, { subscriptionStatus: u.subscriptionStatus === "plus" ? "free" : "plus" })}>
                  {u.subscriptionStatus === "plus" ? "Скасувати" : "Дати Plus"}
                </Button>}
          </div>
        ))}
      </div>
    </main>
  );
}

// ── STATS ────────────────────────────────────────────────────────────────────
interface AdminStats {
  summary: { totalUsers: number; active24h: number; active7d: number; plusUsers: number; avgXP: number; avgStreak: number };
  levels: Record<string, number>;
  dailyRegistrations: Array<{ date: string; count: number }>;
  mistakeHeatmap: Record<string, { total: number; exercises: Record<string, number> }>;
  retention: Record<string, { total: number; d1: number; d7: number; d30: number }>;
  funnel?: {
    since: string;
    steps: Array<{ key: string; label: string; count: number }>;
    lessonDropoff: Array<{ lessonId: string; started: number; completed: number }>;
  };
}

function Stats() {
  const scopeName = useScopeName();
  const { data } = useAdminData();
  const [stats,   setStats]   = useState<AdminStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState(false);

  useEffect(() => {
    apiClient.getAdminStats()
      .then((d) => setStats(d as unknown as AdminStats))
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <main className="page-content"><PageHeader title="Статистика" /><p style={{ color: "var(--muted)" }}>Завантаження…</p></main>;
  if (error || !stats) return <main className="page-content"><PageHeader title="Статистика" /><p style={{ color: "var(--red)" }}>Не вдалося завантажити дані з сервера.</p></main>;

  const { summary, levels, dailyRegistrations, mistakeHeatmap, retention, funnel } = stats;
  const funnelTop = funnel?.steps[0]?.count || 0;

  return (
    <main className="page-content">
      <PageHeader title="Статистика 2.0" subtitle={scopeName} />
      
      {/* Key Metrics */}
      <div className="admin-stats-grid">
        <Card className="admin-stat-card"><strong>{summary.totalUsers}</strong><span>Всього</span></Card>
        <Card className="admin-stat-card"><strong>{summary.active24h}</strong><span>Активні (24г)</span></Card>
        <Card className="admin-stat-card"><strong>{summary.active7d}</strong><span>Активні (7д)</span></Card>
        <Card className="admin-stat-card"><strong>{summary.plusUsers}</strong><span>Plus</span></Card>
        <Card className="admin-stat-card"><strong>{summary.avgXP}</strong><span>Сер. XP</span></Card>
        <Card className="admin-stat-card"><strong>{summary.avgStreak}</strong><span>Сер. серія</span></Card>
      </div>

      {/* Activation funnel */}
      {funnel && (
        <>
          <h3 className="admin-section-title">Воронка активації (нові учні за 30 днів)</h3>
          <Card>
            {funnel.steps.map((step, i) => {
              const prev = i > 0 ? funnel.steps[i - 1].count : step.count;
              const share = funnelTop ? Math.round((step.count / funnelTop) * 100) : 0;
              const fromPrev = prev ? Math.round((step.count / prev) * 100) : 0;
              return (
                <div key={step.key} className="admin-detail-row">
                  <span style={{ minWidth: "12rem" }}>{step.label}</span>
                  <div className="admin-bar-wrap">
                    <div className="admin-bar" style={{ width: `${share}%` }} />
                  </div>
                  <strong>{step.count}</strong>
                  <span style={{ color: "var(--muted)", minWidth: "4.5rem", textAlign: "right" }}>{i === 0 ? "100%" : `${fromPrev}% ↓`}</span>
                </div>
              );
            })}
          </Card>
          {funnel.lessonDropoff.length > 0 && (
            <>
              <h3 className="admin-section-title">Де кидають уроки (почали, але не завершили)</h3>
              <Card>
                {funnel.lessonDropoff.map((row) => {
                  const lesson = data.lessons.find((l) => l.id === row.lessonId);
                  return (
                    <div key={row.lessonId} className="admin-detail-row">
                      <span>{lesson ? `${toPlainText(lesson.title) || row.lessonId} · ${lesson.level}` : `${row.lessonId} (видалений урок)`}</span>
                      <strong>{row.completed}/{row.started}</strong>
                      <span style={{ color: "var(--muted)" }}>кинули {row.started - row.completed}</span>
                    </div>
                  );
                })}
              </Card>
            </>
          )}
        </>
      )}

      {/* Retention Cohorts */}
      <h3 className="admin-section-title">Retention (когорти за місяцем)</h3>
      <Card className="admin-table-card">
        <table className="admin-retention-table">
          <thead>
            <tr>
              <th>Місяць</th>
              <th>Юзерів</th>
              <th>D1</th>
              <th>D7</th>
              <th>D30</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(retention).reverse().map(([month, row]) => (
              <tr key={month}>
                <td><strong>{month}</strong></td>
                <td>{row.total}</td>
                <td className={getRetentionClass(row.d1 / row.total)}>{Math.round((row.d1 / row.total) * 100)}%</td>
                <td className={getRetentionClass(row.d7 / row.total)}>{Math.round((row.d7 / row.total) * 100)}%</td>
                <td className={getRetentionClass(row.d30 / row.total)}>{Math.round((row.d30 / row.total) * 100)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {/* Mistake Heatmap */}
      <h3 className="admin-section-title">Карта помилок (найскладніші уроки)</h3>
      <div className="admin-heatmap">
        {Object.entries(mistakeHeatmap).map(([lid, info]) => {
          const lesson = data.lessons.find((l) => l.id === lid);
          return (
            <Card key={lid} className="heatmap-card">
              <div className="heatmap-header">
                <strong>{lesson ? toPlainText(lesson.title) || lid : `${lid} (видалений урок)`}</strong>
                <span className="heatmap-total">{info.total} помилок</span>
              </div>
              <div className="heatmap-bar-stack">
                {Object.entries(info.exercises).slice(0, 5).map(([eid, count]) => (
                  <div key={eid} className="heatmap-bar-wrap" title={`Вправа ${eid}: ${count} помилок`}>
                    <div 
                      className="heatmap-bar" 
                      style={{ height: `${Math.min(100, (count / info.total) * 300)}%` }} 
                    />
                  </div>
                ))}
              </div>
              <span className="heatmap-meta">{toPlainText(lesson?.topic)} · {lesson?.level}</span>
            </Card>
          );
        })}
      </div>

      <div className="admin-stats-columns">
        <div className="stats-col">
          <h3 className="admin-section-title">За рівнями</h3>
          <Card>
            {LEVEL_ORDER.map((lvl) => (
              <div key={lvl} className="admin-detail-row">
                <LevelPill level={lvl as UserLevel} />
                <div className="admin-bar-wrap">
                  <div className="admin-bar" style={{ width: `${Math.round(((levels[lvl] || 0) / (summary.totalUsers || 1)) * 100)}%` }} />
                </div>
                <span>{levels[lvl] || 0}</span>
              </div>
            ))}
          </Card>
        </div>
        <div className="stats-col">
          <h3 className="admin-section-title">Реєстрації за тиждень</h3>
          <Card>
            {dailyRegistrations.map((row) => (
              <div key={row.date} className="admin-detail-row">
                <span>{row.date}</span>
                <strong>+{row.count}</strong>
              </div>
            ))}
          </Card>
        </div>
      </div>
    </main>
  );
}

function getRetentionClass(rate: number): string {
  if (rate >= 0.4) return "retention-high";
  if (rate >= 0.2) return "retention-mid";
  return "retention-low";
}

// ── ERRORS ───────────────────────────────────────────────────────────────────
type JsError = { id: string; userId: string | null; message: string; stack: string | null; url: string | null; createdAt: string };

function Errors() {
  const { data } = useAdminData();
  const [jsErrors, setJsErrors] = useState<JsError[]>([]);
  const [jsTotal, setJsTotal] = useState(0);
  const [jsLoading, setJsLoading] = useState(true);
  const [jsError, setJsError] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  useEffect(() => {
    apiClient.getAdminErrors(50)
      .then((r) => { setJsErrors(r.errors); setJsTotal(r.total); setJsError(false); })
      .catch(() => setJsError(true))
      .finally(() => setJsLoading(false));
  }, []);

  const mistakes = Object.values(data.progress).flatMap((p) => p.mistakes)
    .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""))
    .slice(0, 100);
  const byExercise: Record<string, { correct: string; wrongs: string[]; count: number }> = {};
  for (const m of mistakes) {
    if (!byExercise[m.exerciseId]) byExercise[m.exerciseId] = { correct: m.correctAnswer, wrongs: [], count: 0 };
    byExercise[m.exerciseId].wrongs.push(m.wrongAnswer);
    byExercise[m.exerciseId].count++;
  }
  const sortedMistakes = Object.entries(byExercise).sort(([, a], [, b]) => b.count - a.count);

  return (
    <main className="page-content">
      <PageHeader title="Помилки" subtitle={useScopeName()} />

      <p className="admin-section-title">Помилки застосунку {jsTotal > 0 && <span className="admin-role-badge">{jsTotal}</span>}</p>
      <Card>
        {jsLoading
          ? <p style={{ color: "var(--muted)", textAlign: "center", padding: "12px 0" }}>Завантаження…</p>
          : jsError
            ? <p className="error-text" style={{ textAlign: "center", padding: "12px 0" }}>Не вдалося завантажити JS-помилки.</p>
            : jsErrors.length === 0
              ? <p style={{ color: "var(--muted)", textAlign: "center", padding: "12px 0" }}>JS-помилок немає</p>
              : jsErrors.map((e) => (
                <div key={e.id} className="js-error-row" onClick={() => setExpanded(expanded === e.id ? null : e.id)}>
                  <div className="js-error-main">
                    <code className="js-error-msg">{e.message}</code>
                    <span className="js-error-meta">
                      {e.url ? new URL(e.url).pathname : "—"}
                      {" · "}
                      {new Date(e.createdAt).toLocaleString("uk-UA", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </div>
                  {expanded === e.id && e.stack && (
                    <pre className="js-error-stack">{e.stack.slice(0, 800)}</pre>
                  )}
                </div>
                ))
        }
      </Card>

      <p className="admin-section-title">Часті помилки у вправах</p>
      {sortedMistakes.length === 0
        ? <Card><p style={{ color: "var(--muted)", textAlign: "center" }}>Помилок ще немає</p></Card>
        : <Card>
            {sortedMistakes.slice(0, 30).map(([id, { correct, wrongs, count }]) => (
              <div key={id} className="admin-error-row">
                <span className="admin-error-count">{count}×</span>
                <div>
                  <strong>{correct}</strong>
                  <span> ← {[...new Set(wrongs)].slice(0, 3).join(", ")}</span>
                </div>
              </div>
            ))}
          </Card>
      }
    </main>
  );
}

// ── NOTIFY SCREEN ─────────────────────────────────────────────────────────────
type NotifyTarget = "students" | "plus" | "all" | "level";

function NotifyScreen() {
  const [title,   setTitle]   = useState("");
  const [body,    setBody]    = useState("");
  const [target,  setTarget]  = useState<NotifyTarget>("students");
  const [level,   setLevel]   = useState<UserLevel>("A1");
  const [sending, setSending] = useState(false);
  const [result,  setResult]  = useState<{ sent: number } | null>(null);
  const [error,   setError]   = useState("");

  // audience count is resolved server-side at send time

  const TEMPLATES = [
    { label: "🔥 Стрік",      title: "Не забудь про стрік!",       body: "Пройди урок сьогодні, щоб зберегти свою серію 🔥" },
    { label: "📚 Нові уроки", title: "З'явились нові уроки!",       body: "Перевір що нового у твоєму рівні 👀" },
    { label: "🏆 Тиждень",    title: "Підсумки тижня",              body: "Подивись скільки XP ти заробив цього тижня 🏆" },
    { label: "⭐ Plus",        title: "Спробуй Plus безкоштовно",   body: "Відкрий усі рівні й тренування та отримуй +50% XP 💜" },
  ];

  async function send() {
    if (!title.trim() || !body.trim()) { setError("Заповни заголовок і текст"); return; }
    setSending(true); setError(""); setResult(null);
    try {
      const targetStr = target === "level" ? `level:${level}` : target;
      const res = await apiClient.broadcastPush(title.trim(), body.trim(), targetStr);
      setResult({ sent: res.sent });
      setTitle(""); setBody("");
    } catch {
      setError("Помилка відправки. Перевір налаштування FCM на сервері.");
    } finally {
      setSending(false);
    }
  }

  return (
    <main className="page-content">
      <PageHeader title="Push-сповіщення" subtitle={`Отримають учні: ${useScopeName()}`} />

      <h3 className="admin-section-title">Шаблони</h3>
      <div className="notify-templates">
        {TEMPLATES.map((tpl) => (
          <button key={tpl.label} type="button" className="notify-template-btn"
            onClick={() => { setTitle(tpl.title); setBody(tpl.body); }}>
            {tpl.label}
          </button>
        ))}
      </div>

      <h3 className="admin-section-title">Повідомлення</h3>
      <Card className="form-stack">
        <Field label="Заголовок" value={title} onChange={(e) => setTitle(e.target.value)} />
        <div>
          <label style={{ fontSize: "0.82rem", fontWeight: 700, color: "var(--muted)", display: "block", marginBottom: 6 }}>Текст</label>
          <textarea className="notify-textarea" value={body} onChange={(e) => setBody(e.target.value)} placeholder="Текст повідомлення…" rows={3} />
        </div>
      </Card>

      <h3 className="admin-section-title">Аудиторія</h3>
      <Card>
        <div className="notify-target-row">
          {([
            ["students", "Всі студенти"],
            ["plus",     "Plus"],
            ["all",      "Всі"],
            ["level",    "За рівнем"],
          ] as [NotifyTarget, string][]).map(([val, label]) => (
            <button key={val} type="button" className={`chip chip--sm ${target === val ? "active" : ""}`} onClick={() => setTarget(val)}>
              {label}
            </button>
          ))}
        </div>
        {target === "level" && (
          <div className="filter-row" style={{ marginTop: 10 }}>
            {LEVEL_ORDER.map((lvl) => (
              <button key={lvl} type="button" className={`chip chip--sm ${level === lvl ? "active" : ""}`} onClick={() => setLevel(lvl)}>
                {lvl}
              </button>
            ))}
          </div>
        )}
        <div className="notify-audience-info">
          <UserRound size={14} />
          <span>Кількість отримувачів визначається на сервері</span>
        </div>
      </Card>

      {(title || body) && (
        <>
          <h3 className="admin-section-title">Попередній перегляд</h3>
          <div className="notify-preview">
            <div className="notify-preview-icon">🔔</div>
            <div>
              <strong>{title || "Заголовок…"}</strong>
              <p>{body || "Текст…"}</p>
            </div>
          </div>
        </>
      )}

      {error  && <p className="field-error" style={{ marginTop: 8 }}>{error}</p>}
      {result && <div className="notify-result-banner">✅ Відправлено на {result.sent} пристроїв</div>}

      <Button onClick={send} disabled={sending || !title.trim() || !body.trim()}>
        <Send size={15} /> {sending ? "Надсилаємо…" : "Надіслати"}
      </Button>
    </main>
  );
}
