"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Info, TriangleAlert } from "lucide-react";

type ToastTone = "success" | "error" | "info";
type ToastItem = { id: number; message: string; tone: ToastTone };

export function notifyToast(message: string, tone: ToastTone = "success") {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("study:toast", { detail: { message, tone } }));
}

export default function ToastHost() {
  const [items, setItems] = useState<ToastItem[]>([]);
  const counter = useRef(0);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string; tone?: ToastTone }>).detail;
      if (!detail?.message) return;
      counter.current += 1;
      const id = counter.current;
      setItems((prev) => [...prev.slice(-2), { id, message: detail.message!, tone: detail.tone || "success" }]);
      window.setTimeout(() => {
        setItems((prev) => prev.filter((item) => item.id !== id));
      }, 3600);
    };
    window.addEventListener("study:toast", handler);
    return () => window.removeEventListener("study:toast", handler);
  }, []);

  return (
    <div className="toast-host" aria-live="polite" aria-atomic="false">
      {items.map((item) => (
        <div key={item.id} className={`toast ${item.tone === "error" ? "error" : ""}`} role={item.tone === "error" ? "alert" : "status"}>
          {item.tone === "success" ? <CheckCircle2 size={15} /> : item.tone === "error" ? <TriangleAlert size={15} /> : <Info size={15} />}
          <span>{item.message}</span>
        </div>
      ))}
    </div>
  );
}
