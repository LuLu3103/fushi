import { describe, expect, it } from "vitest";
import { bottomActive, isActive, normalizeNavPathname } from "../src/lib/nav-active";

/**
 * 静态导出启用了 trailingSlash，usePathname() 返回带尾斜杠的路径。
 * 侧栏/底栏的 active 判断必须对 `/dashboard/` 与 `/dashboard` 等价。
 */
describe("AppShell 导航高亮", () => {
  it("normalizeNavPathname 去掉尾斜杠并保留根路径", () => {
    expect(normalizeNavPathname("/dashboard/")).toBe("/dashboard");
    expect(normalizeNavPathname("/dashboard")).toBe("/dashboard");
    expect(normalizeNavPathname("/interview/mock/")).toBe("/interview/mock");
    expect(normalizeNavPathname("/")).toBe("/");
    expect(normalizeNavPathname("")).toBe("/");
  });

  const topLevel: Array<[string, string]> = [
    ["/dashboard", "/dashboard"],
    ["/textbook", "/textbook"],
    ["/literature", "/literature"],
    ["/speaking", "/speaking"],
    ["/expressions", "/expressions"],
    ["/interview", "/interview"],
    ["/settings", "/settings"],
  ];

  it.each(topLevel)("顶级栏目 %s 在带尾斜杠路径下仍高亮", (href, expectedPath) => {
    expect(isActive(href, expectedPath)).toBe(true);
    expect(isActive(href, `${expectedPath}/`)).toBe(true);
    expect(bottomActive(href, `${expectedPath}/`)).toBe(true);
  });

  it("子栏目在带尾斜杠路径下正确高亮", () => {
    expect(isActive("/textbook/notes", "/textbook/notes/")).toBe(true);
    expect(isActive("/textbook/review", "/textbook/review/")).toBe(true);
    expect(isActive("/interview/mistakes", "/interview/mistakes/")).toBe(true);
    expect(isActive("/interview/mock", "/interview/mock/")).toBe(true);
    expect(isActive("/interview/mock", "/interview/mock/session/")).toBe(true);
  });

  it("搜索页归属教材、表达页归属口语（带尾斜杠）", () => {
    expect(isActive("/textbook", "/search/")).toBe(true);
    expect(bottomActive("/textbook", "/search/")).toBe(true);
    expect(bottomActive("/speaking", "/expressions/")).toBe(true);
    expect(isActive("/interview/mock", "/interview/mistakes/")).toBe(false);
    expect(isActive("/literature", "/speaking/")).toBe(false);
  });

  it("类似前缀的无关路由不会误高亮（尾斜杠修复不扩大匹配）", () => {
    expect(isActive("/dashboard", "/dashboard-extra/")).toBe(false);
    expect(isActive("/literature", "/literature-archive/")).toBe(false);
    expect(isActive("/interview", "/interviews/")).toBe(false);
    expect(bottomActive("/interview", "/interview/mock/")).toBe(true);
    expect(bottomActive("/interview", "/interviews/")).toBe(true); // 底栏沿用既有的 startsWith 语义（应用内无 /interviews 路由）
  });
});
