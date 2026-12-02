import { CompanionNote, GuideCharacter } from "../../components/LearningCompanion";
import { LearningIcon } from '../../components/LearningIcons';
import { trackMeta } from "../../../shared/metaPixel";
import offerCopy from "../../../shared/offerCopy.json";
import { syncMetaBilling } from "../../services/metaConversions";
import { EmailPreferences } from "../../components/EmailPreferences";
import { useCallback, useEffect, useRef, useState, useMemo } from "react";
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AlertCircle, Bell, BookOpen, Camera, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Download, Flame, Layers, Link2, LogOut, Medal, MessageSquare, Play, RefreshCw, Search, Settings, Share2, ShoppingBag, Star, Trophy, Users, Volume2, Zap } from "lucide-react";
import { AppShell } from "../../components/AppShell";
import { Button, Card, EmptyState, Field, Modal, PageHeader, ProgressBar } from "../../components/ui";
import { PageSkeleton } from "../../components/Skeleton";
import { PWAInstallBanner } from "../../components/PWAInstallBanner";
import { apiClient } from "../../services/apiClient";
import { isNativeApp, openExternalUrl, PUBLIC_APP_ORIGIN } from "../../services/platform";
import { AppStoreOffer, AppStorePaywall, PlusIntro } from "../../components/AppStoreOffer";
import { WebPlusOffer } from "../../components/WebPlusOffer";
import { plusOfferSeen, safeNextPath } from "../../services/plusOffer";
import { ReminderPrime } from "../../components/ReminderPrime";
import { CrownIcon, UserAvatar } from "../../components/UserAvatar";
import { CrownShop } from "../../components/CrownShop";
import { DailyChest, LeagueRewardBanner } from "../../components/DailyChest";
import { rewardsCopy, rewardsLang } from "../../components/rewardsCopy";
import { streakMilestone } from "../../../shared/economy";
import { shouldPrimeReminders } from "../../services/reminderPrime";
import { manageAppStoreSubscription, maybeRequestAppReview } from "../../services/appStoreBilling";

import { leaderboardService } from "../../services/leaderboardService";
import { lessonService } from "../../services/lessonService";
import { practiceService, type PracticeExercise, type PracticeType } from "../../services/practiceService";
import { srService } from "../../services/spacedRepetitionService";
import { progressService } from "../../services/progressService";
import { vocabularyService, type VocabularyWord } from "../../services/vocabularyService";
import { selectCurrentUser, selectIsPlus, useAppStore } from "../../store/useAppStore";
import { setGuestLanguage, useT } from "../../i18n";
import { NativeNotificationSettings } from "../../components/NativeNotificationSettings";
import { nativeCopy } from "../../locales/native";
import type { AnswerRecord, Exercise, ExerciseType, LeaderboardEntry, Lesson, LocalizedText, Locale, TheoryScreen, UserLevel, UserSettings } from "../../types";
import { getDailyPhrases, getScenarioForGoal } from "../../data/scenarios";
import { downloadCertificate } from "../../services/certificateService";
import { generateShareCard, shareOrDownloadCard } from "../../services/shareService";
import { formatWeekTimer, secondsUntilWeekEnd, todayKey } from "../../utils/date";
import { requestFcmToken } from "../../services/fcmService";
import { accessService } from "../../services/accessService";
import { track } from "../../services/analytics";
import { resolveText, resolveWordExampleTranslation, resolveWordTranslation } from "../../utils/lessonLocale";
import { useLessonLocale } from "../../hooks/useLessonLocale";
import { formatCorrectAnswer, isLegacyCorrectOption } from "../../services/exerciseChecking";
import { soundService } from "../../services/soundService";
import { clearLessonDraft, LESSON_ATTEMPTS, loadLessonDraft, peekLessonDraft, saveLessonDraft } from "../../utils/lessonDraft";
import { OptionListExercise } from "./exercises/OptionListExercise";
import { TrueFalseExercise } from "./exercises/TrueFalseExercise";
import { BlankFillExercise } from "./exercises/BlankFillExercise";
import { MatchingExercise } from "./exercises/MatchingExercise";
import { CategorySortExercise } from "./exercises/CategorySortExercise";
import { SentenceBuilderExercise } from "./exercises/SentenceBuilderExercise";
import { DialogueOrderExercise } from "./exercises/DialogueOrderExercise";
import { BranchingDialogueExercise } from "./exercises/BranchingDialogueExercise";
import { TextEditExercise } from "./exercises/TextEditExercise";
import { ListeningExercise } from "./exercises/ListeningExercise";
import { StructuredContentExercise } from "./exercises/StructuredContentExercise";
import { ExerciseContent } from "./exercises/ExerciseContent";
import { finalSituationPassed, isExerciseComplete } from "../../utils/exerciseCompletion";

/** New-format (35-type) exercise types that route to a family component instead of the legacy inline UI. */
const NEW_FORMAT_TYPES = new Set<ExerciseType>([
  "single_choice", "multiple_select", "dialogue_choose_reply", "meaning_in_context",
  "natural_phrase", "tone", "register", "hidden_meaning", "real_document", "real_schedule", "real_message",
  "true_false_list", "dropdown_blank", "cloze_text", "word_bank", "drag_to_blank",
  "matching", "collocation", "image_match", "drag_to_category",
  "sentence_builder", "sentence_order", "dialogue_order", "branching_dialogue",
  "find_error", "correct_error", "transformation",
  "listen_choice", "listen_true_false", "listen_fill", "dictation",
  "reading_comprehension", "real_menu",
]);

function useWeekTimer(): number {
  const [seconds, setSeconds] = useState(() => secondsUntilWeekEnd());

  useEffect(() => {
    let offsetMs = 0;

    apiClient.serverTime()
      .then(({ updatedAt }) => {
        offsetMs = new Date(updatedAt).getTime() - Date.now();
        setSeconds(secondsUntilWeekEnd(new Date(Date.now() + offsetMs)));
      })
      .catch(() => undefined);

    const id = setInterval(() => {
      setSeconds(secondsUntilWeekEnd(new Date(Date.now() + offsetMs)));
    }, 1000);

    return () => clearInterval(id);
  }, []);

  return seconds;
}

function useStudentData() {
  const store = useAppStore();
  const user = selectCurrentUser(store.data, store.currentUserId);
  const progress = user ? store.data.progress[user.id] : undefined;
  const isPlus = selectIsPlus(store.data, store.currentUserId);
  return { ...store, user, progress, isPlus };
}

function TopStats() {
  const { user, progress } = useStudentData();
  const { t, lang } = useT();
  if (!user || !progress) return null;
  const today = todayKey();
  const todayXp = progress.xpDailyHistory?.[today] ?? 0;
  const streakAtRisk = progress.streakDays > 0 && todayXp === 0;
  return (
    <div className="sticky-stats">
      <div className="level-badge">{progress.currentLevel}</div>
      <div className="stat-chip xp" aria-label={`${progress.xpTotal} XP`}><LearningIcon name="xp" size={14} /> {new Intl.NumberFormat(lang, { notation: "compact", maximumFractionDigits: 1 }).format(progress.xpTotal)} XP</div>
      <div className={`stat-chip streak${streakAtRisk ? " at-risk" : ""}`}>
        <LearningIcon name="streak" size={14} /> {progress.streakDays}
        {progress.streakFreezeCount > 0 && <span className="freeze-badge"><LearningIcon name="freeze" size={14} /></span>}
      </div>
      <Link to="/app/shop" className="stat-chip crowns" aria-label={`${progress.coins ?? 0}`}><CrownIcon size={15} /> {progress.coins ?? 0}</Link>
      <Link to="/app/levels" className="stat-chip level-link">{t("student.top_stats_level")}</Link>
    </div>
  );
}

export function StudentLayout() {
  const location = useLocation();
  const { data, user, progress } = useStudentData();
  const adminPreview = Boolean(localStorage.getItem("slovakgo.admin-return"));

  // The paywall stays viewable in admin preview (checkout is disabled there):
  // blocking it made "10 lessons done -> paywall" and "preview -> path" redirect
  // into each other forever.
  if (adminPreview && ["/app/shop", "/app/profile", "/app/settings"].includes(location.pathname)) {
    return <Navigate to="/app/path" replace />;
  }

  if (user && progress && user.role === "student" && !accessService.hasFullAccess(user.subscriptionStatus)) {
    const alwaysAllowed = ["/app/profile", "/app/paywall", "/app/settings", "/app/levels", "/app/vocabulary", "/app/practice", "/app/leaderboard", "/app/shop", "/app/plus", "/app/remind"];
    const isPath = location.pathname === "/app" || location.pathname === "/app/path";
    const lessonId = location.pathname.startsWith("/app/lesson/") ? location.pathname.slice("/app/lesson/".length) : "";
    const canPreview = accessService.canUsePreview(data.lessons, progress, user.subscriptionStatus);
    const canOpenPreviewLesson = lessonId && accessService.canOpenLesson(lessonId, data.lessons, progress, user.subscriptionStatus);
    if (!alwaysAllowed.includes(location.pathname) && !(canPreview && isPath) && !canOpenPreviewLesson) {
      return <Navigate to="/app/paywall" replace />;
    }
  }

  return (
    <AppShell role="student">
      {location.pathname !== "/app/profile" && location.pathname !== "/app/paywall" && !(isNativeApp && (location.pathname === '/app/settings' || location.pathname.startsWith('/app/lesson/'))) ? <TopStats /> : null}
      <Routes>
        <Route path="/" element={<Navigate to="path" replace />} />
        <Route path="path" element={<PathScreen />} />
        <Route path="lesson/:lessonId" element={<LessonScreen />} />
        <Route path="vocabulary" element={<VocabularyScreen />} />
        <Route path="practice" element={<PracticeScreen />} />
        <Route path="leaderboard" element={<LeaderboardScreen />} />
        <Route path="shop" element={<ShopScreen />} />
        <Route path="profile" element={<ProfileScreen />} />
        <Route path="settings" element={<SettingsScreen />} />
        <Route path="levels" element={<LevelsScreen />} />
        <Route path="paywall" element={<PaywallScreen />} />
        <Route path="plus" element={<PlusScreen />} />
        <Route path="remind" element={<RemindScreen />} />
      </Routes>
    </AppShell>
  );
}


