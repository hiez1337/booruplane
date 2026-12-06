pub mod planned;
pub mod rule34;

use crate::adapters::planned::PlannedAdapter;
use crate::adapters::rule34::Rule34Adapter;
use crate::models::{
    default_ai_tags, FavoriteResult, Post, PostComment, Rating, SearchQuery, SearchResult,
    SiteCredentials, SiteId, SiteInfo, TagSuggestion,
};
use anyhow::Result;
use std::collections::HashSet;
use std::future::Future;

pub trait BooruAdapter: Send + Sync {
    fn site_id(&self) -> SiteId;
    fn info(&self) -> SiteInfo;

    fn search_posts(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        query: &SearchQuery,
    ) -> impl Future<Output = Result<SearchResult>> + Send;

    fn get_post(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        post_id: u64,
    ) -> impl Future<Output = Result<Option<Post>>> + Send;

    fn autocomplete(
        &self,
        client: &reqwest::Client,
        prefix: &str,
    ) -> impl Future<Output = Result<Vec<TagSuggestion>>> + Send;

    fn get_comments(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        post_id: u64,
    ) -> impl Future<Output = Result<Vec<PostComment>>> + Send;

    fn get_favorites(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        user_id: &str,
        page: u32,
    ) -> impl Future<Output = Result<SearchResult>> + Send;

    fn add_favorite(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        post_id: u64,
    ) -> impl Future<Output = Result<FavoriteResult>> + Send;

    fn remove_favorite(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        post_id: u64,
    ) -> impl Future<Output = Result<FavoriteResult>> + Send;
}

/// Zero-cost static dispatch adapter enum (eliminates `async-trait` proc-macro & per-call `Box::pin`).
pub enum SiteAdapter {
    Rule34(Rule34Adapter),
    Planned(PlannedAdapter),
}

impl SiteAdapter {
    pub fn site_id(&self) -> SiteId {
        <Self as BooruAdapter>::site_id(self)
    }

    pub fn info(&self) -> SiteInfo {
        <Self as BooruAdapter>::info(self)
    }

    pub async fn search_posts(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        query: &SearchQuery,
    ) -> Result<SearchResult> {
        <Self as BooruAdapter>::search_posts(self, client, creds, query).await
    }

    pub async fn get_post(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        post_id: u64,
    ) -> Result<Option<Post>> {
        <Self as BooruAdapter>::get_post(self, client, creds, post_id).await
    }

    pub async fn autocomplete(
        &self,
        client: &reqwest::Client,
        prefix: &str,
    ) -> Result<Vec<TagSuggestion>> {
        <Self as BooruAdapter>::autocomplete(self, client, prefix).await
    }

    pub async fn get_comments(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        post_id: u64,
    ) -> Result<Vec<PostComment>> {
        <Self as BooruAdapter>::get_comments(self, client, creds, post_id).await
    }

    pub async fn get_favorites(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        user_id: &str,
        page: u32,
    ) -> Result<SearchResult> {
        <Self as BooruAdapter>::get_favorites(self, client, creds, user_id, page).await
    }

    pub async fn add_favorite(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        post_id: u64,
    ) -> Result<FavoriteResult> {
        <Self as BooruAdapter>::add_favorite(self, client, creds, post_id).await
    }

    pub async fn remove_favorite(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        post_id: u64,
    ) -> Result<FavoriteResult> {
        <Self as BooruAdapter>::remove_favorite(self, client, creds, post_id).await
    }
}

impl BooruAdapter for SiteAdapter {
    fn site_id(&self) -> SiteId {
        match self {
            SiteAdapter::Rule34(a) => a.site_id(),
            SiteAdapter::Planned(a) => a.site_id(),
        }
    }

    fn info(&self) -> SiteInfo {
        match self {
            SiteAdapter::Rule34(a) => a.info(),
            SiteAdapter::Planned(a) => a.info(),
        }
    }

    async fn search_posts(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        query: &SearchQuery,
    ) -> Result<SearchResult> {
        match self {
            SiteAdapter::Rule34(a) => a.search_posts(client, creds, query).await,
            SiteAdapter::Planned(a) => a.search_posts(client, creds, query).await,
        }
    }

    async fn get_post(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        post_id: u64,
    ) -> Result<Option<Post>> {
        match self {
            SiteAdapter::Rule34(a) => a.get_post(client, creds, post_id).await,
            SiteAdapter::Planned(a) => a.get_post(client, creds, post_id).await,
        }
    }

    async fn autocomplete(
        &self,
        client: &reqwest::Client,
        prefix: &str,
    ) -> Result<Vec<TagSuggestion>> {
        match self {
            SiteAdapter::Rule34(a) => a.autocomplete(client, prefix).await,
            SiteAdapter::Planned(a) => a.autocomplete(client, prefix).await,
        }
    }

