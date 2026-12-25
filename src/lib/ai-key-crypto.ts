import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const ENVELOPE_VERSION = "v1";
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const KEY_BYTES = 32;
const HKDF_SALT = Buffer.from("study-ai-key-cookie:hkdf-salt:v1", "utf8");
const HKDF_INFO = Buffer.from("study-ai-key-cookie:aes-256-gcm:v1", "utf8");
const AAD = Buffer.from("study-ai-key-cookie:v1", "utf8");
const BASE64URL = /^[A-Za-z0-9_-]+$/;

function resolveSecret(secret?: string): string {
  const value = (secret ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!value || value.includes("YOUR_SERVICE_ROLE")) {
    throw new Error("缺少可用于加密 API Key 的服务端密钥 SUPABASE_SERVICE_ROLE_KEY。");
  }
  return value;
}

function deriveKey(secret: string): Buffer {
  return Buffer.from(
    hkdfSync("sha256", Buffer.from(secret, "utf8"), HKDF_SALT, HKDF_INFO, KEY_BYTES),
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

/**
 * 使用 AES-256-GCM 加密 API Key。密钥由服务端密钥经 HKDF-SHA256 派生，
 * 返回可直接写入 cookie 的不透明字符串：v1.<iv>.<authTag>.<ciphertext>。
 */
export function encryptApiKey(apiKey: string, secret?: string): string {
  if (typeof apiKey !== "string" || apiKey.length === 0) {
    throw new Error("API Key 不能为空。");
  }
  const key = deriveKey(resolveSecret(secret));
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: AUTH_TAG_BYTES });
  cipher.setAAD(AAD);
  const ciphertext = Buffer.concat([cipher.update(apiKey, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return [
    ENVELOPE_VERSION,
    iv.toString("base64url"),
    authTag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

/**
 * 解密 encryptApiKey 生成的不透明字符串。密文被改动、格式错误或密钥不匹配时抛错。
 */
export function decryptApiKey(encrypted: string, secret?: string): string {
  const key = deriveKey(resolveSecret(secret));
  try {
    if (typeof encrypted !== "string") throw new Error("invalid envelope");
    const parts = encrypted.split(".");
    if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) throw new Error("invalid envelope");
    const iv = decodeSegment(parts[1], IV_BYTES);
    const authTag = decodeSegment(parts[2], AUTH_TAG_BYTES);
    const ciphertext = decodeSegment(parts[3]);
    if (ciphertext.length === 0) throw new Error("invalid envelope");

    const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: AUTH_TAG_BYTES });
    decipher.setAAD(AAD);
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return plaintext.toString("utf8");
  } catch {
    throw new Error("API Key 密文无效、已损坏或加密密钥不匹配。");
  }
}
