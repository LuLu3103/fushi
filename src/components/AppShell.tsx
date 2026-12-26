"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BookMarked,
  BookOpen,
  BookmarkX,
  ChevronRight,
  Layers,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  Mic,
  NotebookPen,
  Quote,
  Settings,
  Timer,
  X,
  type LucideIcon,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { BrandMark } from "./BrandMark";
import ToastHost, { notifyToast } from "./ToastHost";

type NavItem = { label: string; href: string; icon: LucideIcon };
type NavGroup = { label: string; items: NavItem[] };

const NAV_GROUPS: NavGroup[] = [
  { label: "总览", items: [{ label: "今日首页", href: "/dashboard", icon: LayoutDashboard }] },
  {
    label: "教材学习",
    items: [
      { label: "教材精读", href: "/textbook", icon: BookOpen },
      { label: "章节笔记", href: "/textbook/notes", icon: NotebookPen },
      { label: "闪卡复习", href: "/textbook/review", icon: Layers },
    ],
  },
  {
    label: "每日积累",
    items: [
      { label: "文献打卡", href: "/literature", icon: BookMarked },
      { label: "口语练习", href: "/speaking", icon: Mic },
      { label: "表达积累", href: "/expressions", icon: Quote },
    ],
  },
  {
    label: "面试准备",
    items: [
      { label: "刷题训练", href: "/interview", icon: ListChecks },
      { label: "错题本", href: "/interview/mistakes", icon: BookmarkX },
      { label: "模拟面试", href: "/interview/mock", icon: Timer },
    ],
  },
  {
    label: "系统",
    items: [{ label: "设置", href: "/settings", icon: Settings }],
  },
];

const BOTTOM_NAV: { label: string; href: string; icon: LucideIcon }[] = [
  { label: "首页", href: "/dashboard", icon: LayoutDashboard },
  { label: "教材", href: "/textbook", icon: BookOpen },
  { label: "文献", href: "/literature", icon: BookMarked },
  { label: "口语", href: "/speaking", icon: Mic },
  { label: "面试", href: "/interview", icon: ListChecks },
];

function isActive(href: string, pathname: string): boolean {
  if (href === "/dashboard") return pathname === "/dashboard";
  if (href === "/textbook") return pathname === "/textbook" || pathname.startsWith("/search");
  if (href === "/textbook/notes") return pathname === "/textbook/notes" || pathname.startsWith("/textbook/notes/");
  if (href === "/textbook/review") return pathname.startsWith("/textbook/review");
  if (href === "/literature") return pathname === "/literature";
  if (href === "/speaking") return pathname === "/speaking";
  if (href === "/expressions") return pathname === "/expressions";
  if (href === "/interview") return pathname === "/interview" || pathname === "/interview/import";
  if (href === "/interview/mistakes") return pathname.startsWith("/interview/mistakes");
  if (href === "/interview/mock") return pathname.startsWith("/interview/mock");
  return pathname.startsWith(href);
}

function bottomActive(href: string, pathname: string): boolean {
  if (href === "/textbook") return pathname.startsWith("/textbook") || pathname.startsWith("/search");
  if (href === "/speaking") return pathname.startsWith("/speaking") || pathname.startsWith("/expressions");
  if (href === "/interview") return pathname.startsWith("/interview");
  return pathname.startsWith(href);
}

export default function AppShell({ userEmail, children }: { userEmail: string; children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      router.replace("/login");
      router.refresh();
    } catch {
      notifyToast("退出登录失败，请检查网络后重试。", "error");
      setSigningOut(false);
    }
  }

  const displayName = userEmail.split("@")[0] || "学习者";
  const initial = displayName.slice(0, 1).toUpperCase();

  return (
    <div className="app-frame">
      {drawerOpen ? <button type="button" className="sidebar-scrim" aria-label="关闭导航" onClick={() => setDrawerOpen(false)} /> : null}
      <aside className={`app-sidebar ${drawerOpen ? "open" : ""}`} aria-label="主导航">
        <div className="sidebar-brand">
          <BrandMark />
          <div>
            <p className="brand-title">复试备考系统</p>
            <p className="brand-subtitle">ONCOLOGY · STUDY NOTES</p>
          </div>
        </div>

        <nav className="sidebar-nav">
          {NAV_GROUPS.map((group) => (
            <div className="nav-group" key={group.label}>
              <p className="nav-group-label">{group.label}</p>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = isActive(item.href, pathname);
                return (
                  <Link key={item.href} href={item.href} className={`nav-link ${active ? "active" : ""}`} aria-current={active ? "page" : undefined}>
                    <Icon size={16} strokeWidth={1.8} />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="sidebar-quote">
          “慢慢来，比较快。”
          <span>把一页书，读成自己的话。</span>
        </div>

        <div className="sidebar-user">
          <div className="user-avatar" aria-hidden="true">
            {initial}
          </div>
          <div className="user-meta">
            <strong title={userEmail}>{displayName}</strong>
            <span>个人学习空间</span>
          </div>
          <button type="button" className="sidebar-signout" onClick={signOut} disabled={signingOut} aria-label="退出登录" title="退出登录">
            <LogOut size={15} />
          </button>
        </div>
      </aside>

      <div className="app-main">
        <header className="mobile-top">
          <Link href="/dashboard" className="mobile-top-brand">
            <BrandMark />
            复试备考系统
          </Link>
          <button type="button" className="icon-btn" onClick={() => setDrawerOpen(true)} aria-label="打开导航菜单" aria-expanded={drawerOpen}>
            <Menu size={18} />
          </button>
        </header>

        <main className="app-content">{children}</main>

        <nav className="mobile-bottom-nav" aria-label="快捷导航">
          {BOTTOM_NAV.map((item) => {
            const Icon = item.icon;
            const active = bottomActive(item.href, pathname);
            return (
              <Link key={item.href} href={item.href} className={`bottom-nav-item ${active ? "active" : ""}`} aria-current={active ? "page" : undefined}>
                <Icon size={18} strokeWidth={1.8} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <ToastHost />
    </div>
  );
}
