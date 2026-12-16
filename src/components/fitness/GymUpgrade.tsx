"use client";

import { useEffect, useRef, useState } from "react";
import { pick } from "@/lib/fitness/i18n";
import type { Lang } from "@/lib/fitness/types";
import { useFitness } from "./Provider";

const version = process.env.NEXT_PUBLIC_FITNESS_VERSION;
const endpoint = "/api/fitness/version";

/** A loaded document keeps running the old bundle even after the worker updates.
 * A missing, offline or incompatible response is never evidence of a new release. */
async function currentVersion(signal: AbortSignal) {
  const response = await fetch(endpoint, { cache: "no-store", credentials: "omit", signal });
  if (!response.ok || response.redirected) return;
  const data = await response.json();
  if (typeof data?.version === "string" && /^[0-9a-f]{10,64}$/.test(data.version)) return data.version;
}

export function GymUpgrade({ lang }: { lang: Lang }) {
  const { mode, pending, lastError, online } = useFitness();
  const [update, setUpdate] = useState(false);
  const [editing, setEditing] = useState(false);
  const [later, setLater] = useState(false);
  const notice = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (later || process.env.NODE_ENV !== "production" || !version) return;
    let request: AbortController | null = null;
    const check = async () => {
      if (request || document.hidden || !navigator.onLine) return;
      request = new AbortController();
      const timeout = window.setTimeout(() => request?.abort(), 10000);
      try {
        const latest = await currentVersion(request.signal);
        if (latest && !request.signal.aborted) setUpdate(latest !== version);
      } catch {
        // Offline, restricted network, or a release still being published.
      } finally {
        window.clearTimeout(timeout);
        request = null;
      }
    };
    void check();
    const timer = window.setInterval(check, 5 * 60 * 1000);
    const events = ["focus", "online", "pageshow"];
    for (const name of events) window.addEventListener(name, check);
    document.addEventListener("visibilitychange", check);
    return () => {
      request?.abort();
      window.clearInterval(timer);
      for (const name of events) window.removeEventListener(name, check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [later]);

  useEffect(() => {
    if (!update || later) return;
    const root = document.querySelector("main.fit");
    if (!root) return;
    const header = document.querySelector("header");
    const align = () => {
      if (notice.current && header) notice.current.style.top = `${header.offsetHeight + 6}px`;
    };
    align();
    const resize = new ResizeObserver(align);
    if (header) resize.observe(header);
    const check = () => setEditing(hasDraft());
    check();
    const observer = new MutationObserver(check);
    observer.observe(root, { childList: true, subtree: true });
    root.addEventListener("input", check);
    return () => { resize.disconnect(); observer.disconnect(); root.removeEventListener("input", check); };
  }, [update, later]);

  if (!update || later) return null;
  // Local logs have no upload queue to drain. A missing remote schema can be
  // the reason the device is local, without affecting durable local storage.
  const blocked = !online || mode === "loading" || pending > 0
    || !!lastError?.match(/^(storage|invalid):/);
  return (
    <div ref={notice} role="status" className="fit-note editing fit-gym-upgrade" data-testid="gym-upgrade">
      <span>{pick(lang, "Fitness update available.", "Есть обновление.")}
        {editing ? pick(lang, " Finish editing before refreshing.", " Завершите редактирование перед обновлением.")
          : blocked && pick(lang, " Waiting for connection and sync.", " Ожидаем подключения и синхронизации.")}</span>
      <button type="button" className="fit-button quiet" data-testid="gym-refresh" disabled={blocked || editing}
        onClick={() => {
          if (!blocked && navigator.onLine && !hasDraft()) window.location.reload();
        }}>{pick(lang, "Refresh", "Обновить")}</button>
      <button type="button" className="fit-button ghost" data-testid="gym-later" onClick={() => setLater(true)}>
        {pick(lang, "Later", "Позже")}
      </button>
    </div>
  );
}

function hasDraft() {
  return !!document.querySelector("main.fit .fit-gym-form:not(.fit-gym-create), main.fit .fpr-savebar, main.fit [data-gym-draft]")
    || !!document.querySelector<HTMLInputElement>("main.fit .fit-gym-create input")?.value;
}
