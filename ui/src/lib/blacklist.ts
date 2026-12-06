import type { Post, Rating } from "../types";

export type BlacklistRuleKind = "tag" | "combo" | "rating" | "user";

export function normalizeBlacklistRule(raw: string): string {
  const tokens = raw
    .trim()
    .split(/\s+/)
    .map((t) => t.toLowerCase())
    .filter((t) => t.length > 0 && t !== "+");
  if (tokens.length === 0) return "";
  if (tokens.length === 1) return tokens[0];
  const deduped: string[] = [];
  for (const tok of tokens) {
    if (!deduped.includes(tok)) deduped.push(tok);
  }
  return deduped.join(" + ");
}

export function splitBlacklistRuleTokens(rule: string): string[] {
  const norm = normalizeBlacklistRule(rule);
  if (!norm) return [];
  return norm.includes(" + ") ? norm.split(" + ") : [norm];
}

export function isComboRule(rule: string): boolean {
  return normalizeBlacklistRule(rule).includes(" + ");
}

export function classifyBlacklistRule(rule: string): BlacklistRuleKind {
  const norm = normalizeBlacklistRule(rule);
  if (norm.includes(" + ")) return "combo";
  const bare = norm.startsWith("-") ? norm.slice(1) : norm;
  if (bare.startsWith("rating:")) return "rating";
  if (bare.startsWith("user:")) return "user";
  return "tag";
}

export function parseBulkBlacklistInput(raw: string, asCombo: boolean): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const pushNorm = (candidate: string) => {
    const norm = normalizeBlacklistRule(candidate);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  };
  for (const rawLine of trimmed.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    // Treat line as a combo rule when explicitly in combo mode or containing a standalone '+' operator.
    // Preserves embedded '+' inside real booru tags like `c++`, `new_game+`, `1+1`.
    if (asCombo || /(?:^|\s)\+(?:\s|$)/.test(line)) {
      pushNorm(line);
    } else {
      for (const token of line.split(/\s+/)) {
        pushNorm(token);
      }
    }
  }
  return out;
}

type CompiledTerm =
  | { kind: "tag"; value: string }
  | { kind: "rating"; values: Set<Rating> }
  | { kind: "user"; value: string };

interface CompiledCombo {
  required: CompiledTerm[];
  excluded: CompiledTerm[];
}

export interface CompiledBlacklist {
  blockedTags: Set<string>;
  blockedRatings: Set<Rating>;
  blockedUsers: Set<string>;
  combos: CompiledCombo[];
  isEmpty: boolean;
}

function parseRatingValues(raw: string): Rating[] {
  switch (raw) {
    case "g":
    case "general":
    case "s":
    case "safe":
      return ["safe", "general"];
    case "sensitive":
    case "q":
    case "questionable":
      return ["questionable", "sensitive"];
    case "e":
    case "explicit":
      return ["explicit"];
    default:
      return [];
  }
}

function parseTerm(tok: string): CompiledTerm | null {
  if (!tok) return null;
  if (tok.startsWith("rating:")) {
    const vals = parseRatingValues(tok.slice(7));
    if (vals.length > 0) return { kind: "rating", values: new Set(vals) };
  }
  if (tok.startsWith("user:")) {
    const u = tok.slice(5).trim();
    if (u) return { kind: "user", value: u };
  }
  return { kind: "tag", value: tok };
}

export function compileBlacklist(rules: string[]): CompiledBlacklist {
  const blockedTags = new Set<string>();
  const blockedRatings = new Set<Rating>();
  const blockedUsers = new Set<string>();
  const combos: CompiledCombo[] = [];

  for (const rawRule of rules) {
    const norm = normalizeBlacklistRule(rawRule);
    if (!norm) continue;
    if (norm.includes(" + ")) {
      let required: CompiledTerm[] = [];
      let excluded: CompiledTerm[] = [];
      for (const part of norm.split(" + ")) {
        if (part.startsWith("-")) {
          const t = parseTerm(part.slice(1));
          if (t) excluded.push(t);
        } else {
          const t = parseTerm(part);
          if (t) required.push(t);
        }
      }
      if (required.length === 0 && excluded.length > 0) {
        required = excluded;
        excluded = [];
      }
      if (required.length > 0) {
        combos.push({ required, excluded });
      }
    } else {
      const bare = norm.startsWith("-") ? norm.slice(1) : norm;
      const term = parseTerm(bare);
      if (!term) continue;
      if (term.kind === "tag") {
        blockedTags.add(term.value);
      } else if (term.kind === "rating") {
        for (const r of term.values) blockedRatings.add(r);
      } else {
        blockedUsers.add(term.value);
      }
    }
  }

  return {
    blockedTags,
    blockedRatings,
    blockedUsers,
    combos,
    isEmpty:
      blockedTags.size === 0 &&
      blockedRatings.size === 0 &&
      blockedUsers.size === 0 &&
      combos.length === 0,
  };
}

function postMatchesTerm(post: Post, tagSet: Set<string>, term: CompiledTerm): boolean {
  if (term.kind === "tag") return tagSet.has(term.value);
  if (term.kind === "rating") return term.values.has(post.rating);
  return post.owner !== null && post.owner.toLowerCase() === term.value;
}

export function isPostBlockedByBlacklist(post: Post, compiled: CompiledBlacklist): boolean {
  if (compiled.isEmpty) return false;
  if (compiled.blockedRatings.size > 0 && compiled.blockedRatings.has(post.rating)) {
    return true;
  }
  if (
    compiled.blockedUsers.size > 0 &&
    post.owner !== null &&
    compiled.blockedUsers.has(post.owner.toLowerCase())
  ) {
    return true;
  }
  if (compiled.blockedTags.size > 0) {
    const tags = post.tags;
    for (let i = 0; i < tags.length; i++) {
      if (compiled.blockedTags.has(tags[i].name.toLowerCase())) {
        return true;
      }
    }
  }
  if (compiled.combos.length > 0) {
    const tagSet = new Set<string>();
    const tags = post.tags;
    for (let i = 0; i < tags.length; i++) {
      tagSet.add(tags[i].name.toLowerCase());
    }
    for (let c = 0; c < compiled.combos.length; c++) {
      const combo = compiled.combos[c];
      let allReq = true;
      for (let i = 0; i < combo.required.length; i++) {
        if (!postMatchesTerm(post, tagSet, combo.required[i])) {
          allReq = false;
          break;
        }
      }
      if (!allReq) continue;
      let anyExcl = false;
      for (let i = 0; i < combo.excluded.length; i++) {
        if (postMatchesTerm(post, tagSet, combo.excluded[i])) {
          anyExcl = true;
          break;
        }
      }
      if (!anyExcl) return true;
    }
  }
  return false;
}

export function filterPostsByBlacklist(posts: Post[], compiled: CompiledBlacklist): Post[] {
  if (compiled.isEmpty || posts.length === 0) return posts;
  const out: Post[] = [];
  for (let i = 0; i < posts.length; i++) {
    if (!isPostBlockedByBlacklist(posts[i], compiled)) {
      out.push(posts[i]);
    }
  }
  return out;
}
