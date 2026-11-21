import assert from "node:assert/strict";
import { test } from "node:test";
import { accountDestination } from "../lib/auth/links";
import { contributionEdits } from "../lib/contributions/contributions";
import { parseProfile } from "../lib/profile/profile";
import type { SkillProfile } from "../lib/profile/types";
import { scoreFit } from "../lib/scoring/fit";

test("account navigation keeps redirects inside the app after URL normalization", () => {
  assert.equal(accountDestination("/repo/owner/name?issues=previous#issues"), "/repo/owner/name?issues=previous#issues");
  for (const value of ["https://elsewhere.example", "//elsewhere.example", "/back/..//elsewhere.example", "/\\elsewhere.example", "/account", "/\nescape"]) {
    assert.equal(accountDestination(value), "/profile", value);
  }
});

test("contribution and profile forms validate stored fields and preserve notes", () => {
  const form = new FormData();
  form.set("status", "in_progress");
  form.set("notes", "  Preserve this\nand the newline. ");
  assert.deepEqual(contributionEdits(form), { status: "in_progress", notes: "  Preserve this\nand the newline. " });
  form.set("status", "closed");
  assert.equal(contributionEdits(form), undefined);
  form.set("status", "bookmarked");
  form.set("notes", "line\0two");
  assert.equal(contributionEdits(form), undefined);
  form.set("languages", "TypeScript, typescript, C++, C#, .NET, ");
  form.set("backendLevel", "1");
  form.set("gitLevel", "0");
  form.set("openSourceLevel", "3");
  assert.deepEqual(parseProfile(form), { languages: ["TypeScript", "C++", "C#", ".NET"], backendLevel: 1, gitLevel: 0, openSourceLevel: 3 });
  form.set("gitLevel", "4");
  assert.equal(parseProfile(form), undefined);
  form.delete("gitLevel");
  assert.equal(parseProfile(form), undefined);
});

test("fit estimates respond to skill, issue difficulty and known repository languages", () => {
  const novice: SkillProfile = { languages: ["TypeScript"], backendLevel: 0, gitLevel: 0, openSourceLevel: 0 };
  const experienced: SkillProfile = { ...novice, backendLevel: 2, gitLevel: 2, openSourceLevel: 1 };
  assert.equal(scoreFit(novice, 50), 38);
  assert(scoreFit(experienced, 50, "typescript") > scoreFit(novice, 50, "typescript"));
  assert(scoreFit(experienced, 40) > scoreFit(experienced, 60));
  assert.equal(scoreFit(novice, 50, "typescript"), 46);
  assert.equal(scoreFit(novice, 50, "Python"), 30);
  assert.equal(scoreFit({ ...novice, languages: [] }, 50, "Python"), 38);
  assert.equal(scoreFit({ ...experienced, backendLevel: 3, gitLevel: 3, openSourceLevel: 3 }, 0), 100);
});
