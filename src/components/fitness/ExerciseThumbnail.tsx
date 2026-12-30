import { exerciseById, exerciseStill } from "@/lib/fitness/catalog.mjs";

/** Adjacent text names the exercise; the still of its animation is a decorative recognition aid. */
export function ExerciseThumbnail({ id }: { id: string }) {
  const still = exerciseStill(id);
  return <span className="fit-exercise-thumb" aria-hidden="true">
    {still ? (
      // eslint-disable-next-line @next/next/no-img-element -- existing pre-sized static thumbnail, no image proxy
      <img src={still} alt="" width={360} height={360} loading="lazy" decoding="async" />
    ) : <span>{exerciseById(id)?.name.en.slice(0, 2).toUpperCase() ?? "—"}</span>}
  </span>;
}
