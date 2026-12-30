// @ts-check
import { isSwapVariant } from "./swap-rules.mjs";
import { categoriesForExercise } from "./equipment-categories.mjs";
import { effectiveAvailability } from "./gyms-core.mjs";
/** @param {Lang} lang @param {string} en @param {string} ru */
const pick = (lang, en, ru) => lang === "ru" ? ru : en;

/** @typedef {import("./types").Lang} Lang */
/** @typedef {import("./types").Gym} Gym */

/** Positions are part of the setup. "Bodyweight" alone can hide a bench or bar.
 * @type {Record<string, [string, string]>} */
const setups = {
  "bird-dog": ["Floor · hands and knees", "Пол · на четвереньках"],
  "prone-chest-lift": ["Floor or mat · lying face down, legs down", "Пол или коврик · лёжа на животе, ноги на полу"],
  "reverse-crunch": ["Flat bench or mat · lying on your back", "Горизонтальная скамья или коврик · лёжа на спине"],
  "ab-wheel-rollout": ["Ab wheel · kneeling on the floor", "Ролик для пресса · на коленях на полу"],
  "back-extension-45": ["45° bench · hip pad and ankle supports", "Скамья 45° · опора под бёдра и упоры для ног"],
  "single-arm-dumbbell-row": ["Dumbbell · hand and knee on a flat bench", "Гантель · кисть и колено на скамье"],
  "single-arm-cable-pulldown": ["High pulley · D-handle and seat with thigh pads, or half-kneeling", "Верхний блок · D-рукоять и сиденье с упорами для бёдер или на одном колене"],
  "suitcase-carry": ["One dumbbell · standing, hold it at one side or walk", "Одна гантель · стоя, держите сбоку или идите"],
  "cable-pull-through": ["Low pulley and rope · standing, back to the pulley", "Нижний блок и канат · стоя спиной к блоку"],
  "dumbbell-rdl": ["Two dumbbells · standing", "Две гантели · стоя"],
  "cable-crunch": ["High pulley and rope · kneeling", "Верхний блок и канат · на коленях"],
  "side-plank": ["Floor · on one forearm", "Пол · упор на предплечье"],
  "side-lying-external-rotation": ["Light dumbbell · lying on your side", "Лёгкая гантель · лёжа на боку"],
};

const floor = new Set(["bird-dog", "cable-crunch", "ab-wheel-rollout", "side-plank", "plank", "bicycle-crunch",
  "mcgill-curl-up", "dead-bug", "prone-chest-lift", "push-up", "diamond-push-up"]);

/** Keep the authored order within each group. The prone lift is a dedicated
 * back option and should precede hands-and-knees work.
 * @param {string} id */
export const floorPriority = id => id === "prone-chest-lift" ? 1 : floor.has(id) ? 2 : 0;

/** @param {string} id @param {Lang} lang */
export function swapSetup(id, lang) {
  if (setups[id]) return pick(lang, ...setups[id]);
  const labels = categoriesForExercise(id).map(c => c.name[lang]);
  return labels.join(pick(lang, " or ", " или ")) || (floor.has(id)
    ? pick(lang, "Floor · bodyweight", "Пол · вес тела")
    : pick(lang, "No equipment", "Без оборудования"));
}

/** @param {string} id @param {Gym | null | undefined} gym @param {Lang} lang */
export function swapAvailability(id, gym, lang) {
  const { mark, available } = effectiveAvailability(gym, id);
  if (mark === "missing") return pick(lang, "missing", "нет в зале");
  if (!available) return pick(lang, "unverified · excluded by gym settings", "не проверено · исключено настройками зала");
  if (!categoriesForExercise(id).length) return "";
  if (mark === "has") return pick(lang, "marked here", "отмечено в зале");
  return pick(lang, "unverified", "не проверено");
}

/** @param {string} id @param {Lang} lang */
export function lumbarHint(id, lang) {
  if (!["lower-back-machine", "dual-back-extension"].includes(id)) return "";
  return pick(lang,
    "Check for a seated ab/back station with an extension mode and hip restraint. A crunch-only machine won’t work. If unsure, skip today.",
    "Проверьте, есть ли тренажёр «пресс / спина» с режимом разгибания и фиксацией таза. Тренажёр только для пресса не подходит. Если сомневаетесь, пропустите сегодня.");
}

