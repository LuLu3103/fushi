import { describe, expect, it } from "vitest";
import { ANDROID_APP_DOWNLOAD_URL, ANDROID_APP_PAGE_URL } from "../src/lib/android-app";

/**
 * 登录页的安卓下载按钮必须指向稳定的最新安装包地址，不能绑死某个版本文件名，
 * 也不能受站点 basePath（部署在 /fushi/ 下）影响而变成站内相对路径。
 */
describe("安卓 App 下载入口", () => {
  it("下载地址是固定的 HTTPS 绝对地址", () => {
    expect(ANDROID_APP_PAGE_URL).toBe("https://lulu3103.github.io/fushi-android/");
    expect(ANDROID_APP_DOWNLOAD_URL).toBe("https://lulu3103.github.io/fushi-android/latest.apk");
    const url = new URL(ANDROID_APP_DOWNLOAD_URL);
    expect(url.protocol).toBe("https:");
    expect(url.pathname).toBe("/fushi-android/latest.apk");
  });

  it("下载地址与更新页同源，且不指向带版本号的文件", () => {
    const page = new URL(ANDROID_APP_PAGE_URL);
    const download = new URL(ANDROID_APP_DOWNLOAD_URL);
    expect(download.origin).toBe(page.origin);
    expect(download.pathname.startsWith(page.pathname)).toBe(true);
    expect(download.pathname.endsWith("/latest.apk")).toBe(true);
    expect(download.pathname).not.toMatch(/v\d+\.\d+/i);
  });
});
