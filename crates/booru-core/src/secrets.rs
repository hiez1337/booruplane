use crate::models::{AuthStatus, SiteCredentials, SiteId};
use anyhow::{Context, Result};
#[cfg(windows)]
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use uuid::Uuid;

const DPAPI_FORMAT_V1: &str = "booruplane-dpapi-v1";

static APP_DATA_DIR_OVERRIDE: OnceLock<PathBuf> = OnceLock::new();

/// Sets the process-wide base data directory (used on mobile sandboxes via `app.path().app_data_dir()`).
pub fn set_app_data_dir_override(dir: PathBuf) -> bool {
    APP_DATA_DIR_OVERRIDE.set(dir).is_ok()
}

pub fn app_data_dir_override() -> Option<&'static PathBuf> {
    APP_DATA_DIR_OVERRIDE.get()
}

#[derive(Debug, Serialize, Deserialize)]
struct DpapiEnvelope {
    format: String,
    data_b64: String,
}

fn resolve_app_data_dir(
    override_dir: Option<&Path>,
    appdata: Option<&str>,
    home: Option<&str>,
) -> Result<PathBuf> {
    if let Some(dir) = override_dir {
        return Ok(dir.to_path_buf());
    }
    if let Some(appdata) = appdata
        && !appdata.trim().is_empty()
    {
        return Ok(PathBuf::from(appdata).join("booruplane"));
    }
    if let Some(home) = home
        && !home.trim().is_empty()
    {
        return Ok(PathBuf::from(home).join(".booruplane"));
    }
    anyhow::bail!("cannot resolve app data directory from APPDATA/USERPROFILE/HOME")
}

pub fn app_data_dir() -> Result<PathBuf> {
    let appdata = std::env::var("APPDATA").ok();
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .ok();
    resolve_app_data_dir(
        APP_DATA_DIR_OVERRIDE.get().map(PathBuf::as_path),
        appdata.as_deref(),
        home.as_deref(),
    )
}

pub fn secrets_path() -> Result<PathBuf> {
    Ok(app_data_dir()?.join("secrets.json"))
}

pub fn db_path() -> Result<PathBuf> {
    Ok(app_data_dir()?.join("booruplane.db"))
}

pub fn media_cache_dir() -> Result<PathBuf> {
    Ok(app_data_dir()?.join("cache").join("media"))
}

pub fn login_webview_dir(profile_tag: &str) -> Result<PathBuf> {
    Ok(app_data_dir()?.join("webview-login").join(profile_tag))
}

