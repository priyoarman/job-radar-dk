import { describe, expect, it } from "vitest";
import { isAuthorized } from "../src/lib/auth";

const basic = (user: string, pass: string) => `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;

describe("isAuthorized", () => {
  it.each([
    ["right password, any user name", basic("me", "s3cret"), "s3cret", true],
    ["right password, empty user name", basic("", "s3cret"), "s3cret", true],
    ["password containing a colon", basic("me", "a:b"), "a:b", true],
    ["wrong password", basic("me", "nope"), "s3cret", false],
    ["no header", null, "s3cret", false],
    ["not Basic auth", "Bearer s3cret", "s3cret", false],
    ["header without a colon", `Basic ${Buffer.from("s3cret").toString("base64")}`, "s3cret", false],
    ["password not configured", basic("me", ""), undefined, false],
    ["empty password configured", basic("me", ""), "", false],
  ])("%s", (_name, header, password, expected) => {
    expect(isAuthorized(header, password)).toBe(expected);
  });
});
