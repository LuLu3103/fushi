import type { ReactNode } from "react";
import clsx, { type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function PageHeader({
  kicker,
  title,
  description,
  actions,
}: {
  kicker?: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="page-head animate-enter">
      <div>
        {kicker ? <p className="page-kicker">{kicker}</p> : null}
        <h1 className="page-title">{title}</h1>
        {description ? <p className="page-desc">{description}</p> : null}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  );
}

export function Spinner({ className = "" }: { className?: string }) {
  return <span aria-hidden="true" className={cn("spinner", className)} />;
}

export function LoadingBlock({ label = "正在加载…" }: { label?: string }) {
  return (
    <div className="loading-block" role="status" aria-live="polite">
      <Spinner className="spinner-dark" />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  children,
}: {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="empty-state">
      {icon ? <div className="empty-icon">{icon}</div> : null}
      <h3>{title}</h3>
      {description ? <p>{description}</p> : null}
      {children}
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={cn("skeleton", className)} aria-hidden="true" />;
}

export function InlineError({ children }: { children: ReactNode }) {
  return (
    <div className="notice notice-error" role="alert">
      {children}
    </div>
  );
}

export function Tag({ children, tone = "green" }: { children: ReactNode; tone?: "green" | "clay" | "amber" | "muted" }) {
  return <span className={cn("tag", tone === "clay" && "tag-clay", tone === "amber" && "tag-amber", tone === "muted" && "tag-muted")}>{children}</span>;
}

export function Notice({
  tone = "neutral",
  children,
  className,
}: {
  tone?: "neutral" | "error" | "success";
  children: ReactNode;
  className?: string;
}) {
  return <div className={cn("notice", tone === "error" && "notice-error", tone === "success" && "notice-success", className)}>{children}</div>;
}