#[cfg(windows)]
mod win_sec {
    use anyhow::{bail, Context, Result};
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;
    use std::ptr;
    use windows_sys::Win32::Foundation::{
        CloseHandle, LocalFree, ERROR_SUCCESS, HANDLE, HLOCAL,
    };
    use windows_sys::Win32::Security::Authorization::{
        SetEntriesInAclW, SetNamedSecurityInfoW, EXPLICIT_ACCESS_W, NO_MULTIPLE_TRUSTEE,
        SET_ACCESS, SE_FILE_OBJECT, TRUSTEE_IS_SID, TRUSTEE_IS_USER, TRUSTEE_IS_WELL_KNOWN_GROUP,
        TRUSTEE_W,
    };
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };
    use windows_sys::Win32::Security::{
        CreateWellKnownSid, GetTokenInformation, TokenUser, WinLocalSystemSid, ACL,
        CONTAINER_INHERIT_ACE, DACL_SECURITY_INFORMATION, NO_INHERITANCE, OBJECT_INHERIT_ACE,
        PROTECTED_DACL_SECURITY_INFORMATION, PSID, TOKEN_QUERY, TOKEN_USER,
    };
    use windows_sys::Win32::Storage::FileSystem::FILE_ALL_ACCESS;
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    const DPAPI_ENTROPY: &[u8] = b"booruplane-dpapi-v1";

    pub fn dpapi_protect(plain: &[u8]) -> Result<Vec<u8>> {
        let in_blob = CRYPT_INTEGER_BLOB {
            cbData: u32::try_from(plain.len()).context("payload too large for DPAPI")?,
            pbData: plain.as_ptr() as *mut u8,
        };
        let entropy_blob = CRYPT_INTEGER_BLOB {
            cbData: DPAPI_ENTROPY.len() as u32,
            pbData: DPAPI_ENTROPY.as_ptr() as *mut u8,
        };
        let mut out_blob = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: ptr::null_mut(),
        };
        let ok = unsafe {
            CryptProtectData(
                &in_blob,
                ptr::null(),
                &entropy_blob,
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_blob,
            )
        };
        if ok == 0 || out_blob.pbData.is_null() {
            bail!(
                "CryptProtectData failed: {}",
                std::io::Error::last_os_error()
            );
        }
        let encrypted =
            unsafe { std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize) }
                .to_vec();
        unsafe {
            LocalFree(out_blob.pbData as HLOCAL);
        }
        Ok(encrypted)
    }

    pub fn dpapi_unprotect(cipher: &[u8]) -> Result<Vec<u8>> {
        let in_blob = CRYPT_INTEGER_BLOB {
            cbData: u32::try_from(cipher.len()).context("ciphertext too large for DPAPI")?,
            pbData: cipher.as_ptr() as *mut u8,
        };
        let entropy_blob = CRYPT_INTEGER_BLOB {
            cbData: DPAPI_ENTROPY.len() as u32,
            pbData: DPAPI_ENTROPY.as_ptr() as *mut u8,
        };
        let mut out_blob = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: ptr::null_mut(),
        };
        let ok = unsafe {
            CryptUnprotectData(
                &in_blob,
                ptr::null_mut(),
                &entropy_blob,
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_blob,
            )
        };
        if ok == 0 || out_blob.pbData.is_null() {
            bail!(
                "CryptUnprotectData failed: {}",
                std::io::Error::last_os_error()
            );
        }
        let plain =
            unsafe { std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize) }
                .to_vec();
        unsafe {
            ptr::write_bytes(out_blob.pbData, 0, out_blob.cbData as usize);
            LocalFree(out_blob.pbData as HLOCAL);
        }
        Ok(plain)
    }

    struct OwnedAcl(*mut ACL);

    impl Drop for OwnedAcl {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    LocalFree(self.0 as HLOCAL);
                }
            }
        }
    }

    struct OwnedHandle(HANDLE);

    impl Drop for OwnedHandle {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    CloseHandle(self.0);
                }
            }
        }
    }

    fn current_user_token_buf() -> Result<Vec<u8>> {
        let mut raw_token: HANDLE = ptr::null_mut();
        let ok = unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut raw_token) };
        if ok == 0 {
            bail!(
                "OpenProcessToken failed: {}",
                std::io::Error::last_os_error()
            );
        }
        let token = OwnedHandle(raw_token);
        let mut needed: u32 = 0;
        unsafe {
            GetTokenInformation(token.0, TokenUser, ptr::null_mut(), 0, &mut needed);
        }
        if needed == 0 {
            bail!(
                "GetTokenInformation size query failed: {}",
                std::io::Error::last_os_error()
            );
        }
        let mut buf = vec![0u8; needed as usize];
        let ok = unsafe {
            GetTokenInformation(
                token.0,
                TokenUser,
                buf.as_mut_ptr() as *mut _,
                needed,
                &mut needed,
            )
        };
        if ok == 0 {
            bail!(
                "GetTokenInformation failed: {}",
                std::io::Error::last_os_error()
            );
        }
        Ok(buf)
    }

    fn build_restrictive_dacl(is_dir: bool) -> Result<OwnedAcl> {
        let user_buf = current_user_token_buf()?;
        let token_user = unsafe { &*(user_buf.as_ptr() as *const TOKEN_USER) };
        let user_sid: PSID = token_user.User.Sid;

        let mut system_sid_buf = [0u8; 68];
        let mut system_sid_len = system_sid_buf.len() as u32;
        let system_sid: PSID = system_sid_buf.as_mut_ptr() as PSID;
        let ok = unsafe {
            CreateWellKnownSid(
                WinLocalSystemSid,
                ptr::null_mut(),
                system_sid,
                &mut system_sid_len,
            )
        };
        if ok == 0 {
            bail!(
                "CreateWellKnownSid(SYSTEM) failed: {}",
                std::io::Error::last_os_error()
            );
        }

        let inheritance = if is_dir {
            OBJECT_INHERIT_ACE | CONTAINER_INHERIT_ACE
        } else {
            NO_INHERITANCE
        };

        let entries = [
            EXPLICIT_ACCESS_W {
                grfAccessPermissions: FILE_ALL_ACCESS,
                grfAccessMode: SET_ACCESS,
                grfInheritance: inheritance,
                Trustee: TRUSTEE_W {
                    pMultipleTrustee: ptr::null_mut(),
                    MultipleTrusteeOperation: NO_MULTIPLE_TRUSTEE,
                    TrusteeForm: TRUSTEE_IS_SID,
                    TrusteeType: TRUSTEE_IS_USER,
                    ptstrName: user_sid as *mut u16,
                },
            },
            EXPLICIT_ACCESS_W {
                grfAccessPermissions: FILE_ALL_ACCESS,
                grfAccessMode: SET_ACCESS,
                grfInheritance: inheritance,
                Trustee: TRUSTEE_W {
                    pMultipleTrustee: ptr::null_mut(),
                    MultipleTrusteeOperation: NO_MULTIPLE_TRUSTEE,
                    TrusteeForm: TRUSTEE_IS_SID,
                    TrusteeType: TRUSTEE_IS_WELL_KNOWN_GROUP,
                    ptstrName: system_sid as *mut u16,
                },
            },
        ];

        let mut new_acl: *mut ACL = ptr::null_mut();
        let err = unsafe { SetEntriesInAclW(2, entries.as_ptr(), ptr::null(), &mut new_acl) };
        if err != ERROR_SUCCESS || new_acl.is_null() {
            bail!("SetEntriesInAclW failed with Win32 error {err}");
        }
        Ok(OwnedAcl(new_acl))
    }

    fn to_wide_null(s: &OsStr) -> Vec<u16> {
        s.encode_wide().chain(std::iter::once(0)).collect()
    }

    pub fn apply_strict_acl(path: &Path, is_dir: bool) -> Result<()> {
        let acl = build_restrictive_dacl(is_dir)?;
        let wide = to_wide_null(path.as_os_str());
        let err = unsafe {
            SetNamedSecurityInfoW(
                wide.as_ptr(),
                SE_FILE_OBJECT,
                DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
                ptr::null_mut(),
                ptr::null_mut(),
                acl.0,
                ptr::null(),
            )
        };
        if err != ERROR_SUCCESS {
            bail!(
                "SetNamedSecurityInfoW({}) failed with Win32 error {err}",
                path.display()
            );
        }
        Ok(())
    }

    pub fn open_restricted_temp_file(tmp_path: &Path) -> Result<std::fs::File> {
        let file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(tmp_path)
            .with_context(|| format!("failed creating restricted temp file {}", tmp_path.display()))?;
        let _ = apply_strict_acl(tmp_path, false);
        Ok(file)
    }
}

