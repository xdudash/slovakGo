import brands from "../apps/brands.json";
import type { AppId } from "../shared/apps";
import { CURRENT_APP, currentApp } from "./services/currentApp";
import type { Locale } from "./types";

/**
 * What differs between the language apps in the interface: name, greeting, languages
 * and every text that mentions the language or the country. SlovakGO keeps the texts
 * from src/locales as they are; the others put these over them.
 */
type CourseLocale = Exclude<Locale, "sk">;

interface Brand {
  /** Interface languages, first one is the default. */
  locales: readonly Locale[];
  names: Partial<Record<Locale, string>>;
  /** Mascot's greeting and praise in the language being learned. */
  hello: string;
  cheer: string;
  /** main = buttons and mascot, deep = its darker end. The CSS gets the same values in vite.config.ts. */
  colors: { main: string; deep: string };
  /** Address printed on shared pictures; empty while the app has no site of its own. */
  site: string;
  /** Prefix of saved pictures. */
  file: string;
  /** Rounded down, for "1000+ lessons". */
  lessons: number;
  topLevel: "B2" | "C2";
  /** Placement test, demo lesson and phrases of the day exist only in Slovak so far. */
  slovakExtras: boolean;
  /** Forms of the language and country names, by interface language. */
  words?: {
    uk: { acc: string; gen: string; ins: string; nom: string; loc: string; adjWhole: string; country: string; around: string };
    ru: { nom: string; gen: string; loc: string; adverb: string; country: string; around: string };
    en: { lang: string; country: string };
    vi: { lang: string; country: string };
    /** The office a newcomer deals with, as locals call it. */
    office: string;
  };
}

/** Names, languages and colours are also read by the build scripts, so they live in apps/brands.json. */
const fromFile = (id: keyof typeof brands) => {
  const { names, locales, colors } = brands[id];
  return { names, locales: locales as Locale[], colors };
};

const BRANDS: Record<AppId, Brand> = {
  sk: {
    locales: ["uk", "ru", "sk", "en"], names: {}, hello: "Dobrý deň!", cheer: "Zvládneš to!",
    colors: { main: "#6f57e8", deep: "#2b17a8" }, site: "slovakgo.sk", file: "slovakgo",
    lessons: 1000, topLevel: "C2", slovakExtras: true,
  },
  cs: {
    ...fromFile("cs"),
    hello: "Dobrý den!", cheer: "Zvládneš to!",
    site: "", file: "czech-from-zero", lessons: 3000, topLevel: "C2", slovakExtras: false,
    words: {
      uk: { nom: "чеська", acc: "чеську", gen: "чеської", ins: "чеською", loc: "чеській", adjWhole: "Уся чеська", country: "Чехії", around: "Чехією" },
      ru: { nom: "чешский", gen: "чешского", loc: "чешском", adverb: "по-чешски", country: "Чехии", around: "по Чехии" },
      en: { lang: "Czech", country: "Czechia" }, vi: { lang: "tiếng Séc", country: "Séc" }, office: "úřad",
    },
  },
  pl: {
    ...fromFile("pl"),
    hello: "Dzień dobry!", cheer: "Dasz radę!",
    site: "", file: "polish-from-zero", lessons: 3000, topLevel: "C2", slovakExtras: false,
    words: {
      uk: { nom: "польська", acc: "польську", gen: "польської", ins: "польською", loc: "польській", adjWhole: "Уся польська", country: "Польщі", around: "Польщею" },
      ru: { nom: "польский", gen: "польского", loc: "польском", adverb: "по-польски", country: "Польше", around: "по Польше" },
      en: { lang: "Polish", country: "Poland" }, vi: { lang: "tiếng Ba Lan", country: "Ba Lan" }, office: "urząd",
    },
  },
  de: {
    ...fromFile("de"),
    hello: "Guten Tag!", cheer: "Du schaffst das!",
    site: "", file: "german-from-zero", lessons: 2800, topLevel: "B2", slovakExtras: false,
    words: {
      uk: { nom: "німецька", acc: "німецьку", gen: "німецької", ins: "німецькою", loc: "німецькій", adjWhole: "Уся німецька", country: "Німеччині", around: "Німеччиною" },
      ru: { nom: "немецкий", gen: "немецкого", loc: "немецком", adverb: "по-немецки", country: "Германии", around: "по Германии" },
      en: { lang: "German", country: "Germany" }, vi: { lang: "tiếng Đức", country: "Đức" }, office: "Amt",
    },
  },
};

export const brand: Brand = BRANDS[CURRENT_APP];
export const isLocale = (value: unknown): value is Locale => brand.locales.includes(value as Locale);

export function brandName(lang: string): string {
  return brand.names[lang as Locale] ?? brand.names.en ?? currentApp.name;
}

