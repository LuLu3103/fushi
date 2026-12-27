import { Download, Smartphone } from "lucide-react";
import { ANDROID_APP_DOWNLOAD_URL } from "@/lib/android-app";

/**
 * 登录页的安卓 App 下载入口。
 *
 * `latest.apk` 与网站同在 lulu3103.github.io 下（同源），因此 download 属性
 * 可以让浏览器直接保存安装包，而不是打开新页面。地址由发布脚本维护为最新版本。
 */
export default function AndroidDownloadLink() {
  return (
    <a
      className="login-android-card"
      href={ANDROID_APP_DOWNLOAD_URL}
      download="fushi-android.apk"
      aria-label="下载安卓 App 最新安装包"
      title="下载安卓 App 最新安装包（安卓 7.0 及以上）"
    >
      <span className="login-android-icon" aria-hidden="true">
        <Smartphone size={18} />
      </span>
      <span className="login-android-copy">
        <strong>下载安卓 App</strong>
        <small>安卓 7.0 及以上 · 安装后自动检查更新</small>
      </span>
      <span className="login-android-action" aria-hidden="true">
        <Download size={17} />
      </span>
    </a>
  );
}