fn encode_sealed_json<T: Serialize>(value: &T) -> Result<Vec<u8>> {
    let plain = serde_json::to_vec_pretty(value)?;
    #[cfg(windows)]
    {
        let cipher = win_sec::dpapi_protect(&plain)?;
        let env = DpapiEnvelope {
            format: DPAPI_FORMAT_V1.to_string(),
            data_b64: B64.encode(&cipher),
        };
        Ok(serde_json::to_vec_pretty(&env)?)
    }
    #[cfg(not(windows))]
    {
        Ok(plain)
    }
}

enum DecodedFile<T> {
    #[cfg_attr(not(windows), allow(dead_code))]
    Sealed(T),
    LegacyPlaintext(T),
}

fn decode_file_or_legacy<T: DeserializeOwned>(raw: &str) -> Result<DecodedFile<T>> {
    let trimmed = raw.trim_start_matches('\u{feff}');
    if let Ok(env) = serde_json::from_str::<DpapiEnvelope>(trimmed)
        && env.format == DPAPI_FORMAT_V1
    {
        #[cfg(windows)]
        {
            let cipher = B64
                .decode(env.data_b64.trim())
                .context("invalid base64 in DPAPI envelope")?;
            let plain = win_sec::dpapi_unprotect(&cipher)?;
            let parsed: T = serde_json::from_slice(&plain)
                .context("invalid JSON inside decrypted DPAPI payload")?;
            return Ok(DecodedFile::Sealed(parsed));
        }
        #[cfg(not(windows))]
        {
            anyhow::bail!("DPAPI-encrypted file cannot be decrypted on non-Windows platform");
        }
    }

    let parsed: T = serde_json::from_str(trimmed).context("invalid JSON in secrets file")?;
    Ok(DecodedFile::LegacyPlaintext(parsed))
}