/** @param {string} from @param {string} to @param {Lang} lang */
export function swapFit(from, to, lang) {
  if (from === to) return "";
  if (["lower-back-machine", "dual-back-extension", "prone-chest-lift"].includes(from)) {
    if (to === "dual-back-extension" || to === "lower-back-machine")
      return pick(lang, "Seated extension · check fit and retest the load", "Разгибание сидя · проверьте посадку и подберите вес заново");
    if (to === "prone-chest-lift") return pick(lang, "Partial · small bodyweight lift without machine resistance", "Частичная замена · небольшой подъём без сопротивления тренажёра");
    if (to === "bird-dog") return pick(lang, "Stability only · no resisted extension", "Только стабилизация · без разгибания с нагрузкой");
    if (to === "suitcase-carry") return pick(lang, "Standing, one dumbbell · the back and side hold you upright", "Стоя, одна гантель · спина и бок держат корпус ровно");
    if (to === "dumbbell-rdl" || to === "cable-pull-through")
      return pick(lang, "Standing hinge · the back holds, hips and hamstrings move", "Наклон стоя · спина удерживает, работают таз и задняя поверхность бедра");
    if (to === "back-extension-45" || to === "reverse-hyperextension")
      return pick(lang, "Partial · loads hips, glutes and hamstrings", "Частичная замена · нагрузка на тазобедренные суставы, ягодицы и заднюю поверхность бедра");
  }
  if (["pallof-press", "band-pallof-press"].includes(from)) {
    if (["pallof-press", "band-pallof-press"].includes(to)) return pick(lang, "Standing anti-rotation · resistance changes", "Антиротация стоя · другое сопротивление");
    if (to === "cable-woodchop") return pick(lang, "Different goal · active rotation", "Другая задача · поворот корпуса");
    if (to === "suitcase-carry") return pick(lang, "Standing, one dumbbell · resist the lean to one side", "Стоя, одна гантель · не давайте корпусу наклониться");
    return pick(lang, "Partial · different trunk stability task", "Частичная замена · другая задача стабилизации");
  }
  if (["face-pull", "band-face-pull"].includes(from)) {
    if (["face-pull", "band-face-pull"].includes(to)) return pick(lang, "Pull with external rotation · resistance changes", "Тяга с наружным вращением · другое сопротивление");
    return to.includes("external-rotation") ? pick(lang, "Partial · shoulder rotation only", "Частичная замена · только вращение плеча")
      : pick(lang, "Partial · rear delts, without the rotation cue", "Частичная замена · задние дельты без акцента на вращении");
  }
  if (["hammer-curl", "rope-hammer-curl"].includes(from)) return ["hammer-curl", "rope-hammer-curl"].includes(to)
    ? pick(lang, "Neutral grip · retest the load", "Нейтральный хват · подберите вес заново")
    : pick(lang, "Curl with a different grip", "Сгибание с другим хватом");
  if (to === "wide-chest-press") return pick(lang, "Chest press · wide start, handles come together", "Жим от груди · широкий старт, рукояти сходятся");
  if (to === "oblique-crunch-machine") return pick(lang, "Crunch with the hips turned · one side at a time", "Скручивание с повёрнутым тазом · по одной стороне");
  if (to === "standing-cable-crunch") return pick(lang, "Trunk flexion · standing without seat support", "Сгибание корпуса · стоя без опоры");
  if (from === "machine-crunch") {
    if (to === "reverse-crunch") return pick(lang, "Bench option · curl the pelvis instead of the upper torso", "Можно на скамье · подкручивание таза вместо подъёма корпуса");
    if (to === "decline-sit-up") return pick(lang, "Partial match · also uses the hip flexors", "Частичная замена · также работают сгибатели бедра");
    if (to === "cable-crunch") return pick(lang, "Trunk flexion · kneeling", "Сгибание корпуса · на коленях");
  }
  if (from === "captains-chair-knee-raise") {
    if (to === "reverse-crunch") return pick(lang, "Pelvic curl with back support", "Подъём таза с опорой для спины");
    if (to === "hanging-leg-raise") return pick(lang, "Requires a comfortable unsupported hang", "Нужно уверенно удерживать вис без опоры");
    return pick(lang, "Partial · different abdominal movement", "Частичная замена · другое движение для пресса");
  }
  if (from === "triceps-press-machine" && to === "decline-chest-press-machine")
    return pick(lang, "Chest-focused press · triceps assist", "Жим с акцентом на грудь · трицепсы помогают");
  if (from === "triceps-press-machine" && to === "machine-triceps-extension")
    return pick(lang, "Elbow extension only · no press", "Только разгибание локтей · без жима");
  if (from === "machine-incline-press" && to === "low-to-high-cable-fly")
    return pick(lang, "Chest isolation · no press", "Изоляция грудных · без жима");
  if (to === "ab-wheel-rollout") return pick(lang, "Resists trunk extension · different task", "Сопротивление разгибанию · другая задача");
  return "";
}

/** An unresolved slot stays in the plan so the user can swap or skip it.
 * @param {string} id @param {Gym | null | undefined} gym @param {Lang} lang */
export function setupNotice(id, gym, lang) {
  const { available, mark } = effectiveAvailability(gym, id);
  if (!available) return mark === "missing"
    ? pick(lang, "Marked missing at this gym. Swap or skip today.", "В зале отмечено «нет». Замените или пропустите сегодня.")
    : pick(lang, "Excluded by this gym’s checklist. Swap or skip today.", "Нет в списке этого зала. Замените или пропустите сегодня.");
  if (mark !== "unknown" || (!isSwapVariant(id) && !["lower-back-machine", "pallof-press", "machine-crunch", "decline-sit-up"].includes(id))
    || !categoriesForExercise(id).length) return "";
  return [pick(lang, "Unverified setup", "Оборудование не проверено"), swapSetup(id, lang)].join(" · ");
}
