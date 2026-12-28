import { exerciseById, thumbUrl } from "@/lib/fitness/catalog.mjs";

/** Adjacent text names the exercise; the technique picture is a decorative recognition aid. */
export function ExerciseThumbnail({ id }: { id: string }) {
  const exercise = exerciseById(id);
  const image = exercise?.images?.[0];
  return <span className="fit-exercise-thumb" aria-hidden="true">
    {image ? (
      // eslint-disable-next-line @next/next/no-img-element -- existing pre-sized static thumbnail, no image proxy
      <img src={thumbUrl(image.src)} alt="" width={216} height={216} loading="lazy" decoding="async" />
    ) : <span>{exercise?.name.en.slice(0, 2).toUpperCase() ?? "—"}</span>}
  </span>;
}

/** The technique picture is START | END side by side. This shows one panel at a time and moves between them, so a
 * card reads as the movement itself. It rests on START when the reader prefers less motion. */
export function ExercisePanels({ id }: { id: string }) {
  const image = exerciseById(id)?.images?.[0];
  if (!image) return <ExerciseThumbnail id={id} />;
  return <span className="fit-exercise-panels" aria-hidden="true">
    {/* eslint-disable-next-line @next/next/no-img-element -- existing pre-sized static picture, no image proxy */}
    <img src={image.src} alt="" width={1200} height={800} loading="lazy" decoding="async" />
  </span>;
}