fn write_atomic_restricted(path: &Path, bytes: &[u8]) -> Result<()> {
    let parent = path
        .parent()
        .context("target path has no parent directory")?;
    fs::create_dir_all(parent)?;

    #[cfg(windows)]
    {
        win_sec::apply_strict_acl(parent, true)?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(parent, fs::Permissions::from_mode(0o700));
    }

    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("secrets");
    let tmp_path = parent.join(format!(".{file_name}.tmp.{}", Uuid::new_v4()));

    let write_res = (|| -> Result<()> {
        #[cfg(windows)]
        let mut file = win_sec::open_restricted_temp_file(&tmp_path)?;
        #[cfg(unix)]
        let mut file = {
            use std::os::unix::fs::OpenOptionsExt;
            fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .open(&tmp_path)?
        };
        #[cfg(not(any(windows, unix)))]
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)?;

        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);

        fs::rename(&tmp_path, path)
            .with_context(|| format!("failed replacing {}", path.display()))?;

        #[cfg(windows)]
        {
            win_sec::apply_strict_acl(path, false)?;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
        }
        Ok(())
    })();

    if write_res.is_err() {
        let _ = fs::remove_file(&tmp_path);
    }
    write_res
}

pub fn mask_secret(s: &str) -> String {
    let chars: Vec<char> = s.chars().collect();
    if chars.len() <= 8 {
        return "••••••••".to_string();
    }
    let head: String = chars[..4].iter().collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}••••{tail}")
}

pub fn extract_cookie_names(cookie_header: &str) -> Vec<String> {
    let mut names = Vec::new();
    for part in cookie_header.split(';') {
        if let Some((k, v)) = part.split_once('=') {
            let name = k.trim();
            let val = v.trim();
            if !name.is_empty() && !val.is_empty() && !names.iter().any(|n: &String| n == name) {
                names.push(name.to_string());
            }
        }
    }
    names
}

pub fn extract_cookie_value(cookie_header: &str, target_name: &str) -> Option<String> {
    for part in cookie_header.split(';') {
        if let Some((k, v)) = part.split_once('=')
            && k.trim().eq_ignore_ascii_case(target_name)
        {
            let val = v.trim();
            if !val.is_empty() {
                return Some(val.to_string());
            }
        }
    }
    None
}

/// Extracts a real numeric Rule34.xxx user ID from either `user_id` or modern `r34_uid` (`<id>.<sig>`)
/// cookies, ignoring Rule34's anonymous guest placeholder (`2` or `0`).
pub fn infer_rule34_user_id_from_cookies(cookie_header: &str) -> Option<String> {
    if let Some(uid) = extract_cookie_value(cookie_header, "user_id").filter(|uid| {
        !uid.is_empty()
            && uid != "2"
            && uid != "0"
            && uid.chars().all(|c| c.is_ascii_digit())
    }) {
        return Some(uid);
    }

    extract_cookie_value(cookie_header, "r34_uid").and_then(|raw| {
        let prefix = raw.split('.').next().unwrap_or("").trim();
        if !prefix.is_empty()
            && prefix != "2"
            && prefix != "0"
            && prefix.chars().all(|c| c.is_ascii_digit())
        {
            Some(prefix.to_string())
        } else {
            None
        }
    })
}

/// Returns `true` when the cookie header holds authenticated Rule34.xxx session cookies
/// (`__Host-session` / `r34_uid` or legacy `pass_hash` / non-guest `user_id`), ignoring
/// anonymous `cf_clearance` or `tag_blacklist` cookies.
pub fn has_rule34_auth_cookies(cookie_header: &str) -> bool {
    extract_cookie_value(cookie_header, "__Host-session").is_some()
        || extract_cookie_value(cookie_header, "pass_hash").is_some()
        || infer_rule34_user_id_from_cookies(cookie_header).is_some()
}

