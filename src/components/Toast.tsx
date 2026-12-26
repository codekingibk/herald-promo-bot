"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";

export function useToast() {
  const [toast, setToast] = useState<{ text: string; kind: "ok" | "err" } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const show = useCallback((text: string, kind: "ok" | "err" = "ok") => {
    setToast({ text, kind });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), 4200);
  }, []);

  const node: ReactNode = toast ? (
    <div className={`toast ${toast.kind}`} role="status">
      {toast.text}
    </div>
  ) : null;

  return { show, node };
}
