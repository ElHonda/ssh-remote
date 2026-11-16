//! Cofre de segredos: arquivo criptografado (Argon2id + XChaCha20-Poly1305) com senha mestra.
//! O arquivo de conexões guarda só a referência (`secret_ref`), nunca a senha.

use argon2::Argon2;
use chacha20poly1305::aead::rand_core::RngCore;
use chacha20poly1305::aead::{Aead, KeyInit, OsRng};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

#[derive(Debug, thiserror::Error)]
pub enum VaultError {
    #[error("senha mestra incorreta ou cofre corrompido")]
    BadPassword,
    #[error("io: {0}")]
    Io(#[from] std::io::Error),
    #[error("cripto: {0}")]
    Crypto(String),
}

#[derive(Serialize, Deserialize)]
struct FileFormat {
    version: u8,
    salt: Vec<u8>,
    nonce: Vec<u8>,
    data: Vec<u8>,
}

pub struct Vault {
    path: PathBuf,
    key: [u8; 32],
    salt: Vec<u8>,
    secrets: HashMap<String, String>,
}

pub(crate) fn derive(password: &str, salt: &[u8]) -> Result<[u8; 32], VaultError> {
    let mut key = [0u8; 32];
    Argon2::default()
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(|e| VaultError::Crypto(e.to_string()))?;
    Ok(key)
}

impl Vault {
    /// Abre o cofre existente ou cria um novo com a senha informada.
    pub fn open(path: &Path, password: &str) -> Result<Self, VaultError> {
        if !path.exists() {
            let mut salt = vec![0u8; 16];
            OsRng.fill_bytes(&mut salt);
            let key = derive(password, &salt)?;
            let v = Vault {
                path: path.to_path_buf(),
                key,
                salt,
                secrets: HashMap::new(),
            };
            v.save()?;
            return Ok(v);
        }
        let f: FileFormat = serde_json::from_slice(&std::fs::read(path)?)
            .map_err(|e| VaultError::Crypto(e.to_string()))?;
        let key = derive(password, &f.salt)?;
        let cipher = XChaCha20Poly1305::new((&key).into());
        let plain = cipher
            .decrypt(XNonce::from_slice(&f.nonce), f.data.as_ref())
            .map_err(|_| VaultError::BadPassword)?;
        let secrets =
            serde_json::from_slice(&plain).map_err(|e| VaultError::Crypto(e.to_string()))?;
        Ok(Vault {
            path: path.to_path_buf(),
            key,
            salt: f.salt,
            secrets,
        })
    }

    fn save(&self) -> Result<(), VaultError> {
        let mut nonce = [0u8; 24];
        OsRng.fill_bytes(&mut nonce);
        let cipher = XChaCha20Poly1305::new((&self.key).into());
        let plain =
            serde_json::to_vec(&self.secrets).map_err(|e| VaultError::Crypto(e.to_string()))?;
        let data = cipher
            .encrypt(XNonce::from_slice(&nonce), plain.as_ref())
            .map_err(|e| VaultError::Crypto(e.to_string()))?;
        let f = FileFormat {
            version: 1,
            salt: self.salt.clone(),
            nonce: nonce.to_vec(),
            data,
        };
        let tmp = self.path.with_extension("tmp");
        std::fs::write(&tmp, serde_json::to_vec(&f).unwrap())?;
        std::fs::rename(&tmp, &self.path)?;
        Ok(())
    }

    pub fn get(&self, id: &str) -> Option<&str> {
        self.secrets.get(id).map(String::as_str)
    }

    pub fn remove(&mut self, id: &str) -> Result<(), VaultError> {
        if self.secrets.remove(id).is_some() {
            self.save()?;
        }
        Ok(())
    }

    /// Copia o segredo `from` para `to` (usado ao duplicar conexões). Devolve false se `from` não existe.
    pub fn copy(&mut self, from: &str, to: &str) -> Result<bool, VaultError> {
        let Some(secret) = self.secrets.get(from).cloned() else {
            return Ok(false);
        };
        self.secrets.insert(to.to_string(), secret);
        self.save()?;
        Ok(true)
    }

    pub fn set_many(&mut self, items: HashMap<String, String>) -> Result<(), VaultError> {
        self.secrets.extend(items);
        self.save()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_and_wrong_password() {
        let dir = std::env::temp_dir().join(format!("vault-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("vault.json");
        let mut v = Vault::open(&path, "pw").unwrap();
        v.set_many(HashMap::from([("a".into(), "segredo".into())]))
            .unwrap();
        let v2 = Vault::open(&path, "pw").unwrap();
        assert_eq!(v2.get("a"), Some("segredo"));
        assert!(matches!(
            Vault::open(&path, "outra"),
            Err(VaultError::BadPassword)
        ));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn copy_duplicates_secret_without_touching_original() {
        let dir = std::env::temp_dir().join(format!("vault-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("vault.json");
        let mut v = Vault::open(&path, "mestra").unwrap();
        v.set_many(HashMap::from([("a".to_string(), "s3gredo".to_string())]))
            .unwrap();
        assert!(v.copy("a", "b").unwrap());
        assert!(!v.copy("inexistente", "c").unwrap());
        // Persistiu: reabrir o cofre enxerga as duas entradas.
        let v = Vault::open(&path, "mestra").unwrap();
        assert_eq!(v.get("a"), Some("s3gredo"));
        assert_eq!(v.get("b"), Some("s3gredo"));
        assert_eq!(v.get("c"), None);
        std::fs::remove_dir_all(&dir).ok();
    }
}
