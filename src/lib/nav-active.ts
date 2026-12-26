/**
 * 侧栏/底栏导航的 active 判断（纯函数，方便单测）。
 *
 * 静态导出启用了 `trailingSlash: true`，此时 `usePathname()` 返回带尾斜杠的路径
 *（例如 `/dashboard/`）。所有比较都先归一化掉尾斜杠，避免顶级栏目失去 active 状态。
 */
export function normalizeNavPathname(pathname: string): string {
  if (!pathname || pathname === "/") return "/";
  return pathname.replace(/\/+$/, "") || "/";
}

export function isActive(href: string, rawPathname: string): boolean {
  const pathname = normalizeNavPathname(rawPathname);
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

export function bottomActive(href: string, rawPathname: string): boolean {
  const pathname = normalizeNavPathname(rawPathname);
  if (href === "/textbook") return pathname.startsWith("/textbook") || pathname.startsWith("/search");
  if (href === "/speaking") return pathname.startsWith("/speaking") || pathname.startsWith("/expressions");
  if (href === "/interview") return pathname.startsWith("/interview");
  return pathname.startsWith(href);
}