    async fn get_comments(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        post_id: u64,
    ) -> Result<Vec<PostComment>> {
        match self {
            SiteAdapter::Rule34(a) => a.get_comments(client, creds, post_id).await,
            SiteAdapter::Planned(a) => a.get_comments(client, creds, post_id).await,
        }
    }

    async fn get_favorites(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        user_id: &str,
        page: u32,
    ) -> Result<SearchResult> {
        match self {
            SiteAdapter::Rule34(a) => a.get_favorites(client, creds, user_id, page).await,
            SiteAdapter::Planned(a) => a.get_favorites(client, creds, user_id, page).await,
        }
    }

    async fn add_favorite(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        post_id: u64,
    ) -> Result<FavoriteResult> {
        match self {
            SiteAdapter::Rule34(a) => a.add_favorite(client, creds, post_id).await,
            SiteAdapter::Planned(a) => a.add_favorite(client, creds, post_id).await,
        }
    }

    async fn remove_favorite(
        &self,
        client: &reqwest::Client,
        creds: Option<&SiteCredentials>,
        post_id: u64,
    ) -> Result<FavoriteResult> {
        match self {
            SiteAdapter::Rule34(a) => a.remove_favorite(client, creds, post_id).await,
            SiteAdapter::Planned(a) => a.remove_favorite(client, creds, post_id).await,
        }
    }
}

/// Normalizes a blacklist rule:
/// - Single tag / rating / user: `"solo_male"`, `"rating:explicit"`, `"user:alice"`, `"-futanari"`, `"c++"`, `"new_game+"`
/// - Multi-tag combo (separated by whitespace or standalone `+`): `"cat_ears + video"` (canonical `" + "` form)
///
/// Preserves `+` characters embedded inside real booru tags (e.g. `c++`, `new_game+`, `1+1`).
pub fn normalize_blacklist_rule(raw: &str) -> String {
    let tokens: Vec<String> = raw
        .split_whitespace()
        .filter(|s| !s.is_empty() && *s != "+")
        .map(|s| s.to_ascii_lowercase())
        .collect();
    if tokens.is_empty() {
        return String::new();
    }
    if tokens.len() == 1 {
        return tokens[0].clone();
    }
    let mut deduped: Vec<String> = Vec::with_capacity(tokens.len());
    for tok in tokens {
        if !deduped.contains(&tok) {
            deduped.push(tok);
        }
    }
    deduped.join(" + ")
}

/// Parses a Rule34.xxx Account Options `#tags` textarea value (space/newline-separated tokens)
/// into deduplicated normalized blacklist rules.
pub fn parse_rule34_blacklist_text(raw: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for tok in raw.split_whitespace() {
        let norm = normalize_blacklist_rule(tok);
        if !norm.is_empty() && seen.insert(norm.clone()) {
            out.push(norm);
        }
    }
    out
}

/// Splits local blacklist rules into `(rule34_syncable_single_tokens, local_combo_rules)`.
pub fn split_syncable_blacklist(rules: &[String]) -> (Vec<String>, Vec<String>) {
    let mut syncable = Vec::new();
    let mut local_combos = Vec::new();
    let mut seen_sync = HashSet::new();

    for rule in rules {
        let norm = normalize_blacklist_rule(rule);
        if norm.is_empty() {
            continue;
        }
        if norm.contains(" + ") {
            local_combos.push(norm);
        } else if seen_sync.insert(norm.clone()) {
            syncable.push(norm);
        }
    }
    (syncable, local_combos)
}

#[derive(Debug, Clone)]
enum Term {
    Tag(String),
    Rating(u8),
    User(String),
}

#[derive(Debug, Clone)]
struct ComboRule {
    required: Vec<Term>,
    excluded: Vec<Term>,
}

fn parse_rating_mask(val: &str) -> u8 {
    match val {
        "g" | "general" => Rating::General.bit() | Rating::Safe.bit(),
        "s" | "safe" => Rating::Safe.bit() | Rating::General.bit(),
        "sensitive" => Rating::Sensitive.bit() | Rating::Questionable.bit(),
        "q" | "questionable" => Rating::Questionable.bit() | Rating::Sensitive.bit(),
        "e" | "explicit" => Rating::Explicit.bit(),
        _ => 0,
    }
}

fn parse_term(tok: &str) -> Option<Term> {
    if let Some(rest) = tok.strip_prefix("rating:") {
        let mask = parse_rating_mask(rest);
        if mask != 0 {
            return Some(Term::Rating(mask));
        }
    }
    if let Some(rest) = tok.strip_prefix("user:") {
        let u = rest.trim();
        if !u.is_empty() {
            return Some(Term::User(u.to_string()));
        }
    }
    if tok.is_empty() {
        None
    } else {
        Some(Term::Tag(tok.to_string()))
    }
}

