import { randomBytes } from "node:crypto";
import { digestOf } from "../storage/digest.js";

export function generateCredential(): string {
  return randomBytes(24).toString("base64url");
}

export function credentialHash(token: string): string {
  return digestOf({ token });
}
