"use client";

import Link from "next/link";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { type Lang, localPath } from "@/lib/i18n";
import { pick } from "@/lib/fitness/i18n";
import { ActionIcon, type ActionIconName } from "../site/ActionIcon";

const SECTIONS = [
  ["/fitness", "Overview", "Обзор"],
  ["/fitness/train", "Train", "Тренировка"],
  ["/fitness/program", "Program", "Программа"],
  ["/fitness/profile", "My profile", "Мой профиль"],
  ["/fitness/progress", "Progress", "Прогресс"],
  ["/fitness/exercises", "Exercises", "Упражнения"],
  ["/fitness/gyms", "Gyms", "Залы"],
  ["/fitness/nutrition", "Nutrition", "Питание"],
  ["/fitness/tools", "Calculators", "Калькуляторы"],
  ["/fitness/science", "Science", "Наука"],
] as const;

const ICONS: Record<string, ActionIconName> = {
  "/fitness": "progress", "/fitness/train": "fitness", "/fitness/program": "program",
  "/fitness/profile": "profile", "/fitness/progress": "progress", "/fitness/exercises": "fitness",
  "/fitness/gyms": "gym", "/fitness/nutrition": "food", "/fitness/tools": "tools", "/fitness/science": "science",
};

const PRIMARY = SECTIONS.filter(([path]) => ["/fitness/train", "/fitness/program", "/fitness/progress"].includes(path));
const MORE = SECTIONS.filter((section) => !PRIMARY.includes(section));

const WIDE_QUERY = "(min-width: 1100px)";
const subscribeWidth = (update: () => void) => {
  const media = window.matchMedia(WIDE_QUERY);
  media.addEventListener("change", update);
  return () => media.removeEventListener("change", update);
};
const isWide = () => window.matchMedia(WIDE_QUERY).matches;

export function SectionNavigation({ lang, current }: { lang: Lang; current: string }) {
  const nav = useRef<HTMLElement>(null);
  const menu = useRef<HTMLDetailsElement>(null);
  const wide = useSyncExternalStore(subscribeWidth, isWide, () => false);
  const selected = MORE.find(([path]) => current === path || (path !== "/fitness" && current.startsWith(path + "/")));

  // The footer and page-specific sticky controls need the actual inset, including
  // wrapped labels, larger text and the phone's safe area.
  useEffect(() => {
    const bar = nav.current;
    if (!bar) return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      root.style.setProperty("--fit-nav-height", `${bar.offsetHeight}px`);
    });
    observer.observe(bar, { box: "border-box" });
    return () => {
      observer.disconnect();
      root.style.removeProperty("--fit-nav-height");
    };
  }, []);

  useEffect(() => {
    const closeOutside = (event: Event) => {
      if (menu.current?.open && event.target instanceof Node && !menu.current.contains(event.target)) menu.current.open = false;
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && menu.current?.open) {
        menu.current.open = false;
        menu.current.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  const link = ([path, en, ru]: typeof SECTIONS[number]) => (
    <Link key={path} prefetch={false} href={localPath(lang, path)} aria-current={current === path ? "page" : undefined}
      onNavigate={() => { if (menu.current) menu.current.open = false; }}>
      <ActionIcon name={ICONS[path]} /><span>{pick(lang, en, ru)}</span>
    </Link>
  );

  return (
    <nav ref={nav} className="fit-nav" data-wide={wide || undefined} aria-label={pick(lang, "Fitness sections", "Разделы фитнеса")}>
      {(wide ? SECTIONS : PRIMARY).map(link)}
      {!wide && <details ref={menu} className="fit-nav-more">
        <summary className={selected ? "is-current" : undefined}>
          <span>{pick(lang, "More", "Ещё")}</span>
          {selected && <span className="sr-only"> · {pick(lang, selected[1], selected[2])}</span>}
          <svg width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m5 8 5 5 5-5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </summary>
        <div className="fit-nav-menu">{MORE.map(link)}</div>
      </details>}
    </nav>
  );
}
