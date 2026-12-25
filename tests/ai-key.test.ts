import { describe, expect, it } from "vitest";
import { decryptApiKey, encryptApiKey } from "../src/lib/ai-key-crypto";

const TEST_SECRET = "unit-test-only-fake-service-role-secret";
const TEST_API_KEY = "sk-unit-test-only-not-a-real-key";

function tamperSegment(segment: string, byteIndex = 0): string {
  const bytes = Buffer.from(segment, "base64url");
  bytes[byteIndex] ^= 0xff;
  return bytes.toString("base64url");
}

describe("ai-key-crypto.ts", () => {
  it("AES-256-GCM 加密后可用同一密钥完整往返解密", () => {
    const encrypted = encryptApiKey(TEST_API_KEY, TEST_SECRET);
    expect(encrypted).toMatch(/^v1\./);
    expect(encrypted).not.toContain(TEST_API_KEY);
    expect(decryptApiKey(encrypted, TEST_SECRET)).toBe(TEST_API_KEY);
  });

  it("每次加密使用新的随机 IV，相同 Key 输出不同密文", () => {
    const first = encryptApiKey(TEST_API_KEY, TEST_SECRET);
    const second = encryptApiKey(TEST_API_KEY, TEST_SECRET);
    expect(first).not.toBe(second);
    expect(decryptApiKey(first, TEST_SECRET)).toBe(TEST_API_KEY);
    expect(decryptApiKey(second, TEST_SECRET)).toBe(TEST_API_KEY);
  });

  it("篡改密文后解密抛错", () => {
    const parts = encryptApiKey(TEST_API_KEY, TEST_SECRET).split(".");
    parts[3] = tamperSegment(parts[3]);
    expect(() => decryptApiKey(parts.join("."), TEST_SECRET)).toThrow();
  });

  it("篡改认证标签或版本后解密抛错", () => {
    const tagParts = encryptApiKey(TEST_API_KEY, TEST_SECRET).split(".");
    tagParts[2] = tamperSegment(tagParts[2], 1);
    expect(() => decryptApiKey(tagParts.join("."), TEST_SECRET)).toThrow();

    const versionParts = encryptApiKey(TEST_API_KEY, TEST_SECRET).split(".");
    versionParts[0] = "v2";
    expect(() => decryptApiKey(versionParts.join("."), TEST_SECRET)).toThrow();
  });

  it("使用不同密钥解密时抛错", () => {
    const encrypted = encryptApiKey(TEST_API_KEY, TEST_SECRET);
    expect(() => decryptApiKey(encrypted, "another-unit-test-only-secret")).toThrow();
  });
});