/// Parses a Rule34 credential snippet such as `&api_key=XXXX&user_id=12345` or `?user_id=12345&api_key=XXXX`.
pub fn parse_rule34_credential_string(raw: &str) -> (Option<String>, Option<String>) {
    let cleaned = raw.trim().trim_start_matches('?').trim_start_matches('&');
    let mut api_key: Option<String> = None;
    let mut user_id: Option<String> = None;
    for (k, v) in url::form_urlencoded::parse(cleaned.as_bytes()) {
        let key = k.trim().to_ascii_lowercase();
        let val = v.trim().to_string();
        if val.is_empty() {
            continue;
        }
        match key.as_str() {
            "api_key" => api_key = Some(val),
            "user_id" => user_id = Some(val),
            _ => {}
        }
    }
    (api_key, user_id)
}

#[derive(Debug, Default)]
pub struct SecretStore {
    sites: HashMap<String, SiteCredentials>,
}

impl SecretStore {
    pub fn load() -> Result<Self> {
        let path = secrets_path()?;
        Self::load_from_path(&path)
    }

    pub fn load_from_path(path: &Path) -> Result<Self> {
        if !path.exists() {
            return Ok(Self::default());
        }
        let raw = fs::read_to_string(path)
            .with_context(|| format!("failed reading secrets from {}", path.display()))?;
        match decode_file_or_legacy::<HashMap<String, SiteCredentials>>(&raw)
            .with_context(|| format!("invalid secrets file {}", path.display()))?
        {
            DecodedFile::Sealed(sites) => {
                #[cfg(windows)]
                {
                    if let Some(parent) = path.parent() {
                        let _ = win_sec::apply_strict_acl(parent, true);
                    }
                    let _ = win_sec::apply_strict_acl(path, false);
                }
                Ok(Self { sites })
            }
            DecodedFile::LegacyPlaintext(sites) => {
                let store = Self { sites };
                store.save_to_path(path)?;
                Ok(store)
            }
        }
    }

    pub fn save(&self) -> Result<()> {
        let path = secrets_path()?;
        self.save_to_path(&path)
    }

    pub fn save_to_path(&self, path: &Path) -> Result<()> {
        let encoded = encode_sealed_json(&self.sites)?;
        write_atomic_restricted(path, &encoded)
    }

    pub fn get(&self, site: SiteId) -> Option<&SiteCredentials> {
        self.sites.get(site.as_str()).filter(|c| !c.is_empty())
    }

    pub fn upsert(
        &mut self,
        site: SiteId,
        api_key: Option<String>,
        user_id: Option<String>,
        cookies: Option<String>,
    ) -> Result<()> {
        let entry = self
            .sites
            .entry(site.as_str().to_string())
            .or_default();

        if let Some(k) = api_key {
            let trimmed = k.trim().to_string();
            entry.api_key = if trimmed.is_empty() {
                None
            } else {
                Some(trimmed)
            };
        }
        if let Some(u) = user_id {
            let trimmed = u.trim().to_string();
            entry.user_id = if trimmed.is_empty() {
                None
            } else {
                Some(trimmed)
            };
        }
        if let Some(c) = cookies {
            let trimmed = c.trim().to_string();
            entry.cookies = if trimmed.is_empty() {
                None
            } else {
                Some(trimmed)
            };
        }

        if entry.is_empty() {
            self.sites.remove(site.as_str());
        }
        self.save()
    }

    pub fn set_full(&mut self, site: SiteId, creds: SiteCredentials) -> Result<()> {
        if creds.is_empty() {
            self.sites.remove(site.as_str());
        } else {
            self.sites.insert(site.as_str().to_string(), creds);
        }
        self.save()
    }

    pub fn clear(&mut self, site: SiteId) -> Result<()> {
        self.sites.remove(site.as_str());
        self.save()
    }

