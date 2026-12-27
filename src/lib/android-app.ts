/**
 * 安卓 App 的下载入口。
 *
 * 更新站点（GitHub Pages）与网站同源，由独立的 fushi-android 仓库托管；
 * `latest.apk` 是发布脚本每次发版时覆盖的稳定文件名，因此这里不需要随版本改动。
 * 页面/更新说明见 ANDROID_APP_PAGE_URL，自动更新清单见 manifest.json。
 */
export const ANDROID_APP_PAGE_URL = "https://lulu3103.github.io/fushi-android/";
export const ANDROID_APP_DOWNLOAD_URL = `${ANDROID_APP_PAGE_URL}latest.apk`;
