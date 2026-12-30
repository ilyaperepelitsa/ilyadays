"use client";
/**
 * The looping exercise videos (scripts/fitness-videos.py): silent, one repetition long, recorded from the 3D studio.
 * A video loads and plays only while it is on screen and rests on its first frame otherwise, so a list of them stays
 * cheap. Nothing moves by itself when the reader prefers less motion. A phone that refuses to autoplay (Low Power
 * Mode) starts them at the next touch.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { exerciseVideos } from "@/lib/fitness/videos.mjs";
import { pick, t2 } from "@/lib/fitness/i18n";
import type { Lang } from "@/lib/fitness/types";

function useLoop(ref: RefObject<HTMLVideoElement | null>, stopped: boolean, onBlocked?: (blocked: boolean) => void) {
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    let seen = false;
    video.muted = true; // React sets only the property, and iOS asks for it before play()
    const sync = () => {
      if (seen && !stopped && !document.hidden) {
        video.play().then(() => onBlocked?.(false), (error: unknown) => {
          // a pause() that overtakes play() also rejects: only a refusal counts
          if (error instanceof DOMException && error.name === "NotAllowedError") onBlocked?.(true);
        });
      } else video.pause();
    };
    const retry = () => { if (video.paused) sync(); };
    const watch = new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; sync(); }, { threshold: 0.15 });
    watch.observe(video);
    document.addEventListener("visibilitychange", sync);
    document.addEventListener("touchend", retry, { passive: true });
    return () => {
      watch.disconnect();
      document.removeEventListener("visibilitychange", sync);
      document.removeEventListener("touchend", retry);
      video.pause();
    };
  }, [ref, stopped, onBlocked]);
}

const lessMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The main view inside a button or link whose text names the exercise. */
export function ExerciseLoop({ id }: { id: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [still, setStill] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the server cannot know the motion setting
  useEffect(() => setStill(lessMotion()), []);
  useLoop(ref, still);
  const video = exerciseVideos(id)[0];
  if (!video) return null;
  return <span className="fit-loop" aria-hidden="true">
    <video ref={ref} src={video.src} poster={video.poster} width={640} height={640} muted loop playsInline preload="none" disableRemotePlayback tabIndex={-1} />
  </span>;
}

function CardVideo({ src }: { src: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);
  useLoop(ref, false);
  return <video ref={ref} src={src} data-started={started || undefined} onPlaying={() => setStarted(true)} width={640} height={640} muted loop playsInline preload="none" disableRemotePlayback tabIndex={-1} />;
}

/** For a list of every exercise: the still picture, and over it the main view moving. The video exists only near the
 * screen, so a page of 144 loads and decodes a handful, and the page itself (kept for the gym) names no videos. */
export function ExerciseCardLoop({ id, still }: { id: string; still: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const box = ref.current;
    if (!box || lessMotion()) return;
    let wait = 0;
    const watch = new IntersectionObserver((entries) => {
      window.clearTimeout(wait);
      // a card that only flies past in a fast scroll loads nothing
      if (entries[entries.length - 1].isIntersecting) wait = window.setTimeout(() => setNear(true), 200);
      else setNear(false);
    }, { rootMargin: "80px 0px" });
    watch.observe(box);
    return () => { window.clearTimeout(wait); watch.disconnect(); };
  }, []);
  const video = exerciseVideos(id)[0];
  return <span ref={ref} className="fit-loop is-card" aria-hidden="true">
    {/* eslint-disable-next-line @next/next/no-img-element -- pre-sized static webp with a ?v= hash */}
    <img src={still} alt="" width={360} height={360} loading="lazy" decoding="async" />
    {near && video ? <CardVideo src={video.src} /> : null}
  </span>;
}

type View = ReturnType<typeof exerciseVideos>[number];

/** One view with its name. A tap pauses it or starts it again. */
function ViewVideo({ view, name, lang, size }: { view: View; name: string; lang: Lang; size: number }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [stopped, setStopped] = useState(false);
  const [blocked, setBlocked] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the server cannot know the motion setting
  useEffect(() => setStopped(lessMotion()), []);
  useLoop(ref, stopped, setBlocked);
  const label = t2(lang, view.label);
  const resting = stopped || blocked;
  return <figure className="fit-view">
    <button type="button" className="fit-loop" data-testid="exercise-video" data-resting={resting || undefined}
      aria-label={resting ? pick(lang, `Play: ${name}, ${label.toLowerCase()} view`, `Включить: ${name}, ${label.toLowerCase()}`)
        : pick(lang, `Pause: ${name}, ${label.toLowerCase()} view`, `Пауза: ${name}, ${label.toLowerCase()}`)}
      onClick={() => {
        // a refused autoplay is started by the touch itself
        if (blocked && !stopped) ref.current?.play().then(() => setBlocked(false), () => undefined);
        else setStopped(!stopped);
      }}>
      <video ref={ref} src={view.src} poster={view.poster} width={size} height={size} muted loop playsInline preload="none" disableRemotePlayback tabIndex={-1} />
    </button>
    <figcaption>{label}</figcaption>
  </figure>;
}

/** An exercise from its three sides: the main view large, the other two under it. */
export function ExerciseViews({ id, name, lang, only }: { id: string; name: string; lang: Lang; only?: "main" }) {
  const views = exerciseVideos(id);
  if (!views.length) return null;
  return <div className="fit-views" role="group" aria-label={pick(lang, "Technique videos", "Видео техники")}>
    {(only ? views.slice(0, 1) : views).map((view, i) => <ViewVideo key={view.src} view={view} name={name} lang={lang} size={i ? 480 : 640} />)}
  </div>;
}