#[inline]
fn set_contains_ascii_ci(set: &HashSet<String>, raw: &str) -> bool {
    if raw.bytes().all(|b| !b.is_ascii_uppercase()) {
        return set.contains(raw);
    }
    if raw.len() <= 128 {
        let mut buf = [0u8; 128];
        for (dst, src) in buf.iter_mut().zip(raw.bytes()) {
            *dst = src.to_ascii_lowercase();
        }
        if let Ok(s) = std::str::from_utf8(&buf[..raw.len()]) {
            return set.contains(s);
        }
    }
    set.contains(&raw.to_ascii_lowercase())
}

#[inline]
fn post_matches_term(post: &Post, term: &Term) -> bool {
    match term {
        Term::Tag(t) => post.tags.iter().any(|pt| pt.name.eq_ignore_ascii_case(t)),
        Term::Rating(mask) => (post.rating.bit() & *mask) != 0,
        Term::User(u) => post
            .owner
            .as_deref()
            .is_some_and(|owner| owner.eq_ignore_ascii_case(u)),
    }
}

/// Pre-compiled O(1) blacklist + anti-promo + AI filter engine.
pub struct CompiledPostFilter {
    blocked_tags: HashSet<String>,
    blocked_ratings: u8,
    blocked_users: HashSet<String>,
    combos: Vec<ComboRule>,
}

impl CompiledPostFilter {
    pub fn from_query(query: &SearchQuery) -> Self {
        let mut blocked_tags = HashSet::with_capacity(
            query.blacklist.len() + query.promo_tags.len() + if query.exclude_ai { 8 } else { 0 },
        );
        let mut blocked_ratings = 0u8;
        let mut blocked_users = HashSet::new();
        let mut combos = Vec::new();

        for raw_rule in &query.blacklist {
            let norm = normalize_blacklist_rule(raw_rule);
            if norm.is_empty() {
                continue;
            }
            if norm.contains(" + ") {
                let mut required = Vec::new();
                let mut excluded = Vec::new();
                for part in norm.split(" + ") {
                    if let Some(neg) = part.strip_prefix('-') {
                        if let Some(t) = parse_term(neg) {
                            excluded.push(t);
                        }
                    } else if let Some(t) = parse_term(part) {
                        required.push(t);
                    }
                }
                if required.is_empty() && !excluded.is_empty() {
                    required = std::mem::take(&mut excluded);
                }
                if !required.is_empty() {
                    combos.push(ComboRule { required, excluded });
                }
            } else {
                let bare = norm.strip_prefix('-').unwrap_or(&norm);
                match parse_term(bare) {
                    Some(Term::Tag(t)) => {
                        blocked_tags.insert(t);
                    }
                    Some(Term::Rating(mask)) => {
                        blocked_ratings |= mask;
                    }
                    Some(Term::User(u)) => {
                        blocked_users.insert(u);
                    }
                    None => {}
                }
            }
        }

        if query.anti_promo {
            for t in &query.promo_tags {
                let trimmed = t.trim().to_ascii_lowercase();
                if !trimmed.is_empty() {
                    blocked_tags.insert(trimmed);
                }
            }
        }
        if query.exclude_ai {
            for t in default_ai_tags() {
                blocked_tags.insert(t);
            }
        }

        Self {
            blocked_tags,
            blocked_ratings,
            blocked_users,
            combos,
        }
    }

    #[inline]
    pub fn is_empty(&self) -> bool {
        self.blocked_tags.is_empty()
            && self.blocked_ratings == 0
            && self.blocked_users.is_empty()
            && self.combos.is_empty()
    }

    #[inline]
    pub fn is_blocked(&self, post: &Post) -> bool {
        if self.blocked_ratings != 0 && (post.rating.bit() & self.blocked_ratings) != 0 {
            return true;
        }
        if !self.blocked_users.is_empty()
            && let Some(owner) = post.owner.as_deref()
            && set_contains_ascii_ci(&self.blocked_users, owner)
        {
            return true;
        }
        if !self.blocked_tags.is_empty() {
            for tag in &post.tags {
                if set_contains_ascii_ci(&self.blocked_tags, &tag.name) {
                    return true;
                }
            }
        }
        for combo in &self.combos {
            if combo.required.iter().all(|t| post_matches_term(post, t))
                && !combo.excluded.iter().any(|t| post_matches_term(post, t))
            {
                return true;
            }
        }
        false
    }
}

/// Applies Layer-3 anti-promo, AI-art exclusion, and user blacklist filters client-side
/// using an O(1) pre-compiled HashSet/bitmask filter engine.
/// Returns `(kept_posts, filtered_out_count)`.
pub fn apply_post_filters(posts: Vec<Post>, query: &SearchQuery) -> (Vec<Post>, usize) {
    let compiled = CompiledPostFilter::from_query(query);
    if compiled.is_empty() {
        return (posts, 0);
    }

    let before = posts.len();
    let kept: Vec<Post> = posts
        .into_iter()
        .filter(|post| !compiled.is_blocked(post))
        .collect();
    let filtered = before.saturating_sub(kept.len());
    (kept, filtered)
}
