import offerCopy from "../../shared/offerCopy.json";
import { brandCopy, brandLine } from "../brand";
import type { Locale } from "../types";

/** The free-lessons promise with the current app's number of lessons. */
export const offerText = (lang: Locale) => brandCopy(offerCopy[lang], lang);

const share: Record<Locale, { lesson: string; week: string }> = {
  uk: { lesson: "Я щойно пройшов урок у SlovakGO!", week: "Я вивчаю словацьку у SlovakGO!" },
  ru: { lesson: "Я только что прошёл урок в SlovakGO!", week: "Я учу словацкий в SlovakGO!" },
  sk: { lesson: "Práve mám za sebou lekciu v SlovakGO!", week: "Učím sa po slovensky so SlovakGO!" },
  en: { lesson: "I just finished a lesson in SlovakGO!", week: "I’m learning Slovak with SlovakGO!" },
  vi: { lesson: "Tôi vừa học xong một bài trong SlovakGO!", week: "Tôi đang học tiếng Slovakia với SlovakGO!" },
};
export const shareLine = (lang: Locale, kind: "lesson" | "week") => brandLine(lang, `share.${kind}`, share[lang][kind]);
