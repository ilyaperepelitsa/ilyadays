// @ts-check
/**
 * The looping exercise videos (scripts/fitness-videos.py). Separate from catalog.mjs so that client components of the
 * light pages can use them without the whole catalog. Pure: no DOM, no fs.
 */
import videosData from "../../../content/fitness/videos.json" with { type: "json" };

/** @typedef {import("./types").Text2} Text2 */

/** Names of the recorded views (the 3D studio's own keys).
 * @type {Record<string, Text2>} */
const VIEWS = {
  up34: { en: "Three-quarter", ru: "Три четверти" },
  side: { en: "Side", ru: "Сбоку" },
  side34: { en: "Side, at an angle", ru: "Сбоку, под углом" },
  close: { en: "Side, close-up", ru: "Сбоку, крупно" },
  front: { en: "Front", ru: "Спереди" },
  back: { en: "Back", ru: "Сзади" },
  back34: { en: "Back, three-quarter", ru: "Сзади, три четверти" },
  whole: { en: "Full body", ru: "В полный рост" },
};
/** content/fitness/videos.json, written by scripts/fitness-videos.py: one `?v=` for all files of an exercise.
 * @type {Record<string, { v: string, views: string[] }>} */
const VIDEOS = videosData;
/** @param {string} id @param {string} file */
const videoUrl = (id, file) => `/media/fitness/videos/${id}/${file}?v=${VIDEOS[id].v}`;

/**
 * The looping videos of an exercise, main view first, each with its first frame as the poster.
 * @param {string} id @returns {{ src: string, poster: string, label: Text2 }[]}
 */
export const exerciseVideos = (id) => (VIDEOS[id]?.views ?? []).map((view, i) => ({
  src: videoUrl(id, `${i + 1}.mp4`), poster: videoUrl(id, `${i + 1}.webp`), label: VIEWS[view] ?? { en: view, ru: view },
}));

/** A still of the main view in mid-rep, for lists (360 px). @param {string} id @returns {string | null} */
export const exerciseStill = (id) => (VIDEOS[id] ? videoUrl(id, "thumb.webp") : null);