    pub fn status(&self, site: SiteId) -> AuthStatus {
        let creds = self.get(site);
        let api_key = creds.and_then(|c| c.api_key.as_deref());
        let user_id = creds.and_then(|c| c.user_id.clone());
        let cookies = creds.and_then(|c| c.cookies.as_deref());
        AuthStatus {
            site,
            has_api_key: api_key.is_some_and(|k| !k.trim().is_empty()),
            user_id,
            masked_api_key: api_key.filter(|k| !k.trim().is_empty()).map(mask_secret),
            has_cookies: cookies.is_some_and(|c| !c.trim().is_empty()),
            cookie_names: cookies.map(extract_cookie_names).unwrap_or_default(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("booruplane_test_{name}_{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn parses_rule34_credential_snippets() {
        let (k, u) = parse_rule34_credential_string("&api_key=abcdef1234567890&user_id=98765");
        assert_eq!(k.as_deref(), Some("abcdef1234567890"));
        assert_eq!(u.as_deref(), Some("98765"));

        let (k2, u2) = parse_rule34_credential_string("?user_id=42&api_key=secret_xyz");
        assert_eq!(k2.as_deref(), Some("secret_xyz"));
        assert_eq!(u2.as_deref(), Some("42"));

        let (k3, u3) = parse_rule34_credential_string("&api_key=&user_id=777");
        assert_eq!(k3, None);
        assert_eq!(u3.as_deref(), Some("777"));
    }

    #[test]
    fn dpapi_roundtrip_and_migrates_legacy_plaintext() {
        let dir = temp_dir("secrets");
        let path = dir.join("secrets.json");
        let key_val = "live_test_api_key_9876543210";
        let cookie_val = "user_id=12345; pass_hash=super_secret_hash_999";

        fs::write(
            &path,
            format!(
                r#"{{"rule34":{{"api_key":"{key_val}","user_id":"12345","cookies":"{cookie_val}"}}}}"#
            ),
        )
        .unwrap();

        let loaded = SecretStore::load_from_path(&path).unwrap();
        let creds = loaded.get(SiteId::Rule34).unwrap();
        assert_eq!(creds.api_key.as_deref(), Some(key_val));
        assert_eq!(creds.user_id.as_deref(), Some("12345"));
        assert_eq!(creds.cookies.as_deref(), Some(cookie_val));

        let on_disk = fs::read_to_string(&path).unwrap();
        assert!(!on_disk.contains(key_val), "plaintext key must not remain on disk");
        assert!(!on_disk.contains("super_secret_hash_999"), "plaintext cookie must not remain on disk");

        let status = loaded.status(SiteId::Rule34);
        assert!(status.has_api_key);
        assert!(status.has_cookies);
        assert_eq!(status.cookie_names, vec!["user_id", "pass_hash"]);
        assert_eq!(status.masked_api_key.as_deref(), Some("live••••3210"));

        let reloaded = SecretStore::load_from_path(&path).unwrap();
        assert_eq!(
            reloaded.get(SiteId::Rule34).unwrap().api_key.as_deref(),
            Some(key_val)
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn detects_modern_and_legacy_rule34_auth_cookies() {
        assert!(!has_rule34_auth_cookies("cf_clearance=abc; tag_blacklist=foo; user_id=2"));
        assert_eq!(infer_rule34_user_id_from_cookies("user_id=2; cf_clearance=x"), None);

        let modern = "cf_clearance=cf; __Host-session=sess123; r34_uid=123456.syntheticSig";
        assert!(has_rule34_auth_cookies(modern));
        assert_eq!(
            infer_rule34_user_id_from_cookies(modern).as_deref(),
            Some("123456")
        );

        let legacy = "user_id=987654; pass_hash=deadbeef";
        assert!(has_rule34_auth_cookies(legacy));
        assert_eq!(
            infer_rule34_user_id_from_cookies(legacy).as_deref(),
            Some("987654")
        );
    }

    #[test]
    fn prefers_explicit_app_data_override_for_mobile_sandboxes() {
        let sandbox = PathBuf::from("/data/user/0/app.booruplane.mobile/files");
        let resolved = resolve_app_data_dir(
            Some(&sandbox),
            Some("C:\\Users\\Demo\\AppData\\Roaming"),
            Some("C:\\Users\\Demo"),
        )
        .unwrap();
        assert_eq!(resolved, sandbox);

        let win = resolve_app_data_dir(
            None,
            Some("C:\\Users\\Demo\\AppData\\Roaming"),
            Some("C:\\Users\\Demo"),
        )
        .unwrap();
        assert_eq!(win, PathBuf::from("C:\\Users\\Demo\\AppData\\Roaming").join("booruplane"));
    }
}