function PathScreen() {
  const { data, user, progress } = useStudentData();
  const { t, lang } = useT();
  const navigate = useNavigate();

  const isAdmin = user?.role === "admin";
  const adminStatus = useCallback((l: { id: string }) =>
    progress?.completedLessons.includes(l.id) ? "completed" as const : "available" as const,
    [progress?.completedLessons]
  );

  const { levelLessons, levelProgress, current, groupedTopics } = useMemo(() => {
    if (!progress) {
      return { levelLessons: [], levelProgress: 0, current: undefined, groupedTopics: [] };
    }
    const LEVEL_ORDER_SORT = ["A0", "A1", "A2", "B1", "B2", "C1", "C2"] as const;
    const lLessons = isAdmin
      ? data.lessons
        .filter((l) => l.level === progress.currentLevel)
        .sort((a, b) => LEVEL_ORDER_SORT.indexOf(a.level as typeof LEVEL_ORDER_SORT[number]) - LEVEL_ORDER_SORT.indexOf(b.level as typeof LEVEL_ORDER_SORT[number]) || a.order - b.order)
      : lessonService.byLevel(data.lessons, progress.currentLevel);
    const lProgress = lessonService.levelProgress(data.lessons, progress, progress.currentLevel);
    const curr = lLessons.find((l) => (isAdmin ? adminStatus(l) : lessonService.status(l, data.lessons, progress)) === "current")
      || lLessons.find((l) => (isAdmin ? adminStatus(l) : lessonService.status(l, data.lessons, progress)) === "available")
      || lLessons[0];

    type TopicStatus = "completed" | "current" | "locked";
    type GroupedTopic = { topicName: string; lessons: typeof lLessons; status: TopicStatus };

    const groups: GroupedTopic[] = [];
    let currentTopicName = "";
    let currentTopicLessons: typeof lLessons = [];

    for (const l of lLessons) {
      const tName = resolveText(l.topic, lang) || t("student.path.default_topic");
      if (tName !== currentTopicName) {
        if (currentTopicLessons.length > 0) {
          groups.push({ topicName: currentTopicName, lessons: currentTopicLessons, status: "locked" });
        }
        currentTopicName = tName;
        currentTopicLessons = [l];
      } else {
        currentTopicLessons.push(l);
      }
    }
    if (currentTopicLessons.length > 0) {
      groups.push({ topicName: currentTopicName, lessons: currentTopicLessons, status: "locked" });
    }

    for (const group of groups) {
      const firstStatus = isAdmin ? adminStatus(group.lessons[0]) : lessonService.status(group.lessons[0], data.lessons, progress);
      const lastStatus = isAdmin ? adminStatus(group.lessons[group.lessons.length - 1]) : lessonService.status(group.lessons[group.lessons.length - 1], data.lessons, progress);

      if (lastStatus === "completed") {
        group.status = "completed";
      } else if (firstStatus === "locked") {
        group.status = "locked";
      } else {
        group.status = "current";
      }
    }

    return { levelLessons: lLessons, levelProgress: lProgress, current: curr, groupedTopics: groups };
  }, [data.lessons, progress, isAdmin, adminStatus, t, lang]);
  const scenario = getScenarioForGoal(user?.goal);
  const dailyPhrases = getDailyPhrases(user?.goal, 3);
  // Read once per lesson: a learner who left mid-lesson sees where they will resume.
  const resumeAt = useMemo(() => {
    const draft = peekLessonDraft(user?.id, current?.id);
    return draft?.phase === "exercise" && draft.index > 0 && current && draft.index < current.exercises.length ? draft : null;
  }, [user?.id, current]);

  // Fetch the next lesson's content while the learner looks at the path, so
  // tapping it opens the lesson at once instead of a loading skeleton.
  const currentId = current?.id;
  const currentDeferred = Boolean(current?.contentDeferred);
  useEffect(() => {
    if (currentId && currentDeferred) void useAppStore.getState().ensureLessonContent(currentId);
  }, [currentId, currentDeferred]);

  if (!user || !progress) return <PageSkeleton />;

  const today = todayKey();
  const todayXp = progress.xpDailyHistory?.[today] ?? 0;
  const dailyGoal = user.settings.dailyGoal ?? 20;
  const goalPct = Math.min(100, Math.round(todayXp / dailyGoal * 100));
  const goalDone = todayXp >= dailyGoal;
  const streakAtRisk = progress.streakDays > 0 && todayXp === 0;
  const previewMode = user.role === "student" && accessService.canUsePreview(data.lessons, progress, user.subscriptionStatus);
  const previewCompleted = new Set(progress.completedLessons).size;
  const nextPreview = accessService.firstPreviewLessons(data.lessons, progress.freePreviewLevel ?? progress.currentLevel).find(l => !progress.completedLessons.includes(l.id));

  return (
    <main className="page-content path-page">
      <PageHeader
        title={isNativeApp ? t('nav.student.path') : `${t("student.experience.hello")}, ${user.name.split(" ")[0]}!`}
        subtitle={`${progress.currentLevel} · ${t(`student.level_desc.${progress.currentLevel}`)}`}
      />

      {previewMode && isNativeApp && (
        <section className="free-lessons-card" aria-label={nativeFreeCopy[lang].label}>
          <img src="/brand/mascot-wink.webp" alt="" width="64" height="50" />
          <div className="free-lessons-copy">
            <strong>{nativeFreeCopy[lang].title(Math.min(previewCompleted, 10))}</strong>
            <div className="free-lessons-track" role="progressbar" aria-valuemin={0} aria-valuemax={10} aria-valuenow={Math.min(previewCompleted, 10)}><span style={{ width: `${Math.min(previewCompleted, 10) * 10}%` }} /></div>
            <button type="button" onClick={() => navigate("/app/plus")}>{nativeFreeCopy[lang].cta} <ChevronRight size={16} aria-hidden="true" /></button>
          </div>
        </section>
      )}
      {previewMode && !isNativeApp && (
        <div className="preview-access-banner">
          <div>
            <strong>{offerCopy[lang].free}</strong>
            <span>{t("student.onboarding.access_later")}</span>
          </div>
          <span className="preview-access-progress">{previewCompleted}/10</span>
        </div>
      )}

      {previewMode && nextPreview && nextPreview.level !== progress.currentLevel && <Card><p>{t("student.app.next_preview").replace("{level}", nextPreview.level)}</p><Button onClick={() => useAppStore.getState().setLevel(nextPreview.level)}>{t("student.app.next_lesson")}</Button></Card>}
      <LeagueRewardBanner />
      <section className="learning-hero">
        <div className="learning-hero-copy">
          <span className="learning-hero-level">{progress.currentLevel} · {t("student.experience.your_journey")}</span>
          <h2>{resolveText(current?.topic, lang) || t("student.path.default_topic")}</h2>
          <p>{levelLessons.filter((l) => lessonService.status(l, data.lessons, progress) === "completed").length}/{levelLessons.length} {t("student.path.progress_pct")}</p>
          <div className="learning-hero-progress" role="progressbar" aria-label={t("student.experience.level_progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={levelProgress}><span style={{ width: `${levelProgress}%` }} /></div>
          {current && <Button onClick={() => navigate(`/app/lesson/${current.id}`)}>{t("student.path.continue")} <ChevronRight size={18} /></Button>}
        </div>
        <div className="learning-hero-friend"><span className="companion-speech" lang="sk">Dobrý deň! <span aria-hidden="true">✦</span></span>{isNativeApp ? <img className="learning-hero-mascot" src="/brand/mascot-wave.webp" alt="" width="104" height="96" /> : <GuideCharacter />}</div>
      </section>
      {current && <div className="next-lesson-summary"><BookOpen size={20} /><div><span>{t("student.experience.next_lesson")}</span><strong>{resolveText(current.title, lang)}</strong>{resumeAt && <small className="next-lesson-resume">{t("student.path.resume_at").replace("{n}", String(resumeAt.index + 1)).replace("{total}", String(current.exercises.length))}</small>}</div><span className="next-lesson-duration">{current.estimatedMinutes} {t("student.experience.minutes")}</span></div>}

      <DailyChest />

      {/* Daily goal bar */}
      <div className={`daily-goal${goalDone ? " daily-goal--done" : ""}`}>
        <div className="daily-goal-label">
          <Zap size={13} />
          <span>{goalDone ? t("student.app.goal_done") : t("student.app.xp_today").replace("{done}", String(todayXp)).replace("{goal}", String(dailyGoal))}</span>
        </div>
        <div className="daily-goal-track">
          <div className="daily-goal-fill" style={{ width: `${goalPct}%` }} />
        </div>
      </div>

      {/* Streak at-risk warning */}
      {streakAtRisk && (
        <div className="streak-risk-banner">
          <Flame size={16} />
          <div className="streak-risk-text">
            <strong>{t("student.app.streak_risk").replace("{days}", String(progress.streakDays))}</strong>
            {progress.streakFreezeCount > 0
              ? <span>{t("student.app.streak_freeze").replace("{n}", String(progress.streakFreezeCount))}</span>
              : <span>{t("student.app.streak_keep")}</span>
            }
          </div>
        </div>
      )}

      <div className="path-sections">
      {/* Visual lesson node path */}
      <div className="learning-path">
        {groupedTopics.map((group, groupIndex) => {
          if (group.status === "locked") {
            const prevGroup = groupedTopics[groupIndex - 1];
            return (
              <div key={group.topicName + groupIndex} className="topic-group topic-locked-overlay">
                <div className="topic-header">
                  <h3>{group.topicName}</h3>
                  <p>{t("student.app.topic_locked").replace("{topic}", prevGroup ? prevGroup.topicName : t("student.app.topic_previous"))}</p>
                </div>
              </div>
            );
          }

          return (
            <div key={group.topicName + groupIndex} className="topic-group">
              <div className="topic-header">
                <h3>{group.topicName}</h3>
              </div>
              <div className="topic-lessons">
                {group.lessons.map((lesson, index) => {
                  const status = isAdmin ? adminStatus(lesson) : lessonService.status(lesson, data.lessons, progress);
                  const nodeClass = status === "current" ? "active" : status;
                  const prevStatus = index > 0
                    ? (isAdmin ? adminStatus(group.lessons[index - 1]) : lessonService.status(group.lessons[index - 1], data.lessons, progress))
                    : null;
                  const connectorClass = prevStatus === "completed" && status !== "locked" ? "done"
                    : prevStatus === "completed" ? "next"
                      : "";

                  return (
                    <div key={lesson.id} style={{ display: "contents" }}>
                      {index > 0 && <div className={`connector${connectorClass ? ` ${connectorClass}` : ""}`} />}
                      <div className="lesson-node-wrap">
                        <button
                          type="button"
                          className={`lesson-node ${nodeClass}`}
                          onClick={() => navigate(`/app/lesson/${lesson.id}`)}
                          aria-label={resolveText(lesson.title, lang)}
                        >
                          {status === "completed" ? <CheckCircle2 size={22} />
                            : <Play size={20} style={{ fill: "currentColor" }} />}
                        </button>
                        <div className="lesson-node-label">
                          <h3>{resolveText(lesson.title, lang)}{!lesson.isPublished && isAdmin && <span style={{ fontSize: "0.65rem", marginLeft: 4, color: "var(--muted)", fontWeight: 400 }}>чернетка</span>}</h3>
                          <p>{lesson.xpReward} XP · {lesson.estimatedMinutes} {t("student.app.minutes")}</p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <aside className="path-aside">
      {/* Daily scenario phrases */}
      <Card className="scenario-card">
        <div className="scenario-header">
          <span className="scenario-badge">{t("student.path.scenario_label")}</span>
          <span className="scenario-title">{scenario.title}</span>
        </div>
        <ul className="scenario-phrases">
          {dailyPhrases.map((p, i) => (
            <li key={i} className="scenario-phrase">
              <span className="phrase-sk">{p.sk}</span>
              <span className="phrase-uk">{p.uk}</span>
            </li>
          ))}
        </ul>
      </Card>
      <PWAInstallBanner />
      </aside>
      </div>
    </main>
  );
}

function MatchPairsExercise({ exercise, setAnswer }: { exercise: Exercise; setAnswer: (value: string[]) => void }) {
  const pairs = (exercise.correctAnswer as string[]).map((p) => {
    const sep = p.indexOf("|");
    return { left: p.slice(0, sep), right: p.slice(sep + 1) };
  });
  const [rightItems] = useState(() => [...pairs.map((p) => p.right)].sort(() => Math.random() - 0.5));
  const [selectedLeft, setSelectedLeft] = useState<string | null>(null);
  const [matched, setMatched] = useState<string[]>([]);
  const [wrongRight, setWrongRight] = useState<string | null>(null);

  useEffect(() => {
    if (matched.length === pairs.length && pairs.length > 0) setAnswer(matched);
  }, [matched, pairs.length, setAnswer]);

  function handleLeft(left: string) {
    if (matched.some((m) => m.startsWith(left + "|"))) return;
    setSelectedLeft((prev) => (prev === left ? null : left));
  }

  function handleRight(right: string) {
    if (!selectedLeft || matched.some((m) => m.endsWith("|" + right))) return;
    const expectedRight = pairs.find((p) => p.left === selectedLeft)?.right;
    if (expectedRight === right) {
      setMatched((prev) => [...prev, `${selectedLeft}|${right}`]);
      setSelectedLeft(null);
    } else {
      setWrongRight(right);
      setTimeout(() => { setWrongRight(null); setSelectedLeft(null); }, 500);
    }
  }

  return (
    <div className="match-grid">
      <div className="match-col">
        {pairs.map(({ left }) => {
          const isMatched = matched.some((m) => m.startsWith(left + "|"));
          return (
            <button key={left} type="button"
              className={`match-item${isMatched ? " matched" : selectedLeft === left ? " active" : ""}`}
              onClick={() => handleLeft(left)} disabled={isMatched}>
              {left}
            </button>
          );
        })}
      </div>
      <div className="match-col">
        {rightItems.map((right) => {
          const isMatched = matched.some((m) => m.endsWith("|" + right));
          return (
            <button key={right} type="button"
              className={`match-item${isMatched ? " matched" : wrongRight === right ? " wrong" : ""}`}
              onClick={() => handleRight(right)} disabled={isMatched}>
              {right}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Post-check colouring for the legacy option lists, matching what
 * OptionListExercise already does for the new formats: the right answer turns
 * green, and a wrong pick turns red. Driven purely by `disabled` (which the
 * lesson screen flips once an answer is graded) plus the exercise itself.
 */
function legacyRevealClass(exercise: Exercise, option: string, answer: string | string[], disabled: boolean): string {
  if (!disabled) return "";
  if (isLegacyCorrectOption(exercise, option)) return " option--correct";
  return answer === option ? " option--wrong" : "";
}

function ExerciseView({ exercise, lesson, answer, setAnswer, t, disabled = false, soundEnabled = false }: { exercise: Exercise; lesson?: Lesson; answer: string | string[]; setAnswer: (value: string | string[]) => void; t: (key: string) => string; disabled?: boolean; soundEnabled?: boolean }) {
  if (exercise.type === "match_pairs") {
    return <MatchPairsExercise key={exercise.id} exercise={exercise} setAnswer={(v) => setAnswer(v)} />;
  }

  const isNewFillBlank = exercise.type === "fill_blank" && (exercise.sentence !== undefined || exercise.acceptedAnswers !== undefined);
  if (isNewFillBlank) {
    return <BlankFillExercise exercise={exercise} lesson={lesson!} answer={answer} setAnswer={setAnswer} disabled={disabled} />;
  }
  if (exercise.type === "fill_blank" && ((exercise.options as string[] | undefined)?.length ?? 0) > 0) {
    const legacyOptions = exercise.options as string[];
    return (
      <div className="option-list">
        {legacyOptions.map((option) => (
          <button className={`option ${answer === option ? "active" : ""}${legacyRevealClass(exercise, option, answer, disabled)}`} type="button" key={option} onClick={() => setAnswer(option)} disabled={disabled}>{option}</button>
        ))}
      </div>
    );
  }
  if (exercise.type === "fill_blank" || exercise.type === "typing") {
    return (
      <div className="fill-blank-exercise">
        {exercise.fullSentence && <p className="full-sentence-hint">{exercise.fullSentence.replace("______", "___")}</p>}
        <Field label={t("student.lesson.answer_label")} value={String(answer || "")} disabled={disabled} onChange={(event) => setAnswer(event.target.value)} />
      </div>
    );
  }
  if (exercise.type === "sentence_ordering") {
    const legacyOptions = (exercise.options as string[] | undefined) ?? [];
    const selected = Array.isArray(answer) ? answer : [];
    return (
      <>
        <div className="answer-build">{selected.join(" ") || t("student.lesson.select_words")}</div>
        <div className="chip-grid">
          {legacyOptions.map((option) => <button className="chip" key={option} type="button" disabled={disabled} onClick={() => setAnswer([...selected, option])}>{option}</button>)}
        </div>
      </>
    );
  }

  const isNewTrueFalse = exercise.type === "true_false" && exercise.statement !== undefined;
  if (isNewTrueFalse || exercise.type === "true_false_list") {
    return <TrueFalseExercise exercise={exercise} lesson={lesson!} answer={answer} setAnswer={setAnswer} disabled={disabled} />;
  }
  if (exercise.type === "dropdown_blank" || exercise.type === "cloze_text" || exercise.type === "word_bank" || exercise.type === "drag_to_blank") {
    return <BlankFillExercise exercise={exercise} lesson={lesson!} answer={answer} setAnswer={setAnswer} disabled={disabled} />;
  }
  if (exercise.type === "matching" || exercise.type === "collocation" || exercise.type === "image_match") {
    return <MatchingExercise exercise={exercise} lesson={lesson!} answer={answer} setAnswer={setAnswer} disabled={disabled} />;
  }
  if (exercise.type === "drag_to_category") {
    return <CategorySortExercise exercise={exercise} lesson={lesson!} answer={answer} setAnswer={setAnswer} disabled={disabled} />;
  }
  if (exercise.type === "sentence_builder" || exercise.type === "sentence_order") {
    return <SentenceBuilderExercise exercise={exercise} lesson={lesson!} setAnswer={setAnswer} disabled={disabled} />;
  }
  if (exercise.type === "dialogue_order") {
    return <DialogueOrderExercise exercise={exercise} setAnswer={setAnswer} disabled={disabled} />;
  }
  if (exercise.type === "branching_dialogue") {
    return <BranchingDialogueExercise exercise={exercise} lesson={lesson!} setAnswer={setAnswer} disabled={disabled} />;
  }
  if (exercise.type === "find_error" || exercise.type === "correct_error" || exercise.type === "transformation") {
    return <TextEditExercise exercise={exercise} lesson={lesson!} answer={answer} setAnswer={setAnswer} disabled={disabled} />;
  }
  if (exercise.type === "listen_choice" || exercise.type === "listen_true_false" || exercise.type === "listen_fill" || exercise.type === "dictation") {
    return <ListeningExercise exercise={exercise} lesson={lesson!} answer={answer} setAnswer={setAnswer} disabled={disabled} soundEnabled={soundEnabled} />;
  }
  if (exercise.type === "reading_comprehension" || exercise.type === "real_menu" || exercise.type === "real_document" || exercise.type === "real_schedule" || exercise.type === "real_message") {
    return <StructuredContentExercise exercise={exercise} lesson={lesson!} answer={answer} setAnswer={setAnswer} disabled={disabled} />;
  }
  if (NEW_FORMAT_TYPES.has(exercise.type)) {
    return <OptionListExercise exercise={exercise} lesson={lesson!} answer={answer} setAnswer={setAnswer} disabled={disabled} />;
  }

  const legacyOptions = (exercise.options as string[] | undefined) ?? [];
  const isContextChoice = exercise.type === "multiple_choice_context";
  const isResponseChoice = exercise.type === "choose_response";
  return (
    <div className={`option-list${isContextChoice ? " option-list--context" : ""}${isResponseChoice ? " option-list--responses" : ""}`}>
      {legacyOptions.map((option, optionIndex) => (
        <button
          className={`option ${answer === option ? "active" : ""}${legacyRevealClass(exercise, option, answer, disabled)}`}
          type="button"
          key={option}
          disabled={disabled}
          onClick={() => setAnswer(option)}
        >
          {(isContextChoice || isResponseChoice) && <span className="option-marker">{String.fromCharCode(65 + optionIndex)}</span>}
          <span className="option-copy">{option}</span>
        </button>
      ))}
      {exercise.type === "audio_choice" && <p className="hint-text">{t("student.lesson.audio_hint")}</p>}
    </div>
  );
}

const CONFETTI_COLORS = ["#6f57e8", "#ffd21f", "#2fba7f", "#e93d45", "#ff5a2e", "#3b82f6", "#a855f7"];

/** Keep in sync with DEFAULT_REMINDER_TIME in api/_lib/core.ts (set at registration). */
const DEFAULT_REMINDER_TIME = "19:00";

/** Invite link. `?ref` is claimed on registration (AuthScreens → apiClient.claimReferral). */
const referralUrl = (userId: string) => `${isNativeApp ? PUBLIC_APP_ORIGIN : window.location.origin}/register?ref=${encodeURIComponent(userId)}`;

type LessonPhase = "start" | "theory" | "words" | "exercise" | "final" | "result";
type WrongItem = { question: string; userAnswer: string; correctAnswer: string };
type CompletionData = { xp: number; crowns: number; milestone: { days: number; crowns: number } | null; correct: number; total: number; wrong: WrongItem[] };

function isInteractiveFinal(sit: Lesson["finalSituation"]): sit is Extract<NonNullable<Lesson["finalSituation"]>, { type: "interactive_scenario" }> {
  return !!sit && "type" in sit && sit.type === "interactive_scenario";
}

function TheoryView({ screen, onNext, tx, t }: { screen: TheoryScreen; onNext: () => void; tx: (v: LocalizedText | undefined) => string; t: (key: string) => string }) {
  const { t: ui } = useT();
  return (
    <div className="theory-body">
      {screen.title && <h2 className="theory-title">{tx(screen.title)}</h2>}
      {(screen.text || screen.body) && <p className="theory-text">{tx(screen.text ?? screen.body)}</p>}
      {(screen.exampleSk || screen.exampleUk) && (
        <div className="theory-main-example">
          {screen.exampleSk && <div className="theory-main-sk">{screen.exampleSk}</div>}
          {screen.exampleUk && <div className="theory-main-uk">{screen.exampleUk}</div>}
        </div>
      )}
      {(screen.examples?.length ?? 0) > 0 && (
        <div className="theory-examples">
          {screen.examples!.map((ex, i) => (
            <div key={i} className="theory-example">
              <span className="theory-ex-sk">{ex.sk}</span>
              <span className="theory-ex-uk">{ex.uk ?? tx(ex.translation)}</span>
            </div>
          ))}
        </div>
      )}
      {(screen.focusPoints?.length ?? 0) > 0 && (
        <ul className="theory-focus-points">
          {screen.focusPoints!.map((pt, i) => <li key={i}>{pt}</li>)}
        </ul>
      )}
      {(screen.alphabetRows?.length ?? 0) > 0 && (
        <div className="theory-alphabet-grid">
          {screen.alphabetRows!.map((row, ri) => (
            <div key={ri} className="theory-alphabet-row">
              {row.map((letter, li) => <span key={li} className="theory-letter">{letter}</span>)}
            </div>
          ))}
        </div>
      )}
      {(screen.alphabetGroups?.length ?? 0) > 0 && (
        <div className="theory-groups">
          {screen.alphabetGroups!.map((group, gi) => (
            <div key={gi} className="theory-group">
              <p className="theory-group-title">{group.title}</p>
              <div className="theory-alphabet-row">
                {group.letters.map((l, li) => <span key={li} className="theory-letter">{l}</span>)}
              </div>
              {(group.note || group.noteUk) && <p className="theory-group-note">{group.noteUk || group.note}</p>}
            </div>
          ))}
        </div>
      )}
      {(screen.pronunciationRows?.length ?? 0) > 0 && (
        <div className="theory-pronunciation-table">
          <div className="theory-pr-header">
            <span>{ui("student.app.letter")}</span><span>{ui("student.app.reading")}</span><span>{ui("student.app.example")}</span>
          </div>
          {screen.pronunciationRows!.map((r, i) => (
            <div key={i} className="theory-pr-row">
              <div className="theory-pr-letter">{r.letter}</div>
              <div className="theory-pr-read">{r.readUk}</div>
              <div className="theory-pr-example">
                <span className="sk">{r.exampleSk}</span>
                <span className="uk">{r.exampleUk}</span>
              </div>
            </div>
          ))}
        </div>
      )}
      {(screen.signs?.length ?? 0) > 0 && (
        <div className="theory-signs">
          {screen.signs!.map((s, i) => (
            <div key={i} className="theory-sign-card">
              <div className="theory-sign-top">
                <span className="theory-sign-char">{s.sign}</span>
                <span className="theory-sign-name">{s.nameSk}</span>
              </div>
              <p className="theory-sign-meaning">{s.meaningUk}</p>
              <p className="theory-sign-examples">{ui("student.app.for_example")} {s.examples.join(", ")}</p>
            </div>
          ))}
        </div>
      )}
      {(screen.commonMistakes?.length ?? 0) > 0 && (
        <div className="theory-mistakes">
          {screen.commonMistakes!.map((m, i) => (
            <div key={i} className="theory-mistake-row">
              <div className="theory-mistake-wrong">❌ {m.mistake}</div>
              <div className="theory-mistake-correct">✅ {m.correct}</div>
            </div>
          ))}
        </div>
      )}
      {(screen.dialogue?.length ?? 0) > 0 && (
        <div className="theory-dialogue">
          {screen.dialogue!.map((d, i) => (
            <div key={i} className="theory-dialogue-line">
              <span className="theory-dialogue-speaker">{d.speaker}:</span>
              <div className="theory-dialogue-texts">
                <span className="theory-dialogue-sk">{d.sk}</span>
                <span className="theory-dialogue-uk">{d.uk}</span>
              </div>
            </div>
          ))}
        </div>
      )}
      {screen.shortRule && <div className="theory-short-rule">{tx(screen.shortRule)}</div>}
      <div className="lesson-bottom">
        <Button onClick={onNext}>{screen.button ?? `${t("student.lesson.next")} →`}</Button>
      </div>
    </div>
  );
}

/**
 * Soft ask for notification permission, shown once on the result screen of the
 * very first finished lesson. The browser dialog only opens after the learner
 * taps here — a system prompt they did not expect is answered with "Block", and
 * a blocked origin can never be asked again.
 */
function ReminderOptIn() {
  const { t } = useT();
  const { user, updateUser } = useStudentData();
  const [state, setState] = useState<"idle" | "pending" | "done" | "failed">("idle");

  // Once granted, `Notification.permission` is no longer "default" — so the
  // confirmation branch has to be checked before the support/permission guard.
  const supported = typeof Notification !== "undefined";
  if (state !== "done" && (!supported || Notification.permission !== "default" || state === "failed")) return null;

  async function enable() {
    setState("pending");
    const result = await requestFcmToken();
    if (!result.token) { setState("failed"); track("notifications_enabled", { granted: false }); return; }
    await apiClient.saveFcmToken(result.token).catch(() => undefined);
    track("notifications_enabled", { granted: true });
    const time = user!.settings.reminderTime ?? DEFAULT_REMINDER_TIME;
    if (!user!.settings.reminderTime) {
      updateUser({ settings: { ...user!.settings, reminderTime: time } });
      apiClient.saveReminder(time).catch(() => undefined);
    }
    setState("done");
  }

  if (state === "done") {
    return (
      <div className="reminder-optin reminder-optin--done">
        <Bell size={16} /> {t("student.app.reminder_set").replace("{time}", user!.settings.reminderTime ?? DEFAULT_REMINDER_TIME)}
      </div>
    );
  }

  return (
    <div className="reminder-optin">
      <Bell size={18} className="reminder-optin-icon" />
      <div className="reminder-optin-text">
        <strong>{t("student.app.reminder_title")}</strong>
        <span>{t("student.app.reminder_text").replace("{time}", DEFAULT_REMINDER_TIME)}</span>
      </div>
      <Button variant="secondary" disabled={state === "pending"} onClick={enable}>
        {state === "pending" ? "…" : t("student.app.turn_on")}
      </Button>
    </div>
  );
}

/**
 * Route gate: catalog shells (full-access learners, admins) and locked lessons
 * get their content before the player mounts, so the player's initial state
 * (phase, resume position) is computed from the real lesson.
 */
function LessonScreen() {
  const { t } = useT();
  const { lessonId } = useParams();
  const navigate = useNavigate();
  const lesson = useAppStore((s) => s.data.lessons.find((l) => l.id === lessonId));
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const deferred = Boolean(lesson?.contentDeferred);
  const locked = Boolean(lesson?.contentLocked);
  useEffect(() => {
    if (!lesson) return;
    if (locked) { void useAppStore.getState().refreshLessons(); return; }
    if (!deferred) return;
    let cancelled = false;
    setFailed(false);
    void useAppStore.getState().ensureLessonContent(lesson.id).then((full) => { if (!cancelled && !full) setFailed(true); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lesson?.id, locked, deferred, attempt]);

  if (locked || (deferred && !failed)) return <PageSkeleton />;
  if (deferred && failed) {
    return (
      <main className="page-content">
        <EmptyState title={t("student.app.lesson_load_failed")} text={t("student.app.check_connection")} />
        <Button onClick={() => setAttempt((n) => n + 1)}>{t("student.app.retry")}</Button>
        <Button variant="secondary" onClick={() => navigate("/app/path")}>{t("student.app.to_path")}</Button>
      </main>
    );
  }
  return <LessonPlayer key={lessonId} />;
}

function LessonPlayer() {
  const navigate = useNavigate();
  const { lessonId } = useParams();
  const { data, user, progress, completeLesson, recordWrongAnswer } = useStudentData();
  const { t, lang } = useT();
  const lesson = data.lessons.find((item) => item.id === lessonId);
  const { tx, asset } = useLessonLocale(lesson);
  const resolvedIntroImage = lesson?.introImageRef ? asset(lesson.introImageRef, "images") : undefined;
  const introImage = resolvedIntroImage ?? (lesson?.id === "lesson-6-a1" ? {
    src: "/lessons/lesson-1-a0/pokladna-example.jpg",
    alt: "Словацьке слово pokladňa — каса в магазині",
  } : undefined);

  const theories = (lesson?.theoryScreens ?? []).slice().sort((a, b) => a.order - b.order);
  const hasNewFormat = !!(lesson?.startScreen || theories.length > 0 || lesson?.finalSituation || lesson?.resultScreen);
  const hasLegacyIntro = !hasNewFormat && !!(lesson?.intro || (lesson?.words?.length ?? 0) > 0);

  // Resume where the learner left this lesson (phone call, app switch, reload).
  const [draft] = useState(() => (lesson && !lesson.contentLocked
    ? loadLessonDraft(user?.id, lesson.id, { theoryCount: theories.length, hasWords: !!lesson.wordsScreen, exerciseCount: lesson.exercises.length })
    : null));
  const [index, setIndex] = useState(draft?.index ?? 0);
  const [theoryIndex, setTheoryIndex] = useState(draft?.theoryIndex ?? 0);
  const [answer, setAnswer] = useState<string | string[]>("");
  const [feedback, setFeedback] = useState<"correct" | "wrong" | null>(null);
  const [records, setRecords] = useState<AnswerRecord[]>(draft?.records ?? []);
  // Lesson-local UI budget: background sync of legacy account hearts cannot
  // interrupt this lesson or carry mistakes into the next one.
  const [attemptsRemaining, setAttemptsRemaining] = useState(draft?.attemptsRemaining ?? LESSON_ATTEMPTS);
  const [finalAnswer, setFinalAnswer] = useState<string>("");
  const [finalFeedback, setFinalFeedback] = useState<"correct" | "wrong" | null>(null);
  const [finalStepIndex, setFinalStepIndex] = useState(0);
  const [finalStepResults, setFinalStepResults] = useState<boolean[]>([]);
  const [finalStepAnswers, setFinalStepAnswers] = useState<string[]>([]);
  const [finalAttemptFailed, setFinalAttemptFailed] = useState(false);
  const [celebration, setCelebration] = useState<CompletionData | null>(null);
  const [firstWin, setFirstWin] = useState(false);
  const [completionData, setCompletionData] = useState<CompletionData | null>(null);
  const [sharing, setSharing] = useState(false);
  const startedAt = useRef(0);
  useEffect(() => {
    startedAt.current = Date.now();
    if (lesson) track("lesson_start", { lessonId: lesson.id, level: lesson.level });
    // Only on entering a lesson, not on every re-render inside it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lessonId]);
  const [phase, setPhase] = useState<LessonPhase>(() => {
    if (draft) return draft.phase;
    if (!lesson) return "exercise";
    if (lesson.startScreen) return "start";
    if ((lesson.theoryScreens?.length ?? 0) > 0) return "theory";
    if (lesson.wordsScreen) return "words";
    if (lesson.intro || (lesson.words?.length ?? 0) > 0) return "start";
    return "exercise";
  });

  useEffect(() => {
    if (!lesson || !user || lesson.contentLocked || celebration || completionData) return;
    if (phase === "theory" || phase === "words" || phase === "exercise") {
      saveLessonDraft(user.id, lesson.id, { phase, theoryIndex, index, records, attemptsRemaining });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, theoryIndex, index, records, attemptsRemaining, lesson?.id, lesson?.contentLocked, user?.id, celebration, completionData]);

  useEffect(() => {
    if (lesson?.contentLocked) void useAppStore.getState().refreshLessons();
  }, [lesson?.id, lesson?.contentLocked]);

  if (lesson?.contentLocked) return <PageSkeleton />;
  if (!user || !progress || !lesson) return <Navigate to="/app/path" replace />;

  const isAdmin = user.role === "admin";
  const exercise = lesson.exercises[index];
  const alreadyDone = progress.completedLessons.includes(lesson.id);
  const opensTrialAfterLesson = user.role === "student"
    && accessService.isFinalPreviewLesson(lesson.id, data.lessons, progress, user.subscriptionStatus);
  // iOS: the first finished lesson is the moment to introduce Plus, not the signup screen.
  const offersPlusAfterFirstLesson = firstWin && isNativeApp && user.role === "student" && !accessService.hasFullAccess(user.subscriptionStatus) && !plusOfferSeen(user.id);
  // iOS reminders only work after the one-time system prompt, so prime it after lesson 1 (and 3).
  const primesReminders = isNativeApp && user.role === "student"
    && shouldPrimeReminders(user.id, new Set([...progress.completedLessons, lesson.id]).size);
  const completionDestination = opensTrialAfterLesson ? "/app/paywall"
    : offersPlusAfterFirstLesson ? "/app/plus?from=first-lesson"
    : primesReminders ? "/app/remind" : "/app/path";

  if (!exercise && !celebration && !completionData && phase === "exercise") return <Navigate to="/app/path" replace />;

  function computeXp(): number {
    const base = alreadyDone ? Math.max(3, Math.round(lesson!.xpReward * 0.25)) : lesson!.xpReward;
    return accessService.hasFullAccess(user!.subscriptionStatus) ? Math.round(base * 1.5) : base;
  }

  function buildWrong(recs: AnswerRecord[]): WrongItem[] {
    return recs.filter((r) => !r.correct).map((r) => {
      const ex = lesson!.exercises.find((e) => e.id === r.exerciseId);
      if (ex) {
        return {
          question: tx(ex.question ?? ex.instruction ?? ex.prompt),
          userAnswer: Array.isArray(r.answer) ? r.answer.join(", ") : String(r.answer),
          correctAnswer: formatCorrectAnswer(ex),
        };
      }

      const sit = lesson!.finalSituation;
      if (r.exerciseId.startsWith("final:") && isInteractiveFinal(sit)) {
        const stepId = r.exerciseId.slice("final:".length);
        const step = sit.steps.find((item) => item.id === stepId);
        return {
          question: step ? tx(step.prompt) : "",
          userAnswer: Array.isArray(r.answer) ? r.answer.join(", ") : String(r.answer),
          correctAnswer: step ? (step.options.find((option) => option.correct)?.sk ?? tx(step.options.find((option) => option.correct)?.text)) : "",
        };
      }

      return {
        question: "",
        userAnswer: Array.isArray(r.answer) ? r.answer.join(", ") : String(r.answer),
        correctAnswer: "",
      };
    });
  }

  function finishLesson(finalRecords: AnswerRecord[]) {
    const isFirst = progress!.completedLessons.length === 0;
    if (isFirst) setFirstWin(true);
    clearLessonDraft(user!.id, lesson!.id);
    // Read before completeLesson: the reward depends on the progress before this lesson.
    const lessonCrowns = progressService.lessonCrowns(progress!, lesson!.id, finalRecords, user!.subscriptionStatus);
    const streakBefore = progress!.streakDays;
    completeLesson(lesson!, finalRecords);
    const milestone = streakMilestone(streakBefore, useAppStore.getState().data.progress[user!.id]?.streakDays ?? streakBefore);
    const crowns = lessonCrowns + (milestone?.crowns ?? 0);
    const xp = computeXp();
    const correct = finalRecords.filter((r) => r.correct).length;
    track("lesson_complete", { lessonId: lesson!.id, level: lesson!.level, first: isFirst, correct, total: finalRecords.length });
    // The free preview ends here — this is the conversion moment worth watching.
    if (opensTrialAfterLesson) track("section_complete", { level: lesson!.level });
    const cd: CompletionData = { xp, crowns, milestone, correct, total: finalRecords.length, wrong: buildWrong(finalRecords) };
    soundService.play("complete", user!.settings.soundEnabled, user!.settings.hapticsEnabled);
    // Ask for a rating only after a lesson that went well, and never next to an offer,
    // the paywall or the reminder primer (5.6.1: system prompt only, no incentives).
    if (isNativeApp && completionDestination === "/app/path" && finalRecords.length > 0 && correct / finalRecords.length >= 0.8) {
      const finished = new Set([...progress!.completedLessons, lesson!.id]).size;
      window.setTimeout(() => { void maybeRequestAppReview(finished).then((asked) => { if (asked) track("review_requested", { finished }); }); }, 1500);
    }
    if (lesson!.resultScreen) {
      setCompletionData(cd);
      setPhase("result");
    } else {
      setCelebration(cd);
    }
  }

  function advanceFromStart() {
    if (theories.length > 0) { setTheoryIndex(0); setPhase("theory"); return; }
    if (lesson!.wordsScreen) { setPhase("words"); return; }
    if (lesson!.exercises.length > 0) { setPhase("exercise"); return; }
    if (lesson!.finalSituation) { setPhase("final"); return; }
    finishLesson([]);
  }

  function advanceFromTheory() {
    if (theoryIndex + 1 < theories.length) { setTheoryIndex((i) => i + 1); return; }
    if (lesson!.wordsScreen) { setPhase("words"); return; }
    if (lesson!.exercises.length > 0) { setPhase("exercise"); return; }
    if (lesson!.finalSituation) { setPhase("final"); return; }
    finishLesson([]);
  }

  function advanceFromWords() {
    if (lesson!.exercises.length > 0) { setPhase("exercise"); return; }
    if (lesson!.finalSituation) { setPhase("final"); return; }
    finishLesson([]);
  }

  function skipExercise() {
    const correctAnswer = Array.isArray(exercise.correctAnswer) ? exercise.correctAnswer : formatCorrectAnswer(exercise);
    const record = { exerciseId: exercise.id, answer: correctAnswer, correct: true, answeredAt: new Date().toISOString() };
    const updatedRecords = [...records.filter((r) => r.exerciseId !== exercise.id), record];
    const nextIndex = index + 1;
    if (nextIndex >= lesson!.exercises.length) {
      if (lesson!.finalSituation) { setRecords(updatedRecords); setPhase("final"); return; }
      finishLesson(updatedRecords);
      return;
    }
    setRecords(updatedRecords); setIndex(nextIndex); setAnswer(""); setFeedback(null);
  }

  function check() {
    const correct = progressService.check(exercise, answer);
    if (!correct) setAttemptsRemaining(remaining => Math.max(0, (remaining || LESSON_ATTEMPTS) - 1));
    const record = { exerciseId: exercise.id, answer, correct, answeredAt: new Date().toISOString() };
    setRecords((items) => [...items.filter((item) => item.exerciseId !== exercise.id), record]);
    setFeedback(correct ? "correct" : "wrong");
    soundService.play(correct ? "correct" : "wrong", user!.settings.soundEnabled, user!.settings.hapticsEnabled);
    if (!correct) recordWrongAnswer(lesson!, exercise.id, String(answer));
  }

  function next() {
    if (attemptsRemaining === 0) setAttemptsRemaining(LESSON_ATTEMPTS);
    const nextIndex = index + 1;
    const finalRecords = [...records.filter((item) => item.exerciseId !== exercise.id), { exerciseId: exercise.id, answer, correct: feedback === "correct", answeredAt: new Date().toISOString() }];
    if (nextIndex >= lesson!.exercises.length) {
      if (lesson!.finalSituation) { setRecords(finalRecords); setIndex(nextIndex); setAnswer(""); setFeedback(null); setPhase("final"); return; }
      finishLesson(finalRecords);
      return;
    }
    setIndex(nextIndex); setAnswer(""); setFeedback(null);
  }

  function checkFinal() {
    const sit = lesson!.finalSituation!;
    if (isInteractiveFinal(sit)) {
      const step = sit.steps[finalStepIndex];
      const chosen = step.options.find((o) => (o.sk ?? tx(o.text)) === finalAnswer);
      const correct = !!chosen?.correct;
      if (!correct) setAttemptsRemaining(remaining => Math.max(0, (remaining || LESSON_ATTEMPTS) - 1));
      setFinalAttemptFailed(false);
      setFinalFeedback(correct ? "correct" : "wrong");
      soundService.play(correct ? "correct" : "wrong", user!.settings.soundEnabled, user!.settings.hapticsEnabled);
      return;
    }
    const correctIdx = parseInt(sit.correctAnswer, 10) - 1;
    const correct = finalAnswer === sit.options[correctIdx];
    if (!correct) setAttemptsRemaining(remaining => Math.max(0, (remaining || LESSON_ATTEMPTS) - 1));
    setFinalFeedback(correct ? "correct" : "wrong");
    soundService.play(correct ? "correct" : "wrong", user!.settings.soundEnabled, user!.settings.hapticsEnabled);
  }

  function advanceFinal() {
    if (attemptsRemaining === 0) setAttemptsRemaining(LESSON_ATTEMPTS);
    const sit = lesson!.finalSituation!;
    if (isInteractiveFinal(sit)) {
      const results = [...finalStepResults, finalFeedback === "correct"];
      const answers = [...finalStepAnswers, finalAnswer];
      setFinalStepResults(results);
      setFinalStepAnswers(answers);

      const nextStep = finalStepIndex + 1;
      if (nextStep < sit.steps.length) {
        setFinalStepIndex(nextStep);
        setFinalAnswer("");
        setFinalFeedback(null);
        return;
      }

      if (!finalSituationPassed(sit, results)) {
        setFinalAttemptFailed(true);
        setFinalStepIndex(0);
        setFinalStepResults([]);
        setFinalStepAnswers([]);
        setFinalAnswer("");
        setFinalFeedback(null);
        return;
      }

      const answeredAt = new Date().toISOString();
      const finalRecords: AnswerRecord[] = sit.steps.map((step, stepIndex) => ({
        exerciseId: `final:${step.id}`,
        answer: answers[stepIndex] ?? "",
        correct: results[stepIndex] ?? false,
        answeredAt,
      }));
      finishLesson([...records, ...finalRecords]);
      return;
    }
    finishLesson(records);
  }

  const totalSteps = theories.length + (lesson!.wordsScreen ? 1 : 0) + lesson!.exercises.length + (lesson!.finalSituation ? 1 : 0);
  const percent = (() => {
    if (phase === "start") return 0;
    let stepCount = 0;
    if (phase === "theory") {
      stepCount = theoryIndex;
    } else if (phase === "words") {
      stepCount = theories.length;
    } else if (phase === "exercise") {
      stepCount = theories.length + (lesson!.wordsScreen ? 1 : 0) + index;
    } else if (phase === "final") {
      return 96;
    } else if (phase === "result") {
      return 100;
    }
    return totalSteps > 0 ? Math.round((stepCount / totalSteps) * 100) : 0;
  })();

  const questionLabel = (() => {
    if (phase === "start") return hasLegacyIntro ? t("student.app.words_count").replace("{n}", String(lesson!.words.length)) : "";
    if (phase === "theory") return `${theoryIndex + 1} / ${theories.length}`;
    if (phase === "words") return t("student.lesson.words");
    if (phase === "exercise") return exercise ? `${index + 1} / ${lesson.exercises.length}` : "";
    if (phase === "final") return t("student.lesson.situation");
    return "";
  })();

  return (
    <main className={`lesson-screen${phase === "final" ? " lesson-screen--final" : ""}`}>
      <div className="lesson-top">
        <button type="button" onClick={() => { track("lesson_exit", { lessonId: lesson.id, phase, index, elapsedSec: Math.round((Date.now() - startedAt.current) / 1000) }); navigate("/app/path"); }} aria-label={t("student.app.back")}><ChevronLeft /></button>
        <ProgressBar value={percent} />
        <div className="lesson-top-right">
          <span className="question-counter">{questionLabel}</span>
        </div>
      </div>

      {phase === "start" && (
        lesson.startScreen ? (
          <div className="lesson-start-card">
            {lesson.startScreen.imageRef && asset(lesson.startScreen.imageRef, "images") && (
              <img className="lesson-start-image" src={asset(lesson.startScreen.imageRef, "images")!.src} alt={asset(lesson.startScreen.imageRef, "images")!.alt ?? ""} loading="lazy" />
            )}
            {isNativeApp && !lesson.startScreen.imageRef && <img className="lesson-start-mascot" src="/brand/mascot-wave.webp" alt="" width="96" height="88" />}
            {lesson.startScreen.iconEmoji && <div className="lesson-start-icon">{lesson.startScreen.iconEmoji}</div>}
            {lesson.startScreen.eyebrow && <span className="badge">{tx(lesson.startScreen.eyebrow)}</span>}
            <h1 className="lesson-start-title">{tx(lesson.startScreen.title) || tx(lesson.title)}</h1>
            {(lesson.startScreen.shortDescription || lesson.startScreen.subtitle || lesson.startScreen.goal) && (
              <p className="lesson-start-subtitle">{tx(lesson.startScreen.shortDescription ?? lesson.startScreen.subtitle ?? lesson.startScreen.goal)}</p>
            )}
            {(lesson.startScreen.outcomes?.length ?? 0) > 0 && (
              <ul className="lesson-start-outcomes">
                {lesson.startScreen.outcomes!.map((o, i) => <li key={i}>{tx(o as unknown as LocalizedText)}</li>)}
              </ul>
            )}
            {((lesson.startScreen.newWords?.length ?? 0) > 0 || lesson.startScreen.exercisesCount || lesson.startScreen.reward) && (
              <div className="lesson-start-meta">
                {(lesson.startScreen.newWords?.length ?? 0) > 0 && (
                  <span>{lesson.startScreen.newWords!.length} {t("student.lesson.new_words")}</span>
                )}
                {lesson.startScreen.exercisesCount && (
                  <span>{lesson.startScreen.exercisesCount} {t("student.lesson.exercises_label")}</span>
                )}
                {lesson.startScreen.reward && (
                  <span>{lesson.startScreen.reward}</span>
                )}
              </div>
            )}
            <div className="lesson-feedback" />
            <div className="lesson-bottom">
              <Button onClick={advanceFromStart}>{lesson.startScreen.button ?? `${t("student.lesson.start")} →`}</Button>
            </div>
          </div>
        ) : (
          <>
            <div className="lesson-intro-card">
              <h1 className="lesson-intro-title">{tx(lesson.title)}</h1>
              {introImage && (
                <figure className="lesson-intro-figure">
                  <img
                    className="lesson-intro-image"
                    src={introImage.src}
                    alt={introImage.alt ?? ""}
                    width="1024"
                    height="1280"
                    loading="eager"
                    decoding="async"
                  />
                </figure>
              )}
              {lesson.intro && <p className="lesson-intro-text">{tx(lesson.intro)}</p>}
              {lesson.words.length > 0 && (
                <div className="lesson-words-list">
                  {lesson.words.map((word) => (
                    <div key={word.id} className="lesson-word-item">
                      <div className="lesson-word-row">
                        <span className="lesson-word-sk">{word.sk}</span>
                        <span className="lesson-word-uk">{resolveWordTranslation(word, tx)}</span>
                      </div>
                      {(word.example?.sk ?? word.exampleSk) && <div className="lesson-word-example">{word.example?.sk ?? word.exampleSk} — {resolveWordExampleTranslation(word, tx)}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="lesson-feedback" />
            <div className="lesson-bottom">
              <Button onClick={advanceFromStart}>{t("student.lesson.start_lesson")} →</Button>
            </div>
          </>
        )
      )}

      {phase === "theory" && theories.length > 0 && (
        <TheoryView key={`theory-${theoryIndex}`} screen={theories[theoryIndex]} onNext={advanceFromTheory} tx={tx} t={t} />
      )}

      {phase === "words" && lesson.wordsScreen && (() => {
        const canonicalWords = lesson.words.map((word) => ({
          key: word.id,
          sk: word.sk,
          translation: resolveWordTranslation(word, tx),
          pronunciation: word.partOfSpeech ?? word.pronunciationUk,
          exampleSk: word.example?.sk ?? word.exampleSk,
          exampleTranslation: resolveWordExampleTranslation(word, tx),
        }));

        const rawItems = Array.isArray(lesson.wordsScreen.items)
          ? lesson.wordsScreen.items as unknown[]
          : [];

        const resolvedItems = rawItems.map((raw, i) => {
          const obj = raw && typeof raw === "object" ? raw as Record<string, unknown> : undefined;
          const refId = typeof raw === "string"
            ? raw
            : typeof obj?.wordId === "string"
              ? obj.wordId
              : typeof obj?.id === "string"
                ? obj.id
                : undefined;

          const linkedWord = refId ? lesson.words.find((word) => word.id === refId) : undefined;
          if (linkedWord) {
            return {
              key: linkedWord.id,
              sk: linkedWord.sk,
              translation: resolveWordTranslation(linkedWord, tx),
              pronunciation: linkedWord.partOfSpeech ?? linkedWord.pronunciationUk,
              exampleSk: linkedWord.example?.sk ?? linkedWord.exampleSk,
              exampleTranslation: resolveWordExampleTranslation(linkedWord, tx),
            };
          }

          if (!obj || typeof obj.sk !== "string" || !obj.sk.trim()) return null;
          const example = obj.example && typeof obj.example === "object"
            ? obj.example as Record<string, unknown>
            : undefined;
          const translation = tx((obj.translation ?? obj.uk) as LocalizedText | undefined);
          const exampleTranslation = tx((example?.translation ?? obj.exampleUk) as LocalizedText | undefined);

          return {
            key: refId ?? `words-screen-${i}`,
            sk: obj.sk,
            translation,
            pronunciation: typeof obj.partOfSpeech === "string"
              ? obj.partOfSpeech
              : typeof obj.pronunciationUk === "string"
                ? obj.pronunciationUk
                : undefined,
            exampleSk: typeof example?.sk === "string"
              ? example.sk
              : typeof obj.exampleSk === "string"
                ? obj.exampleSk
                : undefined,
            exampleTranslation,
          };
        }).filter((item): item is NonNullable<typeof item> => item !== null);

        // A malformed/non-displayable wordsScreen.items array must never hide
        // the canonical lesson vocabulary. This is what produced blank pills.
        const displayWords = rawItems.length > 0 && resolvedItems.length === rawItems.length
          ? resolvedItems
          : canonicalWords;

        return (
        <div className="lesson-words-screen">
          {lesson.wordsScreen.title && <h2 className="words-screen-title">{tx(lesson.wordsScreen.title)}</h2>}
          {(lesson.wordsScreen.description || lesson.wordsScreen.subtitle) && <p className="words-screen-desc">{tx(lesson.wordsScreen.description ?? lesson.wordsScreen.subtitle)}</p>}
          <div className="words-screen-list">
            {displayWords.map((item) => (
              <div key={item.key} className="words-screen-item">
                <div className="ws-item-top">
                  <span className="ws-item-sk">{item.sk}</span>
                  <span className="ws-item-uk">{item.translation}</span>
                </div>
                {item.pronunciation && <div className="ws-item-pron">{item.pronunciation}</div>}
                {item.exampleSk && (
                  <div className="ws-item-example">
                    <span className="sk">{item.exampleSk}</span>
                    <span className="uk">{item.exampleTranslation}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="lesson-bottom">
            <Button onClick={advanceFromWords}>{lesson.wordsScreen.button ?? `${t("student.lesson.start_exercises")} →`}</Button>
          </div>
        </div>
        );
      })()}

      {phase === "exercise" && exercise && (
        <>
          <Card className="exercise-card">
            <p className="lesson-topic">{tx(lesson.topic)}</p>
            {exercise.type === "multiple_choice_context" && (
              <div className="exercise-mode exercise-mode--context">
                <MessageSquare size={18} aria-hidden="true" />
                <span><strong>{t("student.app.intent_title")}</strong> · {t("student.app.intent_text")}</span>
              </div>
            )}
            {exercise.type === "choose_response" && (
              <div className="exercise-mode exercise-mode--response">
                <MessageSquare size={18} aria-hidden="true" />
                <span><strong>{t("student.app.reply_title")}</strong> · {t("student.app.reply_text")}</span>
              </div>
            )}
            <h1>{tx(exercise.instruction ?? exercise.question)}</h1>
            <ExerciseContent exercise={exercise} lesson={lesson} soundEnabled={!!user.settings.soundEnabled} />
            {exercise.imageUrl && <img src={exercise.imageUrl} alt="" loading="lazy" className="exercise-image" />}
            <ExerciseView key={exercise.id} exercise={exercise} lesson={lesson} answer={answer} setAnswer={setAnswer} t={t} disabled={feedback !== null} soundEnabled={!!user.settings.soundEnabled} />
          </Card>
          <div className={`lesson-feedback ${feedback || ""}`}>
            {feedback === "correct" ? t("student.lesson.correct") : null}
            {feedback === "wrong" ? (
              [
                formatCorrectAnswer(exercise) ? `${t("student.lesson.wrong_prefix")} ${formatCorrectAnswer(exercise)}.` : null,
                exercise.explanation ? tx(exercise.explanation) : null
              ].filter(Boolean).join(" ") || t("student.lesson.wrong_prefix")
            ) : null}
          </div>
          <div className="lesson-bottom">
            {!feedback
              ? <>
                <Button disabled={!isExerciseComplete(exercise, answer)} onClick={check}>{t("student.lesson.check")}</Button>
                {isAdmin && <Button variant="ghost" onClick={skipExercise}>Пропустити →</Button>}
              </>
              : <Button autoFocus onClick={next}>{index + 1 >= lesson.exercises.length ? t("student.lesson.finish") : exercise.button ?? t("student.lesson.next")}</Button>
            }
          </div>
        </>
      )}

      {phase === "final" && lesson.finalSituation && isInteractiveFinal(lesson.finalSituation) && (() => {
        const sit = lesson.finalSituation;
        const step = sit.steps[finalStepIndex];
        const finalImage = sit.imageRef ? asset(sit.imageRef, "images") : undefined;
        return (
          <>
            {(sit.title || sit.description || finalImage) && (
              <div className="final-situation-intro">
                {finalImage && <img className="exercise-image" src={finalImage.src} alt={finalImage.alt ?? ""} loading="lazy" />}
                {sit.title && <h2 className="final-situation-title">{tx(sit.title)}</h2>}
                {sit.description && <p className="final-situation-description">{tx(sit.description)}</p>}
              </div>
            )}
            {finalAttemptFailed && (
              <div className="lesson-feedback wrong">
                {sit.passRequirement ? t("student.app.final_retry_required").replace("{n}", String(sit.passRequirement)) : t("student.app.final_retry")}
              </div>
            )}
            <div className="final-situation-card">
              <span className="badge">{t("student.lesson.step")} {finalStepIndex + 1} / {sit.steps.length}</span>
              <h2 className="final-situation-question">{tx(step.prompt)}</h2>
              <div className="option-list">
                {step.options.map((option, oi) => {
                  const label = option.sk ?? tx(option.text);
                  return (
                    <button
                      key={oi}
                      type="button"
                      className={`option ${finalAnswer === label ? "active" : ""}${finalFeedback && option.correct ? " option--correct" : ""}${finalFeedback && finalAnswer === label && !option.correct ? " option--wrong" : ""}`}
                      onClick={() => !finalFeedback && setFinalAnswer(label)}
                      disabled={!!finalFeedback}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className={`lesson-feedback ${finalFeedback || ""}`}>
              {finalFeedback === "correct"
                ? (finalStepIndex + 1 >= sit.steps.length && sit.successMessage ? tx(sit.successMessage) : t("student.lesson.correct"))
                : null}
              {finalFeedback === "wrong" ? `${t("student.lesson.wrong_prefix")} ${step.options.find((o) => o.correct)?.sk ?? tx(step.options.find((o) => o.correct)?.text)}` : null}
            </div>
            <div className="lesson-bottom">
              {!finalFeedback
                ? <Button disabled={!finalAnswer} onClick={checkFinal}>{t("student.lesson.check")}</Button>
                : <Button autoFocus onClick={advanceFinal}>{finalStepIndex + 1 >= sit.steps.length ? t("student.lesson.finish") : t("student.lesson.next")}</Button>
              }
            </div>
          </>
        );
      })()}

      {phase === "final" && lesson.finalSituation && !isInteractiveFinal(lesson.finalSituation) && (() => {
        const sit = lesson.finalSituation as Exclude<Lesson["finalSituation"], undefined | { type: "interactive_scenario" }>;
        return (
        <>
          <div className="final-situation-card">
            <div className="final-situation-scenario">{sit.scenario}</div>
            <h2 className="final-situation-question">{sit.question}</h2>
            <div className="option-list">
              {sit.options.map((option, oi) => {
                const correctIdx = parseInt(sit.correctAnswer, 10) - 1;
                return (
                  <button
                    key={option}
                    type="button"
                    className={`option ${finalAnswer === option ? "active" : ""}${finalFeedback && oi === correctIdx ? " option--correct" : ""}${finalFeedback && finalAnswer === option && oi !== correctIdx ? " option--wrong" : ""}`}
                    onClick={() => !finalFeedback && setFinalAnswer(option)}
                    disabled={!!finalFeedback}
                  >
                    {option}
                  </button>
                );
              })}
            </div>
          </div>
          <div className={`lesson-feedback ${finalFeedback || ""}`}>
            {finalFeedback === "correct" ? t("student.lesson.correct") : null}
            {finalFeedback === "wrong" ? `${t("student.lesson.wrong_prefix")} ${sit.options[parseInt(sit.correctAnswer, 10) - 1]}` : null}
            {finalFeedback && sit.translation && <div className="final-situation-translation">{sit.translation}</div>}
            {finalFeedback && sit.explanation && <div className="final-situation-explanation">{sit.explanation}</div>}
          </div>
          <div className="lesson-bottom">
            {!finalFeedback
              ? <Button disabled={!finalAnswer} onClick={checkFinal}>{sit.button ?? t("student.lesson.check")}</Button>
              : <Button autoFocus onClick={() => finishLesson(records)}>{t("student.lesson.finish")}</Button>
            }
          </div>
        </>
        );
      })()}

      {phase === "result" && completionData && lesson.resultScreen && (
        <div className="lesson-result-screen">
          <div className="lesson-result-header">
            <div className="lesson-result-emoji">{isNativeApp ? <img src="/brand/mascot-wink.webp" alt="" width="120" height="95" /> : completionData.wrong.length === 0 ? "🏆" : "🎉"}</div>
            {lesson.resultScreen.title ? <h2 className="lesson-result-title">{tx(lesson.resultScreen.title)}</h2> : null}
            {(lesson.resultScreen.text || lesson.resultScreen.subtitle) ? <p className="lesson-result-text">{tx(lesson.resultScreen.text ?? lesson.resultScreen.subtitle)}</p> : null}
            <div className="lesson-result-rewards">
              <div className="lesson-result-xp">+{completionData.xp} XP</div>
              {completionData.crowns > 0 && <Link to="/app/shop" className="lesson-result-crowns"><CrownIcon size={18} /> +{completionData.crowns}</Link>}
            </div>
            {completionData.milestone && (
              <div className="streak-milestone" role="status">
                <Flame size={22} aria-hidden="true" />
                <span>{rewardsCopy[rewardsLang(lang)].milestone(completionData.milestone.days, completionData.milestone.crowns)}{completionData.milestone.days === 30 ? ` ${rewardsCopy[rewardsLang(lang)].comet}` : ""}</span>
              </div>
            )}
            <div className="lesson-result-stats">
              <div className="lesson-result-stat">
                <span className="lesson-result-stat-n">{lesson.resultScreen.newWordsCount ?? lesson.words.length}</span>
                <span className="lesson-result-stat-l">{t("student.lesson.new_words")}</span>
              </div>
              <div className="lesson-result-stat">
                <span className="lesson-result-stat-n">{lesson.resultScreen.exercisesCompleted ?? lesson.exercises.length}</span>
                <span className="lesson-result-stat-l">{t("student.lesson.exercises_label")}</span>
              </div>
              <div className="lesson-result-stat">
                <span className="lesson-result-stat-n">{completionData.correct}/{completionData.total}</span>
                <span className="lesson-result-stat-l">{t("student.lesson.correct_label")}</span>
              </div>
            </div>
          </div>
          {(lesson.resultScreen.nowYouKnow?.length ?? 0) > 0 && (
            <div className="lesson-result-words">
              <h3>{t("student.lesson.now_you_know")}</h3>
              {lesson.resultScreen.nowYouKnow!.map((w, i) => (
                <div key={i} className="lesson-result-word">{w}</div>
              ))}
            </div>
          )}
          {lesson.resultScreen.nextLesson && (
            <div className="lesson-result-next">
              <p>{t("student.lesson.next_lesson")}:</p>
              <h4>{typeof lesson.resultScreen.nextLesson === "string" ? lesson.resultScreen.nextLesson : tx(lesson.resultScreen.nextLesson.title) || lesson.resultScreen.nextLesson.id}</h4>
            </div>
          )}
          {progress.completedLessons.length === 1 && <ReminderOptIn />}
          <div className="lesson-result-actions">
            <Button autoFocus onClick={() => navigate(completionDestination)}>
              {opensTrialAfterLesson ? `${t("student.lesson.open_full_access")} →` : lesson.resultScreen.buttons?.[0] ?? t("student.lesson.continue")}
            </Button>
            <Button variant="secondary" onClick={() => { setAttemptsRemaining(LESSON_ATTEMPTS); setAnswer(""); setFeedback(null); setIndex(0); setTheoryIndex(0); setRecords([]); setFinalAnswer(""); setFinalFeedback(null); setFinalStepIndex(0); setFinalStepResults([]); setFinalStepAnswers([]); setFinalAttemptFailed(false); setCompletionData(null); setPhase(lesson.startScreen || hasLegacyIntro ? "start" : theories.length > 0 ? "theory" : "wordsScreen" in lesson && lesson.wordsScreen ? "words" : "exercise"); }}>{lesson.resultScreen.buttons?.[1] ?? t("student.lesson.repeat_lesson")}</Button>
            {completionData.wrong.length > 0 && <Button variant="ghost" onClick={() => navigate("/app/practice")}>{lesson.resultScreen.mistakesMessage ?? lesson.resultScreen.buttons?.[2] ?? t("student.lesson.practice_mistakes")}</Button>}
          </div>
        </div>
      )}

      {celebration && (
        <div className="lesson-celebrate">
          {Array.from({ length: 22 }, (_, i) => (
            <span
              key={i}
              className="confetti-piece"
              style={{
                left: `${(i / 22) * 100}%`,
                background: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
                "--delay": `${(i * 0.07).toFixed(2)}s`,
                "--dur": `${1.4 + (i % 5) * 0.18}s`,
              } as React.CSSProperties}
            />
          ))}
          <div className="celebrate-card">
            <div className="celebrate-icon"><GuideCharacter mood="celebrate" /></div>
            <div className="celebrate-xp">+{celebration.xp} XP{celebration.crowns > 0 && <span className="celebrate-crowns"><CrownIcon size={20} /> +{celebration.crowns}</span>}</div>
            {celebration.milestone && <p className="streak-milestone"><Flame size={20} aria-hidden="true" /> {rewardsCopy[rewardsLang(lang)].milestone(celebration.milestone.days, celebration.milestone.crowns)}</p>}
            <p className="celebrate-sub">
              {celebration.correct} / {celebration.total} {t("student.lesson.correct_label")}
              {celebration.wrong.length === 0 && ` · ${t("student.lesson.perfect")}`}
            </p>
            {celebration.wrong.length > 0 && (
              <div className="celebrate-mistakes">
                <p className="celebrate-mistakes-title">{t("student.lesson.mistakes")}:</p>
                {celebration.wrong.map((w, i) => (
                  <div key={i} className="celebrate-mistake-row">
                    <span className="celebrate-mistake-q">{w.question}</span>
                    <span className="celebrate-mistake-wrong">{w.userAnswer}</span>
                    <span className="celebrate-mistake-correct">→ {w.correctAnswer}</span>
                  </div>
                ))}
              </div>
            )}
            <button
              type="button"
              className="celebrate-share-btn"
              disabled={sharing}
              onClick={async () => {
                setSharing(true);
                try {
                  const blob = await generateShareCard({ xp: celebration.xp, label: "в цьому уроці", streakDays: progress.streakDays, userName: user.name, correctCount: celebration.correct, totalCount: celebration.total });
                  await shareOrDownloadCard(blob, `Я щойно пройшов урок у SlovakGO! +${celebration.xp} XP ${referralUrl(user.id)}`);
                } finally { setSharing(false); }
              }}
            >
              <Share2 size={16} /> {sharing ? "…" : t("student.lesson.share")}
            </button>
            {progress.completedLessons.length === 1 && <ReminderOptIn />}
            <Button autoFocus onClick={() => navigate(completionDestination)}>
              {opensTrialAfterLesson ? `${t("student.lesson.open_full_access")} →` : t("student.lesson.continue")}
            </Button>
          </div>
        </div>
      )}
    </main>
  );
}

function VocabularyScreen() {
  const { data, user, toggleFavorite } = useStudentData();
  const { t } = useT();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState<"alpha" | "level" | "topic" | "date">("alpha");
  const [groupBy, setGroupBy] = useState<"none" | "topic" | "level">("none");
  const [selectedWord, setSelectedWord] = useState<VocabularyWord | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [visibleCount, setVisibleCount] = useState(30);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => { setVisibleCount(30); }, [filter, query, sort]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || groupBy !== "none") return;
    const observer = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) setVisibleCount((n) => n + 20); },
      { rootMargin: "200px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [groupBy, filter, query, sort]);

  function playWord(word: VocabularyWord) {
    if (!user?.settings.soundEnabled || !word.audioUrl) return;
    audioRef.current?.pause();
    const audio = new Audio(word.audioUrl);
    audioRef.current = audio;
    setPlayingId(word.id);
    audio.play();
    audio.onended = () => setPlayingId(null);
  }

  const allWords = useMemo(() => vocabularyService.build(data.lessons, user ? data.userWords[user.id] : []), [data.lessons, data.userWords, user]);
  const filtered = useMemo(() => vocabularyService.filter(allWords, filter, query), [allWords, filter, query]);
  const sorted = useMemo(() => vocabularyService.sort(filtered, sort), [filtered, sort]);

  if (!user) return <PageSkeleton />;

  const filterLabels: Record<string, string> = {
    all: t("student.vocabulary.filter_all"),
    new: t("student.vocabulary.filter_new"),
    practicing: t("student.vocabulary.filter_practicing"),
    mastered: t("student.vocabulary.filter_mastered"),
    favorite: t("student.vocabulary.filter_favorite"),
    review: t("student.vocabulary.filter_review"),
  };
  const sortKeys = ["alpha", "level", "topic", "date"] as const;
  const groupKeys = ["none", "topic", "level"] as const;

  function renderCard(word: VocabularyWord) {
    return (
      <Card key={word.id} className="word-card word-card--interactive">
        <div className="word-card-main">
          <div className="word-card-content">
            <h3><button type="button" className="word-card-open" onClick={() => setSelectedWord(word)}>{word.sk}</button></h3>
            <p className="word-uk">{word.uk}</p>
            {word.exampleSk && <small>{word.exampleSk}</small>}
          </div>
          <div className="word-card-actions">
            {word.audioUrl && (
              <button type="button" className={`icon-button ${playingId === word.id ? "active" : ""}`}
                onClick={(e) => { e.stopPropagation(); playWord(word); }}>
                <Volume2 size={18} />
              </button>
            )}
            <button type="button" className={`icon-button ${word.favorite ? "active" : ""}`}
              aria-label={t(word.favorite ? "student.experience.unsave_word" : "student.experience.save_word")}
              onClick={(e) => { e.stopPropagation(); toggleFavorite(word.id); }}>
              <Star size={19} />
            </button>
          </div>
        </div>
        <div className="word-card-footer">
          <span className="status-pill">{t(`student.word_status.${word.status}`)}</span>
          <span className="word-meta">{word.topic} · {word.level}</span>
          {word.mistakeCount > 0 && (
            <span className="word-mistakes"><AlertCircle size={12} /> {word.mistakeCount}</span>
          )}
        </div>
      </Card>
    );
  }

  return (
    <main className="page-content vocabulary-page">
      <PageHeader title={t("student.vocabulary.title")} subtitle={t("student.vocabulary.subtitle")} />
      <div className="search-box">
        <Search size={18} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("student.vocabulary.search")} />
      </div>
      <div className="vocab-controls">
        <div className="filter-row">
          {Object.keys(filterLabels).map((item) => {
            const savedCount = item === "favorite" ? allWords.filter((w) => w.favorite).length : 0;
            return (
              <button className={`chip ${filter === item ? "active" : ""}`} type="button" key={item} onClick={() => setFilter(item)}>
                {filterLabels[item]}{item === "favorite" && savedCount > 0 ? ` · ${savedCount}` : ""}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="filter-advanced-btn"
          onClick={() => setShowAdvanced((v) => !v)}
          aria-expanded={showAdvanced}
        >
          <span>{t(`student.vocabulary.sort_${sort}`)} · {t(`student.vocabulary.group_${groupBy}`)}</span>
          <ChevronDown size={13} className={showAdvanced ? "icon-rotate" : ""} />
        </button>
        {showAdvanced && (
          <>
            <div className="filter-row">
              {sortKeys.map((s) => (
                <button className={`chip chip--sm ${sort === s ? "active" : ""}`} type="button" key={s} onClick={() => setSort(s)}>
                  {t(`student.vocabulary.sort_${s}`)}
                </button>
              ))}
            </div>
            <div className="filter-row">
              {groupKeys.map((g) => (
                <button className={`chip chip--sm ${groupBy === g ? "active" : ""}`} type="button" key={g} onClick={() => setGroupBy(g)}>
                  {t(`student.vocabulary.group_${g}`)}
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {sorted.length === 0 && (
        <EmptyState companion
          title={filter === "favorite" ? t("student.vocabulary.empty_saved_title") : t("student.vocabulary.empty_title")}
          text={filter === "favorite" ? t("student.vocabulary.empty_saved_text") : t("student.vocabulary.empty_text")}
        />
      )}

      <div className="word-grid">
        {groupBy === "none"
          ? sorted.slice(0, visibleCount).map(renderCard)
          : vocabularyService.group(sorted, groupBy).flatMap(({ label, words }) => [
            <div key={`g-${label}`} className="word-group-header" role="heading" aria-level={2}>{label}</div>,
            ...words.map(renderCard),
          ])
        }
        {groupBy === "none" && visibleCount < sorted.length && <div ref={sentinelRef} />}
      </div>

      {selectedWord && (
        <Modal className="student-modal" label={t("student.experience.dialog_title")} onClose={() => setSelectedWord(null)}>
          <Card className="modal-card word-detail">
            <div className="word-detail-header">
              <div>
                <h2>{selectedWord.sk}</h2>
                {selectedWord.transcription && (
                  <span className="word-transcription">[{selectedWord.transcription}]</span>
                )}
                <p className="word-uk">{selectedWord.uk}</p>
              </div>
              {selectedWord.audioUrl && (
                <button type="button" className={`icon-button ${playingId === selectedWord.id ? "active" : ""}`}
                  onClick={() => playWord(selectedWord)}>
                  <Volume2 size={22} />
                </button>
              )}
            </div>
            {(selectedWord.exampleSk || selectedWord.exampleUk) && (
              <div className="word-detail-example">
                {selectedWord.exampleSk && <p>{selectedWord.exampleSk}</p>}
                {selectedWord.exampleUk && <p className="muted">{selectedWord.exampleUk}</p>}
              </div>
            )}
            <div className="word-detail-meta">
              <span className="status-pill">{t(`student.word_status.${selectedWord.status}`)}</span>
              <span className="status-pill">{selectedWord.level}</span>
              <span className="status-pill">{selectedWord.topic}</span>
            </div>
            {(selectedWord.mistakeCount > 0 || selectedWord.correctCount > 0) && (
              <div className="word-detail-stats">
                <span>✓ {selectedWord.correctCount}</span>
                <span>✗ {selectedWord.mistakeCount}</span>
              </div>
            )}
            <Button onClick={() => { setSelectedWord(null); navigate("/app/practice"); }}>
              {t("student.vocabulary.detail_train")}
            </Button>
            <Button variant="ghost" onClick={() => setSelectedWord(null)}>
              {t("student.vocabulary.detail_close")}
            </Button>
          </Card>
        </Modal>
      )}
    </main>
  );
}

function PracticeScreen() {
  const { data, user, progress, finishPracticeSession } = useStudentData();
  const { t, lang } = useT();
  const navigate = useNavigate();

  const [phase, setPhase] = useState<"landing" | "session" | "results">("landing");
  const [sessionCount, setSessionCount] = useState<5 | 10 | 15>(10);
  const [types, setTypes] = useState<Set<PracticeType>>(() => new Set<PracticeType>(["translation"]));
  const [timerEnabled, setTimerEnabled] = useState(false);
  const [exercises, setExercises] = useState<PracticeExercise[]>([]);
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState<string | string[]>("");
  const [feedback, setFeedback] = useState<"correct" | "wrong" | null>(null);
  const [countdown, setCountdown] = useState(20);
  const [sessionAnswers, setSessionAnswers] = useState<{ wordId: string; correct: boolean }[]>([]);
  const feedbackRef = useRef<"correct" | "wrong" | null>(null);
  const sessionFinishedRef = useRef(false);
  const [sessionResult, setSessionResult] = useState<{ completedAt: string } | null>(null);
  const timerIdRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => { feedbackRef.current = feedback; }, [feedback]);

  useEffect(() => {
    if (!timerEnabled || phase !== "session") return;
    setCountdown(20);
    const deadline = Date.now() + 20_000;
    timerIdRef.current = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setCountdown(remaining);
      if (remaining === 0) {
        if (timerIdRef.current) { clearInterval(timerIdRef.current); timerIdRef.current = null; }
        if (feedbackRef.current === null) {
          feedbackRef.current = "wrong";
          setSessionAnswers((sa) => [...sa, { wordId: exercises[index]?.wordId ?? "", correct: false }]);
          setFeedback("wrong");
        }
      }
    }, 1000);
    return () => { if (timerIdRef.current) { clearInterval(timerIdRef.current); timerIdRef.current = null; } };
  }, [index, timerEnabled, phase, exercises]);

  if (!user || !progress) return <PageSkeleton />;

  const hasXpBonus = ["trial", "plus", "past_due"].includes(user.subscriptionStatus);
  const xpEarned = hasXpBonus ? 8 : 5;
  const allWords = vocabularyService.build(data.lessons, data.userWords[user.id]);
  const dueCount = srService.dueCount(allWords);
  const dueWords = allWords.filter(
    (w) => w.status !== "mastered" && w.nextReviewAt != null && todayKey(new Date(w.nextReviewAt)) <= todayKey()
  );

  function toggleType(type: PracticeType) {
    setTypes((prev) => {
      if (prev.has(type) && prev.size === 1) return prev;
      const next = new Set(prev);
      if (next.has(type)) next.delete(type); else next.add(type);
      return next;
    });
  }

  // Build mistake exercises from recent wrong answers
  const recentMistakeExercises: PracticeExercise[] = (() => {
    const seen = new Set<string>();
    const result: PracticeExercise[] = [];
    const sorted = [...(progress.mistakes || [])].sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
    for (const m of sorted) {
      if (seen.has(m.exerciseId)) continue;
      seen.add(m.exerciseId);
      const lesson = data.lessons.find((l) => l.id === m.lessonId);
      const exercise = lesson?.exercises.find((e) => e.id === m.exerciseId);
      if (exercise) result.push({ exercise, wordId: exercise.wordIds?.[0] ?? "" });
      if (result.length >= 15) break;
    }
    return result;
  })();

  function startSession() {
    // SR-ordered word selection: due/overdue first, then mistakes, then new
    const adaptiveWords = srService.selectWords(allWords, sessionCount);
    const ex = practiceService.generate(
      adaptiveWords,
      allWords,
      sessionCount,
      types,
      (word) => resolveText(word.translation, lang, "uk") || word.uk
    );
    if (ex.length === 0) return;
    sessionFinishedRef.current = false;
    setSessionResult(null);
    feedbackRef.current = null;
    setExercises(ex);
    setIndex(0);
    setSessionAnswers([]);
    setAnswer("");
    setFeedback(null);
    setPhase("session");
  }

  function startMistakeSession() {
    if (recentMistakeExercises.length === 0) return;
    sessionFinishedRef.current = false;
    setSessionResult(null);
    feedbackRef.current = null;
    setExercises(recentMistakeExercises);
    setIndex(0);
    setSessionAnswers([]);
    setAnswer("");
    setFeedback(null);
    setPhase("session");
  }

  // ── LANDING ────────────────────────────────────────────────────────────────
  if (phase === "landing") {
    const practiceCount = Math.min(sessionCount, allWords.length > 0 ? sessionCount : 0);
    const topicGroups = vocabularyService.group(
      dueWords.length > 0 ? dueWords : allWords.filter((w) => w.status !== "mastered").slice(0, 20),
      "topic"
    );

    return (
      <main className="page-content practice-page">
        <PageHeader
          title={t("student.practice.title")}
          subtitle={`${allWords.length} ${t("student.practice.words_count")}`}
        />

        {allWords.length === 0 ? (
          <EmptyState companion title={t("student.practice.empty_title")} text={t("student.practice.empty_text")} />
        ) : (
          <>
            {/* Due-today banner */}
            {dueCount > 0 && (
              <div className="sr-due-banner">
                <span className="sr-due-icon">⏰</span>
                <strong>{dueCount}</strong>
                <span>{t("student.practice.due_today")}</span>
              </div>
            )}

            {/* Mistake review card */}
            {recentMistakeExercises.length > 0 && (
              <button type="button" className="mistake-mode-card" onClick={startMistakeSession}>
                <div className="mistake-mode-icon"><AlertCircle size={20} /></div>
                <div className="mistake-mode-info">
                  <strong>{t("student.app.mistakes_title")}</strong>
                  <span>{t("student.app.mistakes_count").replace("{n}", String(recentMistakeExercises.length))}</span>
                </div>
              </button>
            )}

            <CompanionNote title={t("student.experience.practice_title")} text={t("student.practice.mistakes_welcome")} />

            {/* Plus XP bonus card */}
            {hasXpBonus && (
              <div className="plus-xp-banner">
                <Zap size={16} />
                <span>{t("student.practice.plus_bonus")}</span>
              </div>
            )}

            <Button onClick={startSession}>
              {t("student.practice.start_btn").replace("{count}", String(practiceCount))}
            </Button>

            <Card>
              <h3>{t("student.practice.settings_title")}</h3>
              <div className="practice-settings">
                <div className="practice-settings-row">
                  <label>{t("student.practice.count_label")}</label>
                  <div className="filter-row">
                    {([5, 10, 15] as const).map((n) => (
                      <button key={n} type="button" className={`chip chip--sm ${sessionCount === n ? "active" : ""}`} onClick={() => setSessionCount(n)}>{n}</button>
                    ))}
                  </div>
                </div>
                <div className="practice-settings-row">
                  <label>{t("student.practice.types_label")}</label>
                  <div className="filter-row">
                    {(["translation", "reverse", "typing"] as const).map((type) => (
                      <button key={type} type="button" className={`chip chip--sm ${types.has(type) ? "active" : ""}`} onClick={() => toggleType(type)}>
                        {t(`student.practice.type_${type}`)}
                      </button>
                    ))}
                  </div>
                </div>
                <label className="toggle-row">
                  <span>{t("student.practice.timer_label")}</span>
                  <input type="checkbox" checked={timerEnabled} onChange={(e) => setTimerEnabled(e.target.checked)} />
                </label>
              </div>
            </Card>


            {topicGroups.length > 0 && (
              <div className="practice-preview-section">
                {topicGroups.map(({ label, words }) => (
                  <div key={label}>
                    <div className="word-group-header">{label}</div>
                    <div className="word-mini-list">
                      {words.map((w) => (
                        <span key={w.id} className={w.nextReviewAt && todayKey(new Date(w.nextReviewAt)) <= todayKey() ? "sr-due-word" : ""}>
                          {w.sk} — {w.uk}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </main>
    );
  }

  // ── SESSION ────────────────────────────────────────────────────────────────
  if (phase === "session") {
    const practiceEx = exercises[index];
    if (!practiceEx) return null;
    const { exercise } = practiceEx;
    const isLast = index === exercises.length - 1;
    const percent = Math.round((index / exercises.length) * 100);
    const wordTopic = allWords.find((w) => w.id === practiceEx.wordId)?.topic ?? "";

    function check() {
      if (feedbackRef.current !== null) return;
      if (timerIdRef.current) { clearInterval(timerIdRef.current); timerIdRef.current = null; }
      const correct = progressService.check(exercise, answer);
      feedbackRef.current = correct ? "correct" : "wrong";
      setSessionAnswers((prev) => [...prev, { wordId: practiceEx.wordId, correct }]);
      setFeedback(correct ? "correct" : "wrong");
    }

    function next() {
      if (isLast) {
        if (sessionFinishedRef.current || sessionAnswers.length !== exercises.length) return;
        sessionFinishedRef.current = true;
        setSessionResult({ completedAt: new Date().toISOString() });
        finishPracticeSession(sessionAnswers);
        setPhase("results");
      } else {
        feedbackRef.current = null;
        setIndex((i) => i + 1);
        setAnswer("");
        setFeedback(null);
      }
    }

    const practiceLabel = `${index + 1} / ${exercises.length}`;

    return (
      <main className="lesson-screen">
        <div className="lesson-top">
          <button type="button" onClick={() => setPhase("landing")} aria-label={t("student.app.back")}><ChevronLeft /></button>
          <ProgressBar value={percent} />
          <div className="lesson-top-right">
            <span className="question-counter">{practiceLabel}</span>
            {timerEnabled && <span className="practice-timer-chip">{countdown}</span>}
          </div>
        </div>
        <Card className="exercise-card">
          <p className="lesson-topic">{wordTopic}</p>
          <h1>{resolveText(exercise.question, lang)}</h1>
          <ExerciseView exercise={exercise} answer={answer} setAnswer={setAnswer} t={t} />
        </Card>
        <div className={`lesson-feedback ${feedback ?? ""}`}>
          {feedback === "correct" && t("student.lesson.correct")}
          {feedback === "wrong" && `${t("student.lesson.wrong_prefix")} ${formatCorrectAnswer(exercise)}.`}
        </div>
        <div className="lesson-bottom">
          {!feedback
            ? <Button disabled={!answer || (Array.isArray(answer) && !answer.length)} onClick={check}>{t("student.lesson.check")}</Button>
            : <Button autoFocus onClick={next}>{isLast ? t("student.lesson.finish") : t("student.lesson.next")}</Button>
          }
        </div>
      </main>
    );
  }

  // ── RESULTS ────────────────────────────────────────────────────────────────
  const correctCount = sessionAnswers.filter((a) => a.correct).length;
  const total = sessionAnswers.length;
  const accuracy = total > 0 ? Math.round((correctCount / total) * 100) : 0;

  return (
    <main className="page-content">
      <PageHeader title={t("student.practice.results_title")} />
      <Card className="result-card">
        <GuideCharacter className="result-companion" mood="celebrate" />
        <div className="result-xp-row">
          <h2>+{xpEarned} XP</h2>
          {hasXpBonus && <span className="plus-xp-chip">{t("student.practice.plus_bonus")}</span>}
        </div>
        {sessionResult && <>
          <p className="practice-recovery-result"><CheckCircle2 size={18} /> {t("student.practice.session_complete")}</p>
          <p>{t("student.practice.completed_on")} {new Date(sessionResult.completedAt).toLocaleDateString(lang === "uk" ? "uk-UA" : lang, { timeZone: "Europe/Bratislava", day: "numeric", month: "long" })}</p>
        </>}
        <p>{correctCount} / {total} {t("student.practice.results_correct")} · {accuracy}%</p>
      </Card>
      <Card>
        <h3>{t("student.practice.results_words")}</h3>
        <div className="practice-results-list">
          {sessionAnswers.map(({ wordId, correct }, i) => {
            const word = allWords.find((w) => w.id === wordId);
            const nextReview = data.userWords[user.id]?.find((w) => w.wordId === wordId)?.nextReviewAt;
            const nextDay = nextReview ? new Date(nextReview).toLocaleDateString(lang === "uk" ? "uk-UA" : lang, { timeZone: "Europe/Bratislava", month: "short", day: "numeric" }) : null;
            return (
              <div key={`${wordId}-${i}`} className="practice-result-word">
                <span className={correct ? "correct-mark" : "wrong-mark"}>{correct ? "✓" : "✗"}</span>
                <span>{word?.sk}</span>
                <span className="word-meta">{word?.uk}</span>
                {nextDay && <span className="sr-next-date">{t("student.practice.next_review")} {nextDay}</span>}
              </div>
            );
          })}
        </div>
      </Card>
      <Button onClick={() => setPhase("landing")}>{t("student.practice.results_repeat")}</Button>
      <Button variant="ghost" onClick={() => navigate("/app/path")}>{t("student.practice.results_home")}</Button>
    </main>
  );
}

function LeaderboardScreen() {
  const { data, user, progress } = useStudentData();
  const { t, lang } = useT();
  const weekSeconds = useWeekTimer();
  const [tab, setTab] = useState<"all" | "ua" | "history">("all");
  const [flashIds, setFlashIds] = useState<Map<string, "up" | "down">>(new Map());
  const prevWeekIdRef = useRef<string | null>(null);
  const [serverEntries, setServerEntries] = useState<LeaderboardEntry[] | null>(null);
  const [serverWeekId, setServerWeekId] = useState<string | null>(null);

  useEffect(() => {
    apiClient.getLeaderboard()
      .then((d) => {
        setServerEntries(d.entries.map(e => ({ ...e, avatar: e.avatar ?? undefined })));
        setServerWeekId(d.weekId);
      })
      .catch(() => undefined);
  }, []);

  const entries = useMemo(() => serverEntries ?? [], [serverEntries]);
  const weekId = serverWeekId ?? data.leaderboard.weekId;

  // Flash rows that moved when week transitions
  useEffect(() => {
    if (prevWeekIdRef.current !== null && prevWeekIdRef.current !== weekId) {
      const map = new Map<string, "up" | "down">();
      entries.forEach((e) => {
        if (e.movement === "up" || e.movement === "down") map.set(e.userId, e.movement);
      });
      setFlashIds(map);
      const tid = setTimeout(() => setFlashIds(new Map()), 1200);
      return () => clearTimeout(tid);
    }
    prevWeekIdRef.current = weekId;
  }, [weekId, entries]);

  const userXp = progress?.xpWeekly ?? 0;
  const userLeague = leaderboardService.leagueFor(userXp);
  const xpToNext = leaderboardService.xpToNextLeague(userXp);
  const leagueProgress = leaderboardService.progressInLeague(userXp);

  const { podiumOrder, rest } = useMemo(() => {
    const f = tab === "ua" ? entries.filter((e) => e.country === "UA") : entries;
    const t3 = f.slice(0, 3);
    const po = [t3[1], t3[0], t3[2]].filter((e): e is LeaderboardEntry => !!e);
    const r = f.slice(3);
    return { podiumOrder: po, rest: r };
  }, [tab, entries]);

  function leaderRow(entry: LeaderboardEntry, showLeagueChange = true) {
    const flash = flashIds.get(entry.userId);
    return (
      <div
        key={entry.userId}
        className={`leader-row${entry.userId === user?.id ? " me" : ""}${flash ? ` movement-flash--${flash}` : ""}`}
      >
        <span className="leader-rank">{entry.rank}</span>
        <UserAvatar className="leader-avatar" name={entry.name} avatar={entry.avatar} photo={entry.photo} frame={entry.frame} size={36} />
        <span className="leader-name">
          {entry.name}
          {entry.country === "UA" && <span className="country-flag"> 🇺🇦</span>}
        </span>
        <span className="leader-xp">{entry.xpWeekly} XP</span>
        {showLeagueChange && entry.leagueChange
          ? <span className={`league-change league-change--${entry.leagueChange}`}>{t(`student.leaderboard.${entry.leagueChange}`)}</span>
          : entry.movement && (
            <span className={`leader-movement movement--${entry.movement}`}>
              {entry.movement === "up" ? "↑" : entry.movement === "down" ? "↓" : "→"}
            </span>
          )
        }
      </div>
    );
  }

  return (
    <main className="page-content">
      <PageHeader title={t("student.leaderboard.title")} subtitle={`${t(`student.league.${userLeague}`)} · ${formatWeekTimer(weekSeconds)} ${t("student.leaderboard.timer_prefix")}`} />

      <Card className="league-card">
        <div className="league-card-top">
          <span className={`league-badge league-badge--${userLeague.toLowerCase()}`}>{t(`student.league.${userLeague}`)}</span>
          <span className="leader-header-xp">{userXp} {t("student.leaderboard.weekly_xp")}</span>
        </div>
        <div className="league-bar-wrap">
          <div className="league-bar" style={{ width: `${leagueProgress}%` }} />
        </div>
        <p className="league-hint">
          {xpToNext !== null ? `${t("student.leaderboard.league_up")}: ${xpToNext} XP` : t("student.leaderboard.league_top")}
        </p>
        <p className="league-crowns-hint"><CrownIcon size={14} /> {rewardsCopy[rewardsLang(lang)].leagueHint}</p>
      </Card>

      {/* Tabs */}
      <div className="leader-tabs">
        {(["all", "ua", "history"] as const).map((key) => (
          <button key={key} className={`chip${tab === key ? " chip--active" : ""}`} onClick={() => setTab(key)}>
            {t(`student.leaderboard.tab_${key}`)}
          </button>
        ))}
      </div>

      {tab === "history" ? (
        <>
          {data.leaderboard.history && data.leaderboard.history.length > 0
            ? [...data.leaderboard.history].reverse().map((snapshot) => (
              <details key={snapshot.weekId} className="history-week">
                <summary className="history-week-summary">
                  {snapshot.weekId} · {t("student.app.participants").replace("{n}", String(snapshot.entries.length))}
                </summary>
                <Card>
                  {snapshot.entries.slice(0, 5).map((entry) => (
                    <div className={`leader-row${entry.userId === user?.id ? " me" : ""}`} key={entry.userId}>
                      <span className="leader-rank">{entry.rank}</span>
                      <UserAvatar className="leader-avatar" name={entry.name} avatar={entry.avatar} photo={entry.photo} frame={entry.frame} size={36} />
                      <span className="leader-name">{entry.name}</span>
                      <span className="leader-xp">{entry.xpWeekly} XP</span>
                      {entry.movement && (
                        <span className={`leader-movement movement--${entry.movement}`}>
                          {entry.movement === "up" ? "↑" : entry.movement === "down" ? "↓" : "→"}
                        </span>
                      )}
                    </div>
                  ))}
                </Card>
              </details>
            ))
            : <EmptyState companion title={t("student.leaderboard.history_empty_title")} text={t("student.leaderboard.history_empty_text")} />
          }
        </>
      ) : (
        <>
          {/* Podium top 3 */}
          <div className="podium">
            {podiumOrder.map((entry) => (
              <Card key={entry.userId} className={`podium-card rank-${entry.rank}${entry.userId === user?.id ? " me" : ""}`}>
                <div className={`podium-medal medal--${entry.rank === 1 ? "gold" : entry.rank === 2 ? "silver" : "bronze"}`}><Medal size={22} /></div>
                <UserAvatar className="podium-avatar" name={entry.name} avatar={entry.avatar} photo={entry.photo} frame={entry.frame} size={44} />
                <strong className="podium-name">{entry.name}</strong>
                <span className="podium-xp">{entry.xpWeekly} XP</span>
                {entry.leagueChange && (
                  <span className={`league-change league-change--${entry.leagueChange}`}>{t(`student.leaderboard.${entry.leagueChange}`)}</span>
                )}
              </Card>
            ))}
          </div>

          {/* List 4+ */}
          {rest.length > 0 && <Card>{rest.map((entry) => leaderRow(entry))}</Card>}
        </>
      )}
    </main>
  );
}

function StudyHeatmap({ xpHistory }: { xpHistory: Record<string, number> | undefined }) {
  const { t } = useT();
  const today = new Date();
  const cells = Array.from({ length: 56 }, (_, i) => {
    const d = new Date(today);
    d.setDate(d.getDate() - (55 - i));
    const key = d.toISOString().slice(0, 10);
    const xp = xpHistory?.[key] ?? 0;
    const level = xp === 0 ? 0 : xp < 10 ? 1 : xp < 25 ? 2 : xp < 50 ? 3 : 4;
    return { key, xp, level };
  });
  return (
    <Card className="heatmap-card">
      <div className="heatmap-header">
        <strong>{t("student.app.activity_weeks")}</strong>
        <span className="heatmap-legend">
          {[0, 1, 2, 3, 4].map((l) => <span key={l} className={`heatmap-cell level-${l}`} />)}
        </span>
      </div>
      <div className="heatmap-grid">
        {cells.map(({ key, xp, level }) => (
          <div key={key} className={`heatmap-cell level-${level}`} title={`${key}: ${xp} XP`} />
        ))}
      </div>
    </Card>
  );
}

const dateLocale: Record<Locale, string> = { uk: "uk-UA", ru: "ru-RU", sk: "sk-SK", en: "en-IE" };

function buildDailyXp(xpDailyHistory: Record<string, number> | undefined, locale: string): { label: string; value: number }[] {
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - i));
    const key = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString(locale, { weekday: "short" });
    return { label, value: xpDailyHistory?.[key] ?? 0 };
  });
}

function ProfileScreen() {
  const navigate = useNavigate();
  const { user, progress, data, logout, updateUser } = useStudentData();
  const { t, lang } = useT();
  const [modal, setModal] = useState<"streak" | "avatar" | "logout" | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [referralCopied, setReferralCopied] = useState(false);
  const [sharingProgress, setSharingProgress] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  if (!user || !progress) return <PageSkeleton />;
  const words = vocabularyService.build(data.lessons, data.userWords[user.id]);
  const levelLessons = lessonService.byLevel(data.lessons, user.level);
  const isLevelComplete = levelLessons.length > 0 && levelLessons.every((l) => progress.completedLessons.includes(l.id));
  const masteredCount = words.filter((w) => w.status === "mastered").length;
  const dailyXp = buildDailyXp(progress.xpDailyHistory, dateLocale[lang]);
  const maxXp = Math.max(...dailyXp.map((d) => d.value), 1);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = 128; canvas.height = 128;
        const ctx = canvas.getContext("2d")!;
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        const sx = (img.naturalWidth - side) / 2;
        const sy = (img.naturalHeight - side) / 2;
        ctx.drawImage(img, sx, sy, side, side, 0, 0, 128, 128);
        setAvatarPreview(canvas.toDataURL("image/jpeg", 0.85));
        setModal("avatar");
      };
      img.src = ev.target?.result as string;
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  }

  return (
    <div className="profile-page">
      <div className="profile-hero">
        <div className="profile-hero-info">
          <button className="avatar-wrap" type="button" onClick={() => fileRef.current?.click()} aria-label={t("student.profile.avatar_title")}>
            <UserAvatar className="profile-avatar" name={user.name} avatar={user.avatar} frame={user.frame} size={68} />
            <span className="avatar-edit"><Camera size={13} /></span>
          </button>
          <input ref={fileRef} type="file" accept="image/*" className="sr-only" onChange={handleFileChange} />
          <div>
            <h1>{user.name}</h1>
            <div className="profile-hero-meta">
              <span className="status-pill">{user.level}</span>
              <span className={`sub-badge sub-badge--${user.subscriptionStatus}`}>{t(`student.subscription.${user.subscriptionStatus}`)}</span>
            </div>
          </div>
        </div>
        <button type="button" className="icon-button" onClick={() => navigate("/app/settings")} aria-label={t("student.settings.title")}>
          <Settings size={20} />
        </button>
      </div>

      <div className="page-content">
        <div className="stats-grid">
          <Card className="stat-card" onClick={() => setModal("streak")}>
            <Flame size={22} color="var(--orange)" />
            <strong>{progress.streakDays}</strong>
            <span>{t("student.profile.stat_streak")}</span>
          </Card>
          <Card className="stat-card">
            <Zap size={22} color="var(--purple)" />
            <strong>{progress.xpTotal}</strong>
            <span>{t("student.profile.stat_xp")}</span>
          </Card>
          <Card className="stat-card" onClick={() => navigate("/app/path")}>
            <BookOpen size={22} color="var(--purple)" />
            <strong>{progress.completedLessons.length}</strong>
            <span>{t("student.profile.stat_lessons")}</span>
          </Card>
          <Card className="stat-card" onClick={() => navigate("/app/vocabulary")}>
            <Star size={22} color="var(--yellow-strong)" />
            <strong>{masteredCount}</strong>
            <span>{t("student.profile.stat_words")}</span>
          </Card>
        </div>

        <Card className="xp-chart-card">
          <div className="xp-chart-header">
            <div className="xp-chart-title"><Zap size={18} color="var(--purple)" /><strong>{progress.xpTotal}</strong><span>{t("student.profile.stat_xp")}</span></div>
            <span className="xp-week-label">{progress.xpWeekly} {t("student.profile.stat_xp_weekly")}</span>
          </div>
          <div className="xp-chart">
            {dailyXp.map((day, i) => (
              <div key={i} className="xp-bar-col">
                <div className="xp-bar-wrap">
                  <div className="xp-bar" style={{ height: `${Math.round(day.value / maxXp * 100)}%` }} />
                </div>
                <span className="xp-bar-label">{day.label}</span>
              </div>
            ))}
          </div>
        </Card>

        <StudyHeatmap xpHistory={progress.xpDailyHistory} />

        <Card className="sub-card">
          <div className="sub-row">
            <div className="sub-info">
              <p className="sub-goal">{user.goal || t("student.profile.goal_empty")}</p>
              <div className="sub-meta">
                <span className={`sub-badge sub-badge--${user.subscriptionStatus}`}>{t(`student.subscription.${user.subscriptionStatus}`)}</span>
                {user.subscriptionStatus === "trial" && user.trialEndsAt && (
                  <span className="sub-date">до {new Date(user.trialEndsAt).toLocaleDateString(dateLocale[lang])}</span>
                )}
                {user.subscriptionStatus === "plus" && user.subExpiresAt && (
                  <span className="sub-date">до {new Date(user.subExpiresAt).toLocaleDateString(dateLocale[lang], { day: "2-digit", month: "2-digit", year: "numeric" })}</span>
                )}
              </div>
            </div>
            {user.subscriptionStatus === "plus"
              ? <Button variant="secondary" onClick={async () => {
                if (isNativeApp) { if (user.billingProvider === "app_store") await manageAppStoreSubscription().catch(() => undefined); else navigate("/app/shop"); return; }
                try { const { url } = await apiClient.openCustomerPortal(); await openExternalUrl(url); } catch { return; }
              }}>{t("student.app.manage")}</Button>
              : <Button variant="secondary" onClick={() => navigate("/app/shop")}>Plus →</Button>
            }
          </div>
        </Card>

        {!isNativeApp && <Card className="referral-card">
          <div className="referral-card-header">
            <div className="referral-card-icon"><Users size={20} /></div>
            <div>
              <div className="referral-card-title">{t("student.profile.referral_title")}</div>
              <div className="referral-card-text">{t("student.profile.referral_text")}</div>
            </div>
          </div>
          <div className="referral-link-row">
            <span className="referral-link-url">{referralUrl(user.id)}</span>
            {referralCopied
              ? <span className="referral-copied">{t("student.profile.referral_copied")}</span>
              : <button type="button" className="referral-copy-btn" onClick={async () => {
                try { await navigator.clipboard.writeText(referralUrl(user.id)); } catch { return; }
                setReferralCopied(true);
                setTimeout(() => setReferralCopied(false), 2000);
              }}>
                <Link2 size={13} /> {t("student.profile.referral_copy")}
              </button>
            }
          </div>
          <button type="button" className="referral-share-btn" onClick={() => {
            const url = referralUrl(user.id);
            if (navigator.share) {
              navigator.share({ title: "SlovakGO", text: t("student.profile.referral_share_text"), url }).catch(() => undefined);
            } else {
              navigator.clipboard.writeText(url).catch(() => undefined);
              setReferralCopied(true);
              setTimeout(() => setReferralCopied(false), 2000);
            }
          }}>
            <Share2 size={15} /> {t("student.profile.referral_share_link")}
          </button>
        </Card>}

        <Card className="settings-section support-section-card">
          <h3 className="settings-section-title" style={{ marginTop: 0, marginBottom: "12px", fontSize: "1.1rem" }}>{t("student.app.support")}</h3>
          <p style={{ margin: "0 0 16px", fontSize: "0.875rem", color: "var(--muted)", lineHeight: 1.5 }}>
            {t("student.app.support_text")}
          </p>
          <SupportWidget />
        </Card>

        <button
          type="button"
          className="share-progress-btn"
          disabled={sharingProgress}
          onClick={async () => {
            setSharingProgress(true);
            try {
              const blob = await generateShareCard({ xp: progress.xpWeekly, label: "цього тижня", streakDays: progress.streakDays, userName: user.name });
              await shareOrDownloadCard(blob, `Я вивчаю словацьку у SlovakGO! ${progress.xpWeekly} XP цього тижня ${referralUrl(user.id)}`);
            } finally { setSharingProgress(false); }
          }}
        >
          <Share2 size={16} /> {sharingProgress ? "…" : t("student.profile.share_progress")}
        </button>

        {isLevelComplete && (
          <Card className="certificate-card">
            <div className="certificate-info">
              <Medal size={28} color="var(--purple)" />
              <div>
                <strong>{t("student.profile.certificate_title")}</strong>
                <p>{t("student.profile.certificate_hint").replace("{level}", user.level)}</p>
              </div>
            </div>
            <Button variant="secondary" onClick={() => downloadCertificate(user.name, user.level)}>
              <Download size={16} />
              {t("student.profile.certificate_btn")}
            </Button>
          </Card>
        )}

        <div className="profile-actions-grid">
          <Button variant="secondary" onClick={() => navigate("/placement-test")}><CheckCircle2 size={16} />{t("student.profile.btn_placement")}</Button>
          <Button variant="secondary" onClick={() => navigate("/app/levels")}><Layers size={16} />{t("student.profile.btn_levels")}</Button>
          <Button variant="secondary" onClick={() => navigate("/app/shop")}><ShoppingBag size={16} />{t("student.profile.btn_shop")}</Button>
          <Button variant="danger" onClick={() => setModal("logout")}><LogOut size={16} />{t("student.profile.btn_logout")}</Button>
        </div>
      </div>

      {modal === "streak" && (
        <Modal className="student-modal" label={t("student.experience.dialog_title")} onClose={() => setModal(null)}>
          <Card className="profile-modal">
            <Flame size={44} color="var(--orange)" />
            <strong className="modal-big-num">{progress.streakDays}</strong>
            <p>{t("student.profile.streak_modal_text")}</p>
            <Button variant="ghost" onClick={() => setModal(null)}>{t("student.profile.avatar_cancel")}</Button>
          </Card>
        </Modal>
      )}

      {modal === "avatar" && avatarPreview && (
        <Modal className="student-modal" label={t("student.experience.dialog_title")} onClose={() => { setModal(null); setAvatarPreview(null); }}>
          <Card className="profile-modal">
            <h2>{t("student.profile.avatar_title")}</h2>
            <img className="avatar-preview" src={avatarPreview} alt="preview" />
            <Button onClick={() => { updateUser({ avatar: avatarPreview }); setModal(null); setAvatarPreview(null); }}>
              {t("student.profile.avatar_save")}
            </Button>
            <Button variant="ghost" onClick={() => { setModal(null); setAvatarPreview(null); }}>
              {t("student.profile.avatar_cancel")}
            </Button>
          </Card>
        </Modal>
      )}

      {modal === "logout" && (
        <Modal className="student-modal" label={t("student.experience.dialog_title")} onClose={() => setModal(null)}>
          <Card className="profile-modal">
            <h2>{t("student.profile.logout_confirm_title")}</h2>
            <p>{t("student.profile.logout_confirm_text")}</p>
            <Button variant="danger" onClick={logout}>{t("student.profile.logout_confirm_btn")}</Button>
            <Button variant="ghost" onClick={() => setModal(null)}>{t("student.profile.logout_cancel")}</Button>
          </Card>
        </Modal>
      )}
    </div>
  );
}

function SupportWidget({ variant = "secondary" }: { variant?: "primary" | "secondary" | "ghost" }) {
  const { t } = useT();
  const [supportOpen, setSupportOpen] = useState(false);
  const [supportTopic, setSupportTopic] = useState("question");
  const [supportMsg, setSupportMsg] = useState("");
  const [supportLoading, setSupportLoading] = useState(false);
  const [supportSent, setSupportSent] = useState(false);
  const [supportError, setSupportError] = useState("");

  async function submitSupport() {
    if (!supportMsg.trim()) { setSupportError(t("student.app.support_empty")); return; }
    setSupportLoading(true); setSupportError("");
    try {
      await apiClient.sendSupportMessage(supportTopic, supportMsg.trim());
      setSupportSent(true);
      setTimeout(() => { setSupportOpen(false); setSupportSent(false); setSupportMsg(""); setSupportTopic("question"); }, 3000);
    } catch (err: unknown) {
      setSupportError((err as { message?: string }).message || t("student.app.support_failed"));
    } finally {
      setSupportLoading(false);
    }
  }

  return (
    <>
      <Button variant={variant} onClick={() => { setSupportOpen(true); setSupportSent(false); setSupportError(""); }}>
        <MessageSquare size={16} /> {t("student.app.support_write")}
      </Button>

      {supportOpen && (
        <Modal className="student-modal" label={t("student.experience.dialog_title")} onClose={() => { setSupportOpen(false); setSupportSent(false); setSupportError(""); }}>
          <Card className="profile-modal support-modal">
            <h2 className="support-modal-title">
              <MessageSquare size={20} />
              {t("student.app.support_write")}
            </h2>
            {supportSent ? (
              <div className="support-sent">
                <CheckCircle2 size={36} color="var(--green)" />
                <p>{t("student.app.support_sent")}</p>
              </div>
            ) : (
              <>
                <div className="support-field">
                  <label className="support-label">{t("student.app.support_topic")}</label>
                  <select
                    className="support-select"
                    value={supportTopic}
                    onChange={e => setSupportTopic(e.target.value)}
                  >
                    <option value="bug">{t("student.app.support_bug")}</option>
                    <option value="question">{t("student.app.support_question")}</option>
                    <option value="other">{t("student.app.support_other")}</option>
                  </select>
                </div>
                <div className="support-field">
                  <label className="support-label">{t("student.app.support_message")}</label>
                  <textarea
                    className="support-textarea"
                    rows={5}
                    placeholder={t("student.app.support_placeholder")}
                    value={supportMsg}
                    onChange={e => { setSupportMsg(e.target.value); setSupportError(""); }}
                  />
                  <span className="support-char-count">{supportMsg.length}/2000</span>
                </div>
                {supportError && <p className="field-error">{supportError}</p>}
                <Button onClick={submitSupport} disabled={supportLoading || !supportMsg.trim()}>
                  {supportLoading ? t("student.app.sending") : t("student.app.send")}
                </Button>
                <Button variant="ghost" onClick={() => { setSupportOpen(false); setSupportError(""); }}>
                  {t("student.app.cancel")}
                </Button>
              </>
            )}
          </Card>
        </Modal>
      )}
    </>
  );
}

function SettingsScreen() {
  const { user, updateUser, logout } = useStudentData();
  const navigate = useNavigate();
  const { t, lang } = useT();
  const [name, setName] = useState(user?.name || "");
  const [email, setEmail] = useState(user?.email || "");
  const [goal, setGoal] = useState(user?.goal || "");
  const [notifications, setNotifications] = useState(user?.settings.notificationsEnabled ?? true);
  const sound = user?.settings.soundEnabled ?? true;
  const haptics = user?.settings.hapticsEnabled ?? true;
  const [reminderTime, setReminderTime] = useState(user?.settings.reminderTime ?? "");
  const [reminderSaved, setReminderSaved] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [emailError, setEmailError] = useState("");
  const [emailSaved, setEmailSaved] = useState(false);
  const [emailPassword, setEmailPassword] = useState("");
  const [pwExpanded, setPwExpanded] = useState(false);
  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [pwError, setPwError] = useState("");
  const [pwSuccess, setPwSuccess] = useState(false);
  const [pwLoading, setPwLoading] = useState(false);
  const [modal, setModal] = useState<"deactivate" | "delete" | null>(null);
  const [deleteEmail, setDeleteEmail] = useState("");
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState("");

  const [deferredPrompt, setDeferredPrompt] = useState<any>((window as any).deferredPrompt || null);
  const [isIOS, setIsIOS] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);

  useEffect(() => {
    const userAgent = window.navigator.userAgent;
    const ios = /Macintosh/i.test(userAgent) && navigator.maxTouchPoints > 0 || /iPad|iPhone|iPod/.test(userAgent);
    setIsIOS(ios);

    const standalone = window.matchMedia("(display-mode: standalone)").matches || (window.navigator as any).standalone;
    setIsStandalone(standalone);

    const handlePrompt = () => {
      setDeferredPrompt((window as any).deferredPrompt);
    };

    window.addEventListener("pwa-install-available", handlePrompt);
    return () => {
      window.removeEventListener("pwa-install-available", handlePrompt);
    };
  }, []);

  async function handleInstallPWA() {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    console.log(`[PWA] User choice in Settings: ${outcome}`);
    (window as any).deferredPrompt = null;
    setDeferredPrompt(null);
  }

  if (!user) return <PageSkeleton />;

  async function saveProfile() {
    const trimmedEmail = email.trim().toLowerCase();
    if ((user!.authProvider === "google" || user!.authProvider === "apple") && trimmedEmail !== user!.email.toLowerCase()) {
      setEmailError(t("student.app.email_google"));
      return;
    }
    if (trimmedEmail !== user!.email.toLowerCase()) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        setEmailError(t("student.settings.email_invalid"));
        return;
      }
      try {
        if (!emailPassword) { setEmailError(t("student.settings.password_current")); return; }
        await apiClient.changeEmail(trimmedEmail, emailPassword);
        setEmailSaved(true);
        setEmailError("");
        setEmailPassword("");
        setTimeout(() => setEmailSaved(false), 2500);
        updateUser({ email: trimmedEmail, name, goal });
      } catch (err: unknown) {
        const e = err as { status?: number };
        setEmailError(e.status === 409 ? t("student.settings.email_taken") : t("student.settings.email_invalid"));
        return;
      }
    } else {
      updateUser({ name, goal });
      setProfileSaved(true);
      setTimeout(() => setProfileSaved(false), 2500);
    }
  }

  function changeLanguage(code: "uk" | "ru" | "sk" | "en") {
    setGuestLanguage(code);
    saveSettings({ language: code });
  }

  function saveSettings(patch: Partial<UserSettings>) {
    const state = useAppStore.getState();
    const current = selectCurrentUser(state.data, state.currentUserId);
    if (current) updateUser({ settings: { ...current.settings, ...patch } });
  }

  async function submitPasswordChange() {
    if (newPw !== confirmPw) { setPwError(t("student.settings.password_mismatch")); return; }
    if (newPw.length < 8) { setPwError(t("student.settings.password_short")); return; }
    setPwError(""); setPwLoading(true);
    try {
      await apiClient.changePassword(currentPw, newPw);
      setPwSuccess(true);
      setCurrentPw(""); setNewPw(""); setConfirmPw("");
      setTimeout(() => { setPwSuccess(false); setPwExpanded(false); }, 2500);
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      setPwError(e.status === 422 ? t("student.settings.password_wrong") : (e.message || t("student.app.error")));
    } finally {
      setPwLoading(false);
    }
  }



  async function handleDeactivate() {
    setActionLoading(true); setActionError("");
    try {
      await apiClient.deactivateAccount();
      logout();
    } catch (err: unknown) {
      setActionError((err as { message?: string }).message || t("student.app.error"));
      setActionLoading(false);
    }
  }

  async function handleDelete() {
    if (deleteEmail.trim().toLowerCase() !== user!.email.toLowerCase()) {
      setActionError(t("student.settings.email_invalid"));
      return;
    }
    setActionLoading(true); setActionError("");
    try {
      await apiClient.deleteAccount(deleteEmail.trim());
      logout();
    } catch (err: unknown) {
      setActionError((err as { message?: string }).message || t("student.app.error"));
      setActionLoading(false);
    }
  }

  return (
    <main className="page-content settings-page">
      <PageHeader
        title={t("student.settings.title")}
        action={
          <button type="button" className="back-btn" onClick={() => navigate("/app/profile")} aria-label={nativeCopy[lang].back}>
            <ChevronLeft size={20} />
          </button>
        }
      />

      <section className="settings-section">
        <h3 className="settings-section-title">{t("student.settings.section_profile")}</h3>
        <Card className="form-stack">
          <Field label={t("student.settings.name")} value={name} onChange={(e) => setName(e.target.value)} />
          <div>
            <Field
              label={t("student.settings.email")}
              value={email}
              disabled={user.authProvider === "google" || user.authProvider === "apple"}
              onChange={(e) => { setEmail(e.target.value); setEmailError(""); setEmailSaved(false); }}
            />
            {(user.authProvider === "google" || user.authProvider === "apple") && <p className="muted sm">{t("student.app.email_managed").replace("{provider}", user.authProvider === "apple" ? "Apple" : "Google")}</p>}
            {user.authProvider !== "google" && user.authProvider !== "apple" && email.trim().toLowerCase() !== user.email.toLowerCase() && (
              <Field type="password" label={t("student.settings.password_current")} value={emailPassword} onChange={(e) => setEmailPassword(e.target.value)} />
            )}
            {emailError && <p className="field-error">{emailError}</p>}
            {emailSaved && <p className="field-success">{t("student.settings.email_saved")}</p>}
          </div>
          <Field label={t("student.settings.goal")} value={goal} onChange={(e) => setGoal(e.target.value)} />
          <Button onClick={saveProfile}>
            {profileSaved ? t("student.settings.saved") : t("student.settings.save")}
          </Button>
        </Card>
      </section>

      <section className="settings-section">
        <h3 className="settings-section-title">{t("student.settings.section_language")}</h3>
        <Card>
          <div className="lang-picker">
            {(["uk", "ru", "sk", "en"] as const).map((code) => (
              <button
                key={code}
                type="button"
                className={`lang-btn${lang === code ? " lang-btn--active" : ""}`}
                aria-pressed={lang === code}
                onClick={() => changeLanguage(code)}
              >
                {t(`student.settings.lang_${code}`)}
              </button>
            ))}
          </div>
          {isNativeApp && <p className="native-setting-note">{nativeCopy[lang].languageHint}</p>}
        </Card>
      </section>

      {isNativeApp && <NativeNotificationSettings user={user} onChange={saveSettings} />}
      <section className="settings-section">
        <h3 className="settings-section-title">{isNativeApp ? nativeCopy[lang].appearance : t("student.settings.section_notifications")}</h3>
        <Card className="form-stack">
          {!isNativeApp && <>
          <label className="toggle-row">
            <input
              type="checkbox"
              checked={notifications}
              onChange={async (e) => {
                const enabled = e.target.checked;
                if (!enabled) {
                  setNotifications(false);
                  updateUser({ settings: { ...user!.settings, notificationsEnabled: false } });
                  apiClient.saveFcmToken(null).catch(() => undefined);
                  // We don't have revokeFcmToken anymore, just ignoring it on the client is enough
                  // since we removed it from the backend via saveFcmToken(null).
                  return;
                }

                // Check if Notifications are supported
                if (!("Notification" in window)) {
                  alert("Цей браузер не підтримує пуш-повідомлення. На iPhone/iPad потрібно додати додаток на 'Екран Домівка' (через кнопку Поділитися).");
                  e.target.checked = false;
                  return;
                }

                try {
                  const permission = await Notification.requestPermission();

                  if (permission !== "granted") {
                    setNotifications(false);
                    e.target.checked = false;
                    alert("Сповіщення заблоковані. Будь ласка, дозвольте їх у налаштуваннях браузера або телефону.");
                    return;
                  }

                  // Permission granted! Now load FCM and get token
                  setNotifications(true);
                  updateUser({ settings: { ...user!.settings, notificationsEnabled: true } });
                  const result = await requestFcmToken();

                  if (result && result.token) {
                    await apiClient.saveFcmToken(result.token).catch(() => undefined);
                  } else {
                    setNotifications(false);
                    updateUser({ settings: { ...user!.settings, notificationsEnabled: false } });
                    alert(result?.error || "Не вдалося підключити пуш-повідомлення до сервера.");
                  }
                } catch {
                  setNotifications(false);
                  updateUser({ settings: { ...user!.settings, notificationsEnabled: false } });
                  alert("Помилка при налаштуванні сповіщень.");
                }
              }}
            />
            {t("student.settings.notifications")}
          </label>
          {notifications && (
            <div className="reminder-row">
              <span className="reminder-label">{t("student.settings.reminder_label")}</span>
              <div className="reminder-control">
                <input
                  type="time"
                  className="reminder-time-input"
                  value={reminderTime}
                  onChange={async (e) => {
                    const time = e.target.value;
                    setReminderTime(time);
                    updateUser({ settings: { ...user!.settings, reminderTime: time || undefined } });
                    apiClient.saveReminder(time || null).catch(() => undefined);
                    setReminderSaved(true);
                    setTimeout(() => setReminderSaved(false), 2000);
                  }}
                />
                {!reminderTime && <span className="reminder-off">{t("student.settings.reminder_off")}</span>}
                {reminderSaved && <span className="reminder-saved">✓ {t("student.settings.reminder_saved")}</span>}
              </div>
            </div>
          )}
          </>}
          <label className="toggle-row">
            <input type="checkbox" role="switch" checked={sound} onChange={(e) => saveSettings({ soundEnabled: e.target.checked })} />
            {t("student.settings.sound")}
          </label>
          <label className="toggle-row">
            <input type="checkbox" role="switch" checked={haptics} onChange={(e) => saveSettings({ hapticsEnabled: e.target.checked })} />
            {t("student.settings.haptics")}
          </label>
          {isNativeApp && <p className="native-setting-note">{nativeCopy[lang].appearanceHint}</p>}
        </Card>
      </section>

      {(!isNativeApp && !isStandalone && (deferredPrompt || isIOS)) && (
        <section className="settings-section">
          <h3 className="settings-section-title">{t("student.settings.install")}</h3>
          <Card className="form-stack">
            {deferredPrompt && (
              <>
                <p style={{ margin: 0, fontSize: "0.85rem", color: "var(--muted)" }}>
                  Додайте SlovakGO на головний екран для швидкого запуску.
                </p>
                <Button onClick={handleInstallPWA}>
                  {t("student.settings.install")}
                </Button>
              </>
            )}
            {isIOS && (
              <div className="ios-install-instructions" style={{ fontSize: "0.85rem", color: "var(--fg)" }}>
                <p style={{ fontWeight: 600, margin: "0 0 8px 0" }}>Встановлення на iPhone / iPad:</p>
                <ol style={{ paddingLeft: "16px", margin: 0, display: "flex", flexDirection: "column", gap: "6px" }}>
                  <li>
                    Якщо ви відкрили цей сайт через <strong>Telegram, Viber або Instagram</strong>: натисніть значок у кутку та виберіть <strong>«Відкрити в Safari»</strong>.
                  </li>
                  <li>
                    У Safari натисніть кнопку <strong>«Поділитися»</strong> (квадрат зі стрілкою вгору: <span style={{ fontSize: "1.1rem", verticalAlign: "middle" }}>📤</span>) внизу екрана.
                  </li>
                  <li>
                    У списку виберіть <strong>«Додати на початковий екран»</strong> (або <strong>«На екран "Домой"»</strong> / <strong>Add to Home Screen</strong> <span style={{ fontSize: "1.1rem", verticalAlign: "middle" }}>➕</span>).
                  </li>
                </ol>
              </div>
            )}
          </Card>
        </section>
      )}

      <section className="settings-section">
        <h3 className="settings-section-title">{t("student.settings.section_password")}</h3>
        <Card className="form-stack">
          {pwSuccess && <p className="field-success">{t("student.settings.password_success")}</p>}
          {!pwExpanded && !pwSuccess && (
            <Button variant="secondary" onClick={() => setPwExpanded(true)}>
              {t("student.settings.password_change")}
            </Button>
          )}
          {pwExpanded && !pwSuccess && (
            <>
              <Field label={t("student.settings.password_current")} type="password" value={currentPw} onChange={(e) => { setCurrentPw(e.target.value); setPwError(""); }} />
              <Field label={t("student.settings.password_new")} type="password" value={newPw} onChange={(e) => { setNewPw(e.target.value); setPwError(""); }} />
              <Field label={t("student.settings.password_confirm")} type="password" value={confirmPw} onChange={(e) => { setConfirmPw(e.target.value); setPwError(""); }} />
              {pwError && <p className="field-error">{pwError}</p>}
              <div className="btn-row">
                <Button onClick={submitPasswordChange} disabled={pwLoading}>{t("student.settings.password_change")}</Button>
                <Button variant="ghost" onClick={() => { setPwExpanded(false); setPwError(""); }}>{t("student.settings.cancel")}</Button>
              </div>
            </>
          )}
        </Card>
      </section>

      <section className="settings-section">
        <h3 className="settings-section-title">{t("student.app.support")}</h3>
        <Card>
          <p style={{ margin: "0 0 12px", fontSize: "0.875rem", color: "var(--muted)", lineHeight: 1.5 }}>
            {t("student.app.support_text")}
          </p>
          <SupportWidget />
        </Card>
      </section>

      <EmailPreferences />
      <section className="settings-section settings-danger">
        <h3 className="settings-section-title settings-section-title--danger">{t("student.settings.danger_zone")}</h3>
        <Card className="form-stack">
          <Button variant="secondary" onClick={() => { setModal("deactivate"); setActionError(""); }}>
            {t("student.settings.deactivate")}
          </Button>
          <Button variant="danger" onClick={() => { setModal("delete"); setDeleteEmail(""); setActionError(""); }}>
            {t("student.settings.delete")}
          </Button>
        </Card>
      </section>

      {modal === "deactivate" && (
        <Modal className="student-modal" label={t("student.experience.dialog_title")} onClose={() => setModal(null)}>
          <Card className="profile-modal">
            <h2>{t("student.settings.deactivate_title")}</h2>
            <p>{t("student.settings.deactivate_text")}</p>
            {actionError && <p className="field-error">{actionError}</p>}
            <Button variant="danger" onClick={handleDeactivate} disabled={actionLoading}>{t("student.settings.deactivate_confirm")}</Button>
            <Button variant="ghost" onClick={() => setModal(null)}>{t("student.settings.cancel")}</Button>
          </Card>
        </Modal>
      )}

      {modal === "delete" && (
        <Modal className="student-modal" label={t("student.experience.dialog_title")} onClose={() => setModal(null)}>
          <Card className="profile-modal">
            <h2>{t("student.settings.delete_title")}</h2>
            <p>{t("student.settings.delete_text")}</p>
            <Field label={t("student.settings.email")} placeholder={t("student.settings.delete_placeholder")} value={deleteEmail} onChange={(e) => { setDeleteEmail(e.target.value); setActionError(""); }} />
            {actionError && <p className="field-error">{actionError}</p>}
            <Button variant="danger" onClick={handleDelete} disabled={actionLoading || !deleteEmail.trim()}>{t("student.settings.delete_confirm")}</Button>
            <Button variant="ghost" onClick={() => setModal(null)}>{t("student.settings.cancel")}</Button>
          </Card>
        </Modal>
      )}


    </main>
  );
}

const nativeFreeCopy: Record<"uk" | "ru" | "sk" | "en", { label: string; title: (n: number) => string; cta: string; back: string }> = {
  uk: { label: "Безкоштовні уроки", title: (n) => `Безкоштовно: ${n} з 10 уроків`, cta: "Що дає Plus", back: "Продовжити безкоштовні уроки" },
  ru: { label: "Бесплатные уроки", title: (n) => `Бесплатно: ${n} из 10 уроков`, cta: "Что даёт Plus", back: "Продолжить бесплатные уроки" },
  sk: { label: "Lekcie zadarmo", title: (n) => `Zadarmo: ${n} z 10 lekcií`, cta: "Čo prináša Plus", back: "Pokračovať v lekciách zadarmo" },
  en: { label: "Free lessons", title: (n) => `Free: ${n} of 10 lessons`, cta: "What Plus gives you", back: "Continue free lessons" },
};

/** iOS: the Plus offer outside onboarding, e.g. from the free-lessons card. */
function RemindScreen() {
  const navigate = useNavigate();
  const done = useCallback(() => navigate("/app/path", { replace: true }), [navigate]);
  if (!isNativeApp) return <Navigate to="/app/path" replace />;
  return <ReminderPrime onDone={done} />;
}

function PlusScreen() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const firstLesson = params.get("from") === "first-lesson";
  const onboarding = params.get("from") === "onboarding";
  const next = safeNextPath(params.get("next"));
  const { user } = useStudentData();
  const { lang } = useT();
  const hasAccess = !!user && accessService.hasFullAccess(user.subscriptionStatus);
  useEffect(() => {
    if (hasAccess || !(isNativeApp || onboarding)) return;
    track("paywall_view", { from: onboarding ? "onboarding" : firstLesson ? "first_lesson" : "free_card" });
  }, [firstLesson, onboarding, hasAccess]);
  if (onboarding) {
    if (hasAccess) return <Navigate to={next} replace />;
    const go = () => navigate(next, { replace: true });
    const skip = () => { track("paywall_dismiss", { from: "onboarding" }); go(); };
    return isNativeApp
      ? <PlusIntro variant="onboarding" onSkip={skip} onActivated={go} />
      : <WebPlusOffer from="onboarding" onSkip={skip} />;
  }
  if (!isNativeApp) return <Navigate to="/app/shop" replace />;
  if (hasAccess) return <Navigate to="/app/path" replace />;
  const back = () => navigate("/app/path", { replace: true });
  if (firstLesson) return <PlusIntro variant="first-lesson" onSkip={back} onActivated={back} />;
  return <PlusIntro onSkip={back} onActivated={back} skipLabel={nativeFreeCopy[lang].back} />;
}

export function PaywallScreen() {
  const { data, user, progress } = useStudentData();
  const { lang, t } = useT();
  const navigate = useNavigate();
  const adminPreview = Boolean(localStorage.getItem("slovakgo.admin-return"));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The paywall has two other branches (redirect, "finish the section first"), so
  // only count a view when the offer itself is on screen.
  const showsOffer = !!user && !!progress
    && !accessService.hasFullAccess(user.subscriptionStatus)
    && !accessService.canUsePreview(data.lessons, progress, user.subscriptionStatus);
  useEffect(() => {
    if (showsOffer && !adminPreview) track("paywall_view", { status: user!.subscriptionStatus, usedTrial: user!.hasUsedTrial });
  }, [showsOffer, user, adminPreview]);

  if (!user || !progress) return <PageSkeleton />;

  if (accessService.hasFullAccess(user.subscriptionStatus)) {
    return <Navigate to="/app/path" replace />;
  }

  if (accessService.canUsePreview(data.lessons, progress, user.subscriptionStatus)) {
    const completed = new Set(progress.completedLessons).size;
    return (
      <main className="page-content preview-locked-page">
        <div className="preview-locked-visual">
          <img src="/app-exercise.png" alt="Вправа SlovakGO" width="390" height="844" decoding="async" />
        </div>
        <h1>{t("student.app.finish_first")}</h1>
        <p>{offerCopy[lang].free}</p>
        <div className="preview-locked-counter">{t("student.app.free_progress").replace("{n}", String(completed))}</div>
        <Button onClick={() => navigate("/app/path")}>{t("student.app.keep_learning")}</Button>
        <Button variant="ghost" onClick={() => navigate("/app/profile")}>{t("student.app.profile")}</Button>
      </main>
    );
  }

  if (isNativeApp) {
    return (
      <AppStorePaywall
        adminPreview={adminPreview}
        onActivated={() => navigate("/app/path")}
        onProfile={() => navigate("/app/profile")}
        onLogout={() => { useAppStore.getState().logout(); navigate("/login"); }}
      />
    );
  }

  async function handleSubscribe() {
    if (adminPreview) return;
    setLoading(true);
    setError(null);
    try {
      track("checkout_start", { from: "paywall" });
      const { url, existingSubscription, sessionId, value, currency } = await apiClient.createCheckoutSession();
      if (!existingSubscription && sessionId) trackMeta("InitiateCheckout", { content_name: "SlovakGO Plus", value, currency, num_items: 1 }, `checkout:${sessionId}`);
      await openExternalUrl(url);
    } catch (err: any) {
      setError(err.message || "Не вдалося почати оформлення підписки.");
      setLoading(false);
    }
  }

  return (
    <main className="page-content paywall-page" style={{ maxWidth: "420px", margin: "0 auto", padding: "24px 16px" }}>
      <div style={{ textAlign: "center", marginBottom: "24px" }}>
        <img src="/apple-icon.png" alt="SlovakGO" style={{ width: "80px", height: "80px", borderRadius: "20px", marginBottom: "16px" }} />
        <h1 style={{ fontSize: "1.8rem", fontWeight: 900, color: "var(--fg)", marginBottom: "8px" }}>
          Перші 10 уроків пройдено 🎉
        </h1>
        <p style={{ color: "var(--muted)", fontSize: "0.95rem", margin: 0 }}>
          {offerCopy[lang].trial}
        </p>
      </div>

      {error && (
        <div style={{ display: "flex", gap: "10px", alignItems: "center", padding: "12px", background: "rgba(239, 68, 68, 0.08)", borderRadius: "12px", border: "1px solid rgba(239, 68, 68, 0.2)", marginBottom: "16px", color: "var(--red)", fontSize: "0.85rem" }}>
          <AlertCircle size={18} />
          <span>{error}</span>
        </div>
      )}

      {adminPreview && (
        <div className="card" style={{ marginBottom: "16px", padding: "12px", fontSize: "0.85rem" }}>
          👁 Режим перегляду адміністратора: учень бачить цей екран саме так. Оплата тут вимкнена.
        </div>
      )}

      <section className="card" style={{ marginBottom: "24px", padding: "20px" }}>
        <h3 style={{ margin: "0 0 12px 0", fontSize: "1rem", fontWeight: 700 }}>Що входить у підписку:</h3>
        <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: "10px", fontSize: "0.9rem" }}>
          <li style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <CheckCircle2 size={16} color="var(--green)" />
            <span><strong>Усі рівні від A0 до C2</strong> — понад 1000 уроків</span>
          </li>
          <li style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <CheckCircle2 size={16} color="var(--green)" />
            <span><strong>Практичні теми</strong> — оренда житла, робота, лікар, поліція</span>
          </li>
          <li style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <CheckCircle2 size={16} color="var(--green)" />
            <span><strong>Словник і практика помилок</strong> — повторюй усе, що вивчив</span>
          </li>
          <li style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <CheckCircle2 size={16} color="var(--green)" />
            <span><strong>Детальна статистика</strong> — відстежуй свій прогрес</span>
          </li>
        </ul>
      </section>

      <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        {!user.hasUsedTrial ? (
          <>
            <Button onClick={handleSubscribe} disabled={loading || adminPreview} style={{ width: "100%" }}>
              {loading ? "Завантаження…" : "Почати 3 дні пробного доступу"}
            </Button>
            <div style={{ textAlign: "center", fontSize: "0.8rem", color: "var(--muted)", marginTop: "4px" }}>
              💳 Потрібна картка. Через 3 дні підписка продовжиться за €3/місяць, якщо її не скасувати.
            </div>
          </>
        ) : (
          <>
            <div style={{ textAlign: "center", padding: "12px", background: "rgba(239, 68, 68, 0.08)", borderRadius: "12px", border: "1px solid rgba(239, 68, 68, 0.2)", marginBottom: "8px", fontSize: "0.85rem", color: "var(--red)" }}>
              🔒 <strong>Пробний період завершився або був використаний.</strong> Будь ласка, оформіть підписку, щоб продовжити навчання.
            </div>
            <Button onClick={handleSubscribe} disabled={loading || adminPreview} style={{ width: "100%" }}>
              {loading ? "Завантаження…" : "Оформити підписку (€3/міс)"}
            </Button>
          </>
        )}
      </div>

      <div style={{ textAlign: "center", marginTop: "24px" }}>
        <p style={{ fontSize: "0.8rem", color: "var(--muted)", margin: "0 0 16px 0" }}>
          Після пробного періоду — €3/місяць. Скасувати можна в будь-який момент через кабінет Stripe.
        </p>
        <div style={{ display: "flex", justifyContent: "center", gap: "16px" }}>
          <button
            type="button"
            onClick={() => navigate("/app/profile")}
            style={{ background: "none", border: "none", color: "var(--purple)", cursor: "pointer", fontSize: "0.85rem", fontWeight: 600 }}
          >
            Профіль
          </button>
          <span style={{ color: "var(--line)" }}>|</span>
          <button
            type="button"
            onClick={() => { useAppStore.getState().logout(); navigate("/login"); }}
            style={{ background: "none", border: "none", color: "var(--red)", cursor: "pointer", fontSize: "0.85rem", fontWeight: 600 }}
          >
            Вийти з акаунта
          </button>
        </div>
      </div>
    </main>
  );
}

function LevelsScreen() {
  const { data, progress, setLevel, user } = useStudentData();
  const { t } = useT();
  const [pending, setPending] = useState<UserLevel | null>(null);

  // If an admin tries to view this, ensure we render safely even if progress is missing 
  // (though ensure_progress on backend should have created it)
  if (!progress || !user) return <PageSkeleton />;

  return (
    <main className="page-content">
      <PageHeader title={t("student.levels.title")} subtitle={t("student.levels.subtitle")} />
      {lessonService.levels.map((level) => {
        const percent = lessonService.levelProgress(data.lessons, progress, level);
        return <Card key={level} className="level-row"><div><h2>{level}</h2><p>{t(`student.level_desc.${level}`)}</p><ProgressBar value={percent} /></div><Button variant={user.level === level ? "primary" : "secondary"} onClick={() => setPending(level)}>{user.level === level ? t("student.levels.current") : t("student.levels.change")}</Button></Card>;
      })}
      {pending ? <div className="bottom-sheet"><Card><h2>{t("student.levels.confirm_title")}</h2><p>{t("student.levels.confirm_text")}</p><Button onClick={() => { setLevel(pending); setPending(null); }}>{t("student.levels.confirm")}</Button><Button variant="ghost" onClick={() => setPending(null)}>{t("student.levels.cancel")}</Button></Card></div> : null}
    </main>
  );
}

function ShopScreen() {
  const { t, lang } = useT();
  const { user, isPlus } = useStudentData();
  const [searchParams, setSearchParams] = useSearchParams();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refreshUser = useAppStore(s => s.refreshUser);

  const didSubscribe = searchParams.get("subscribed") === "1";

  useEffect(() => {
    if (didSubscribe) {
      refreshUser().catch(() => undefined);
      // Clean up the query param without a re-render loop
      setSearchParams(p => { p.delete("subscribed"); return p; }, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSubscribe(planType: "monthly" | "yearly" = "monthly") {
    setLoading(true);
    setError(null);
    try {
      track("checkout_start", { from: "shop", planType });
      const { url, existingSubscription, sessionId, value, currency } = await apiClient.createCheckoutSession(planType);
      if (!existingSubscription && sessionId) trackMeta("InitiateCheckout", { content_name: "SlovakGO Plus", value, currency, num_items: 1 }, `checkout:${sessionId}`);
      await openExternalUrl(url);
    } catch (err: any) {
      setError(err.message || "Не вдалося почати оформлення підписки. Спробуйте пізніше.");
      setLoading(false);
    }
  }

  async function handlePortal() {
    setLoading(true);
    setError(null);
    try {
      if (isNativeApp) {
        // A web (Stripe) subscription is managed on the website, never from the app.
        if (user?.billingProvider === "app_store") await manageAppStoreSubscription();
        else setError(t("student.app.web_subscription"));
        return;
      }
      const { url } = await apiClient.openCustomerPortal();
      await openExternalUrl(url);
    } catch (err: any) {
      setError(err.message || "Не вдалося відкрити кабінет. Спробуйте пізніше.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="page-content shop-page">
      {/* The web price is Stripe's; in the app the App Store price is shown on the offer itself. */}
      <PageHeader title={t("student.shop.title")} subtitle={t(isNativeApp ? "student.shop.subtitle_app" : "student.shop.subtitle")} />

      {didSubscribe && (
        <Card className="shop-success-card">
          <CheckCircle2 size={32} color="var(--green)" />
          <div className="shop-success-text">
            <h3>{t("student.shop.success_title")}</h3>
            <p>{t("student.shop.success_text")}</p>
          </div>
        </Card>
      )}

      {error && (
        <div className="shop-error-banner">
          <AlertCircle size={18} />
          <span>{error}</span>
        </div>
      )}

      <CrownShop />

      <Card className="shop-card shop-card--main">
        <div className="shop-card-header">
          <Trophy size={48} className="shop-icon-main" />
          {!isNativeApp && <div className="shop-price-tag">€3<span>/міс</span></div>}
        </div>
        <h2>{t("student.shop.product")}</h2>
        <p>{t("student.shop.desc")}</p>

        <div className="shop-comparison">
          <div className="shop-comp-header">
            <span></span>
            <span className="comp-free">{t("student.app.first_10")}</span>
            <span className="comp-plus">Plus</span>
          </div>
          <div className="shop-comp-row">
            <span>{t("student.app.lessons")}</span>
            <span>{t("student.app.ten_lessons")}</span>
            <span className="comp-check"><CheckCircle2 size={14} /> {t("student.app.all_levels")}</span>
          </div>
          <div className="shop-comp-row">
            <span>{t("student.app.practice")}</span>
            <span>{t("student.app.yes")}</span>
            <span className="comp-check"><CheckCircle2 size={14} /> Так</span>
          </div>
          <div className="shop-comp-row">
            <span>{t("student.app.vocabulary")}</span>
            <span>{t("student.app.yes")}</span>
            <span className="comp-check"><CheckCircle2 size={14} /> Так</span>
          </div>
          <div className="shop-comp-row">
            <span>{t("student.app.statistics")}</span>
            <span>{t("student.app.basic")}</span>
            <span className="comp-check"><CheckCircle2 size={14} /> {t("student.app.full")}</span>
          </div>
        </div>

        {isPlus
          ? <div className="shop-active-status">
            <div className="status-label">
              <Star size={16} fill="var(--yellow-strong)" color="var(--yellow-strong)" />
              <span>{t("student.app.plus_active")}</span>
            </div>
            <Button variant="secondary" disabled={loading} onClick={handlePortal}>
              {loading ? t("student.shop.btn_loading") : t("student.shop.btn_manage")}
            </Button>
          </div>
          : isNativeApp ? <AppStoreOffer />
          : <div style={{ display: "flex", flexDirection: "column", gap: "12px", marginTop: "24px" }}>
              <Button variant="primary" disabled={loading} onClick={() => handleSubscribe("monthly")} className="shop-btn-buy">
                {loading ? t("student.shop.btn_loading") : t(user?.hasUsedTrial ? "student.shop.monthly_plan" : "student.shop.trial_monthly")}
              </Button>
              <Button variant="secondary" disabled={loading} onClick={() => handleSubscribe("yearly")} className="shop-btn-buy">
                {loading ? t("student.shop.btn_loading") : t("student.shop.yearly_plan")}
              </Button>
              <p className="muted text-center sm">{offerCopy[lang].trial}</p>
            </div>
        }
      </Card>

      {!isNativeApp && (
        <div className="shop-faq">
          <p className="muted text-center sm">
            Ти можеш скасувати підписку в будь-який момент через кабінет Stripe.
          </p>
        </div>
      )}
    </main>
  );
}

export function PaymentSuccess() {
  const navigate = useNavigate();
  const refreshUser = useAppStore((state) => state.refreshUser);
  const { user } = useStudentData();
  const [checks, setChecks] = useState(0);
  const [checking, setChecking] = useState(true);
  useEffect(() => {
    const sessionId = new URLSearchParams(window.location.search).get("session_id");
    const sync = () => { if (sessionId) void syncMetaBilling(sessionId); };
    sync();
    window.addEventListener("slovakgo:marketing-consent", sync);
    return () => window.removeEventListener("slovakgo:marketing-consent", sync);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function verify(attempt: number) {
      await refreshUser().catch(() => undefined);
      if (cancelled) return;
      setChecks(attempt);
      const current = useAppStore.getState();
      const refreshedUser = selectCurrentUser(current.data, current.currentUserId);
      if (refreshedUser && accessService.hasFullAccess(refreshedUser.subscriptionStatus)) {
        setChecking(false);
        return;
      }
      if (attempt < 5) {
        timer = setTimeout(() => verify(attempt + 1), 2000);
      } else {
        setChecking(false);
      }
    }

    verify(1);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [refreshUser]);

  if (!user) return <Navigate to="/login" replace />;
  const active = accessService.hasFullAccess(user.subscriptionStatus);

  return (
    <main className="payment-page payment-page--success">
      <div className="payment-card">
        <div className="payment-icon payment-icon--success">
          {active ? <CheckCircle2 size={48} /> : <RefreshCw size={48} className={checking ? "spin" : ""} />}
        </div>
        {active ? (
          <>
            <h1 className="payment-title">Повний доступ активовано!</h1>
            <p className="payment-text">
              {user.subscriptionStatus === "trial"
                ? "Твій 3-денний пробний доступ почався. Усі рівні, практика, словник і статистика вже відкриті."
                : "Підписка SlovakGO Plus активна. Усі рівні, практика, словник і статистика відкриті."}
            </p>
            <Button variant="primary" onClick={() => navigate("/app/path")}>Почати навчання →</Button>
          </>
        ) : (
          <>
            <h1 className="payment-title">{checking ? "Підтверджуємо оплату…" : "Оплата ще обробляється"}</h1>
            <p className="payment-text">
              {checking
                ? "Stripe уже повернув тебе в SlovakGO. Чекаємо підтвердження підписки від сервера."
                : "Підтвердження може зайняти трохи більше часу. Ми не будемо показувати доступ активним, доки сервер його не підтвердить."}
            </p>
            {!checking && (
              <Button variant="primary" onClick={() => { setChecking(true); setChecks((value) => value + 1); refreshUser().finally(() => setChecking(false)); }}>
                Перевірити ще раз
              </Button>
            )}
            <Button variant="ghost" onClick={() => navigate("/app/shop")}>До підписки</Button>
            <span className="muted sm">Перевірок: {checks}</span>
          </>
        )}
      </div>
    </main>
  );
}

export function PaymentCancel() {
  const navigate = useNavigate();

  return (
    <main className="payment-page payment-page--cancel">
      <div className="payment-card">
        <div className="payment-icon payment-icon--cancel">
          <AlertCircle size={48} />
        </div>
        <h1 className="payment-title">Оплату скасовано</h1>
        <p className="payment-text">Нічого страшного — ти можеш повернутися і підписатися у зручний час.</p>
        <div className="payment-actions">
          <Button variant="primary" onClick={() => navigate("/app/shop")}>Спробувати ще раз</Button>
          <Button variant="ghost" onClick={() => navigate("/app/profile")}>Повернутися в профіль</Button>
        </div>
      </div>
    </main>
  );
}
