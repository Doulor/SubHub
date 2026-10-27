/**
 * 加密 / 签名工具。
 *
 * 三件事：
 *  1. 订阅源 URL 落库前用 AES-GCM 加密（密钥只在 Worker Secret 里）
 *  2. 订阅 token 只存 sha256，库里没有明文 —— 泄露了库也拿不到有效链接
 *  3. 登录 cookie 用 HMAC 签名，避免伪造
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

/** 二进制 → 十六进制。 */
export function toHex(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 二进制 → base64url（无填充，适合放进 URL）。 */
export function toBase64Url(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** base64url → 二进制。 */
export function fromBase64Url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
  const bin = atob(b64 + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/** sha256 十六进制摘要。 */
export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(input));
  return toHex(digest);
}

/** 生成随机 token（默认 32 字节 ≈ 43 字符 base64url）。 */
export function randomToken(bytes = 32): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

async function importAesKey(keyB64: string): Promise<CryptoKey> {
  const raw = fromBase64Url(keyB64);
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

/** 加密文本 → "iv.ciphertext"（base64url）。 */
export async function encryptText(plain: string, keyB64: string): Promise<string> {
  const key = await importAesKey(keyB64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(plain));
  return `${toBase64Url(iv)}.${toBase64Url(ct)}`;
}

/** 解密 "iv.ciphertext"。 */
export async function decryptText(payload: string, keyB64: string): Promise<string> {
  const [ivPart, ctPart] = payload.split(".");
  if (!ivPart || !ctPart) throw new Error("密文格式错误");
  const key = await importAesKey(keyB64);
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64Url(ivPart) },
    key,
    fromBase64Url(ctPart),
  );
  return dec.decode(pt);
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

/** 用 HMAC 签名（返回 base64url）。 */
export async function hmacSign(secret: string, data: string): Promise<string> {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(data));
  return toBase64Url(sig);
}

/** 校验 HMAC 签名（长度不同直接 false，避免 timing 差异）。 */
export async function hmacVerify(secret: string, data: string, sig: string): Promise<boolean> {
  const expect = await hmacSign(secret, data);
  if (expect.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < expect.length; i += 1) diff |= expect.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}