/** Shared copy says "SlovakGO", "10 lessons" and "A0–C2"; this puts in the facts of the current app. */
export function brandText(text: string, lang: string): string {
  if (CURRENT_APP === "sk") return text;
  const name = brandName(lang);
  // The name is a phrase ("Чеська з нуля"), so inside a sentence it needs quotes.
  const quoted = lang === "en" ? name : lang === "vi" ? `“${name}”` : `«${name}»`;
  return text
    .replace(/(?<=\p{L}[ \u00a0])SlovakGO/gu, quoted)
    .replaceAll("SlovakGO", name)
    .replace(/\b10(?= (?:урок|безкоштовн|бесплатн|lesson|free|bài))/g, String(currentApp.freeLessons))
    .replace(/\b1000(?=\+? (?:урок|lesson|bài))/g, String(brand.lessons))
    .replace(/\bC2\b/g, brand.topLevel);
}

/** brandText() through a whole table of copy, including functions that build a string. */
export function brandCopy<T>(copy: T, lang: string): T {
  if (CURRENT_APP === "sk") return copy;
  const walk = (value: unknown): unknown => {
    if (typeof value === "string") return brandText(value, lang);
    if (typeof value === "function") return (...args: unknown[]) => walk((value as (...a: unknown[]) => unknown)(...args));
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v)]));
    return value;
  };
  return walk(copy) as T;
}

type Overlay = Record<string, string | string[]>;

