import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const ENVELOPE_VERSION = "v1";
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const KEY_BYTES = 32;
const HKDF_SALT = Buffer.from("study-ai-key-cookie:hkdf-salt:v1", "utf8");
const BASE64URL = /^[A-Za-z0-9_-]+$/;

export type AICookiePurpose = "api-key" | "config";

/**
 * 不同用途使用不同的 HKDF info 与 AAD，密文不能跨 cookie 用途互换。
 * "api-key" 的取值必须与旧版实现完全一致，才能继续解密用户已保存的 study_ai_key。
 */
const PURPOSE_CRYPTO: Record<AICookiePurpose, { info: Buffer; aad: Buffer }> = {
  "api-key": {
    info: Buffer.from("study-ai-key-cookie:aes-256-gcm:v1", "utf8"),
    aad: Buffer.from("study-ai-key-cookie:v1", "utf8"),
  },
  config: {
    info: Buffer.from("study-ai-config-cookie:aes-256-gcm:v1", "utf8"),
    aad: Buffer.from("study-ai-config-cookie:v1", "utf8"),
  },
};

function resolveSecret(secret?: string): string {
  const value = (secret ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!value || value.includes("YOUR_SERVICE_ROLE")) {
    throw new Error("缺少可用于加密 AI 配置的服务端密钥 SUPABASE_SERVICE_ROLE_KEY。");
  }
  return value;
}

function deriveKey(secret: string, purpose: AICookiePurpose): Buffer {
  return Buffer.from(
    hkdfSync("sha256", Buffer.from(secret, "utf8"), HKDF_SALT, PURPOSE_CRYPTO[purpose].info, KEY_BYTES),
  );
}

function decodeSegment(value: string, expectedBytes?: number): Buffer {
  if (!BASE64URL.test(value)) throw new Error("invalid segment");
  const decoded = Buffer.from(value, "base64url");
  if (expectedBytes !== undefined && decoded.length !== expectedBytes) {
    throw new Error("invalid segment length");
  }
  return decoded;
}

function encryptWithKey(payload: string, purpose: AICookiePurpose, key: Buffer): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: AUTH_TAG_BYTES });
  cipher.setAAD(PURPOSE_CRYPTO[purpose].aad);
  const ciphertext = Buffer.concat([cipher.update(payload, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return [
    ENVELOPE_VERSION,
    iv.toString("base64url"),
    authTag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

function decryptWithKey(encrypted: string, purpose: AICookiePurpose, key: Buffer): string {
  if (typeof encrypted !== "string") throw new Error("invalid envelope");
  const parts = encrypted.split(".");
  if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) throw new Error("invalid envelope");
  const iv = decodeSegment(parts[1], IV_BYTES);
  const authTag = decodeSegment(parts[2], AUTH_TAG_BYTES);
  const ciphertext = decodeSegment(parts[3]);
  if (ciphertext.length === 0) throw new Error("invalid envelope");

  const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: AUTH_TAG_BYTES });
  decipher.setAAD(PURPOSE_CRYPTO[purpose].aad);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plaintext.toString("utf8");
}

/**
 * 使用 AES-256-GCM 加密任意非空字符串（如配置 JSON）。
 * 密钥由服务端密钥经 HKDF-SHA256 派生，purpose 提供域分离；
 * 返回可直接写入 cookie 的不透明字符串：v1.<iv>.<authTag>.<ciphertext>。
 */
export function encryptAICookiePayload(payload: string, purpose: AICookiePurpose, secret?: string): string {
  if (typeof payload !== "string" || payload.length === 0) {
    throw new Error("待加密内容不能为空。");
  }
  return encryptWithKey(payload, purpose, deriveKey(resolveSecret(secret), purpose));
}

/** 解密 encryptAICookiePayload 生成的字符串；密文被改动、用途不符或密钥不匹配时抛错。 */
export function decryptAICookiePayload(encrypted: string, purpose: AICookiePurpose, secret?: string): string {
  const key = deriveKey(resolveSecret(secret), purpose);
  try {
    return decryptWithKey(encrypted, purpose, key);
  } catch {
    throw new Error("cookie 密文无效、已损坏或加密密钥不匹配。");
  }
}

/**
 * 使用 AES-256-GCM 加密 API Key。密钥由服务端密钥经 HKDF-SHA256 派生，
 * 返回可直接写入 cookie 的不透明字符串：v1.<iv>.<authTag>.<ciphertext>。
 * 与旧版实现保持逐字节一致的派生参数，兼容既有 study_ai_key cookie。
 */
export function encryptApiKey(apiKey: string, secret?: string): string {
  if (typeof apiKey !== "string" || apiKey.length === 0) {
    throw new Error("API Key 不能为空。");
  }
  return encryptWithKey(apiKey, "api-key", deriveKey(resolveSecret(secret), "api-key"));
}

/**
 * 解密 encryptApiKey 生成的不透明字符串。密文被改动、格式错误或密钥不匹配时抛错。
 */
export function decryptApiKey(encrypted: string, secret?: string): string {
  const key = deriveKey(resolveSecret(secret), "api-key");
  try {
    return decryptWithKey(encrypted, "api-key", key);
  } catch {
    throw new Error("API Key 密文无效、已损坏或加密密钥不匹配。");
  }
}
