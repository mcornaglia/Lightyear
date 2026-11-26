import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { dbPath } from "./queries/dbPath";

const PREFIX = "enc:v1:";
let cachedKey: Buffer | undefined;

// LIGHTYEAR_SECRET_KEY (or legacy COSMOMAN_SECRET_KEY) wins; otherwise a random key is kept next to the DB.
function loadKey() {
  const fromEnv = process.env.LIGHTYEAR_SECRET_KEY || process.env.COSMOMAN_SECRET_KEY;
  if (fromEnv) return crypto.createHash("sha256").update(fromEnv).digest();
  if (dbPath === ":memory:") return crypto.randomBytes(32);
  const file = path.join(path.dirname(dbPath), "secret.key");
  const read = () => Buffer.from(fs.readFileSync(file, "utf8").trim(), "hex");
  let key: Buffer;
  try {
    key = read();
  } catch {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      fs.writeFileSync(file, crypto.randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
    } catch {
      // Another process created it first.
    }
    key = read();
  }
  if (key.length !== 32) throw new Error(`The secret key file ${file} is not valid (expected 32 bytes as hex).`);
  return key;
}

const key = () => (cachedKey ??= loadKey());

export const isEncrypted = (value: string) => value.startsWith(PREFIX);

export function encryptSecret(plain: string) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return PREFIX + [iv, cipher.getAuthTag(), data].map((part) => part.toString("base64")).join(":");
}

/** Values stored before encryption existed are returned as they are. */
export function decryptSecret(value: string) {
  if (!isEncrypted(value)) return value;
  const [iv, tag, data] = value.slice(PREFIX.length).split(":").map((part) => Buffer.from(part, "base64"));
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("A project secret cannot be decrypted: the secret key changed or its file (data/secret.key) is missing. Re-enter the secrets.");
  }
}