function overlays(words: NonNullable<Brand["words"]>): Record<CourseLocale, Overlay> {
  const { uk, ru, en, vi, office } = words;
  return {
    uk: {
      "auth.login_subtitle": `Короткі уроки ${uk.gen} для реального життя в ${uk.country}.`,
      "student.level_desc.A2": `Життя в ${uk.country}: оренда, робота, документи, транспорт.`,
      "student.onboarding.welcome_text": `SlovakGO допоможе швидко адаптуватися в ${uk.country} та вивчати ${uk.acc} через короткі практичні уроки.`,
      "student.onboarding.start_text": `Обери зручний старт. Якщо вже знаєш ${uk.acc}, проходити все з нуля не потрібно.`,
      "student.onboarding.known_title": `Уже знаю трохи ${uk.gen}`,
      "student.onboarding.goal_optional": `Для чого вчиш ${uk.acc}? Можна залишити цей варіант.`,
      "student.onboarding.goal_question": `Для чого тобі ${uk.nom}?`,
      "student.onboarding.plan_outcomes": [
        "Порозумітися в магазині, кафе й на вулиці без перекладача", "Представитися на співбесіді й спілкуватися з колегами",
        `Розібратися в установі (${office}) і зрозуміти прості бланки`, "Шукати житло, говорити з орендодавцем і читати оголошення",
        "Записатися до лікаря, описати симптоми й купити ліки", "Говорити з учителями й розуміти повідомлення зі школи",
        "Купити квиток і запитати дорогу", `Впевнено подорожувати ${uk.around}`, `Впевнено говорити ${uk.ins} в повсякденному житті`,
      ],
      "student.profile.referral_share_text": `Приєднуйся до мене в «SlovakGO» і вивчай ${uk.acc} разом!`,
      "student.shop.desc": `Все, що потрібно для швидкого прогресу в ${uk.loc}.`,
      "student.experience.your_journey": `Твоя ${uk.nom} щодня`,
      "native.reminderTitle": `Час для ${uk.gen}`,
      "offer.title": `${uk.adjWhole} — з Plus`,
      "share.lesson": "Я щойно пройшов урок у «SlovakGO»!",
      "share.week": `Я вивчаю ${uk.acc} у «SlovakGO»!`,
    },
    ru: {
      "auth.login_subtitle": `Короткие уроки ${ru.gen} для реальной жизни в ${ru.country}.`,
      "student.level_desc.A2": `Жизнь в ${ru.country}: аренда, работа, документы, транспорт.`,
      "student.onboarding.welcome_text": `SlovakGO поможет быстрее адаптироваться в ${ru.country} и учить ${ru.nom} на коротких практических уроках.`,
      "student.onboarding.start_text": `Выбери удобный старт. Если уже знаешь ${ru.nom}, проходить всё с нуля не нужно.`,
      "student.onboarding.known_title": `Уже немного знаю ${ru.nom}`,
      "student.onboarding.goal_optional": `Зачем учишь ${ru.nom}? Можно оставить этот вариант.`,
      "student.onboarding.goal_question": `Зачем тебе ${ru.nom}?`,
      "student.onboarding.plan_outcomes": [
        "Объясниться в магазине, кафе и на улице без переводчика", "Представиться на собеседовании и общаться с коллегами",
        `Разобраться в учреждении (${office}) и понять простые бланки`, "Искать жильё, говорить с арендодателем и читать объявления",
        "Записаться к врачу, описать симптомы и купить лекарства", "Говорить с учителями и понимать сообщения из школы",
        "Купить билет и спросить дорогу", `Уверенно путешествовать ${ru.around}`, `Уверенно говорить ${ru.adverb} в повседневной жизни`,
      ],
      "student.profile.referral_share_text": `Присоединяйся ко мне в «SlovakGO» — будем учить ${ru.nom} вместе!`,
      "student.shop.desc": `Всё необходимое для быстрого прогресса в ${ru.loc}.`,
      "student.experience.your_journey": `Твой ${ru.nom} каждый день`,
      "native.reminderTitle": `Время для ${ru.gen}`,
      "offer.title": `Весь ${ru.nom} — с Plus`,
      "share.lesson": "Я только что прошёл урок в «SlovakGO»!",
      "share.week": `Я учу ${ru.nom} в «SlovakGO»!`,
    },
    en: {
      "auth.login_subtitle": `Short ${en.lang} lessons for real life in ${en.country}.`,
      "student.level_desc.A2": `Life in ${en.country}: renting, work, documents, transport.`,
      "student.onboarding.welcome_text": `SlovakGO will help you settle in ${en.country} and learn ${en.lang} through short practical lessons.`,
      "student.onboarding.start_text": `Choose a comfortable starting point. Already know some ${en.lang}? You can skip the basics.`,
      "student.onboarding.known_title": `I already know some ${en.lang}`,
      "student.onboarding.goal_optional": `Why are you learning ${en.lang}? You can keep this option.`,
      "student.onboarding.goal_question": `Why are you learning ${en.lang}?`,
      "student.onboarding.plan_outcomes": [
        "Get by in shops, cafés and on the street without a translator", "Introduce yourself at an interview and work with colleagues",
        `Find your way around a public office (${office}) and understand simple forms`, "Look for a flat, deal with your landlord and read listings",
        "Book a doctor, describe symptoms and buy medicine", "Talk to teachers and understand messages from school",
        "Buy tickets and ask for directions", `Travel around ${en.country} with confidence`, `Speak ${en.lang} confidently in everyday life`,
      ],
      "student.profile.referral_share_text": `Join me on “SlovakGO” and learn ${en.lang} together!`,
      "student.shop.desc": `Everything you need to progress fast in ${en.lang}.`,
      "student.experience.your_journey": `Your everyday ${en.lang}`,
      "native.reminderTitle": `Time for ${en.lang}`,
      "offer.title": `All of ${en.lang} with Plus`,
      "share.lesson": "I just finished a lesson in “SlovakGO”!",
      "share.week": `I’m learning ${en.lang} with “SlovakGO”!`,
    },
    vi: {
      "auth.login_subtitle": `Bài học ${vi.lang} ngắn cho cuộc sống thật ở ${vi.country}.`,
      "student.level_desc.A2": `Cuộc sống ở ${vi.country}: thuê nhà, công việc, giấy tờ, đi lại.`,
      "student.onboarding.welcome_text": `SlovakGO giúp bạn nhanh quen với cuộc sống ở ${vi.country} và học ${vi.lang} qua những bài ngắn, thực tế.`,
      "student.onboarding.start_text": `Chọn điểm bắt đầu phù hợp. Nếu đã biết ${vi.lang}, bạn không cần học lại từ đầu.`,
      "student.onboarding.known_title": `Tôi đã biết một ít ${vi.lang}`,
      "student.onboarding.goal_optional": `Bạn học ${vi.lang} để làm gì? Có thể giữ lựa chọn này.`,
      "student.onboarding.goal_question": `Bạn học ${vi.lang} để làm gì?`,
      "student.onboarding.plan_outcomes": [
        "Tự xoay xở ở cửa hàng, quán cà phê và ngoài đường, không cần người dịch", "Tự giới thiệu khi phỏng vấn và nói chuyện với đồng nghiệp",
        `Làm việc với cơ quan nhà nước (${office}) và hiểu các mẫu đơn đơn giản`, "Tìm nhà, nói chuyện với chủ nhà và đọc tin cho thuê",
        "Đặt lịch khám, tả triệu chứng và mua thuốc", "Nói chuyện với giáo viên và hiểu tin nhắn của trường",
        "Mua vé và hỏi đường", `Tự tin đi du lịch ở ${vi.country}`, `Tự tin nói ${vi.lang} trong cuộc sống hằng ngày`,
      ],
      "student.profile.referral_share_text": `Hãy cùng tôi học ${vi.lang} với “SlovakGO” nhé!`,
      "student.shop.desc": `Mọi thứ bạn cần để tiến bộ nhanh trong ${vi.lang}.`,
      "student.experience.your_journey": `${vi.lang[0].toUpperCase()}${vi.lang.slice(1)} mỗi ngày`,
      "native.reminderTitle": `Đến giờ học ${vi.lang} rồi`,
      "offer.title": `Trọn khóa ${vi.lang} với Plus`,
      "share.lesson": "Tôi vừa học xong một bài trong “SlovakGO”!",
      "share.week": `Tôi đang học ${vi.lang} với “SlovakGO”!`,
    },
  };
}

const overlay = brand.words ? overlays(brand.words) : null;

/** Text of the current app for a locale key, or undefined to use the shared one. */
export function brandOverlay(lang: string, key: string): string | string[] | undefined {
  return overlay?.[lang as CourseLocale]?.[key];
}
/** Same, for copy kept outside src/locales. */
export function brandLine(lang: string, key: string, shared: string): string {
  const line = brandOverlay(lang, key);
  return typeof line === "string" ? brandText(line, lang) : brandText(shared, lang);
}
