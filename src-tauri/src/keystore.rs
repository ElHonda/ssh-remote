//! Cofre do sistema operacional (Credential Manager, Keychain, Secret Service) usado só para
//! **lembrar a senha mestra** do cofre de senhas, se o usuário pedir. As senhas das conexões
//! continuam no arquivo criptografado do app; o que o SO guarda é a chave que o abre.
//!
//! O acesso fica atrás de `SecretStore` para a lógica (desbloqueio automático, entrada velha) ser
//! testada sem depender do cofre real do sistema.

use crate::vault::Vault;
use std::path::Path;

pub const SERVICE: &str = "ssh-remote";
pub const ACCOUNT: &str = "senha-mestra-do-cofre";

/// Onde a senha mestra fica guardada. Os erros viram texto para a interface.
pub trait SecretStore: Send + Sync {
    /// `Ok(None)` = nada guardado (não é erro).
    fn get(&self) -> Result<Option<String>, String>;
    fn set(&self, secret: &str) -> Result<(), String>;
    /// Apagar o que não existe também é sucesso.
    fn delete(&self) -> Result<(), String>;
}

/// O cofre real do sistema operacional.
pub struct OsStore;

impl OsStore {
    fn entry() -> Result<keyring::Entry, String> {
        keyring::Entry::new(SERVICE, ACCOUNT).map_err(|e| e.to_string())
    }
}

impl SecretStore for OsStore {
    fn get(&self) -> Result<Option<String>, String> {
        match Self::entry()?.get_password() {
            Ok(p) => Ok(Some(p)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    fn set(&self, secret: &str) -> Result<(), String> {
        Self::entry()?
            .set_password(secret)
            .map_err(|e| e.to_string())
    }

    fn delete(&self) -> Result<(), String> {
        match Self::entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }
}

/// Resultado de tentar abrir o cofre com a senha lembrada.
pub enum AutoUnlock {
    /// Abriu: aqui está o cofre.
    Unlocked(Vault),
    /// Não há senha lembrada (ou ainda não existe cofre): o usuário digita.
    NothingSaved,
    /// Havia uma senha, mas não abre mais o cofre (a senha mestra mudou?). A entrada foi apagada.
    Stale,
    /// O cofre do sistema não respondeu (sem Secret Service, bloqueado…). Nada foi apagado.
    Unavailable(String),
}

/// Tenta abrir o cofre com a senha guardada no cofre do sistema. Nunca **cria** um cofre.
pub fn auto_unlock(store: &dyn SecretStore, vault_path: &Path) -> AutoUnlock {
    if !vault_path.exists() {
        return AutoUnlock::NothingSaved;
    }
    let saved = match store.get() {
        Ok(Some(p)) => p,
        Ok(None) => return AutoUnlock::NothingSaved,
        Err(e) => return AutoUnlock::Unavailable(e),
    };
    match Vault::open(vault_path, &saved) {
        Ok(v) => AutoUnlock::Unlocked(v),
        Err(_) => {
            // Senha que não serve mais: não adianta tentar de novo a cada abertura.
            let _ = store.delete();
            AutoUnlock::Stale
        }
    }
}

#[cfg(test)]
pub mod fake {
    use super::SecretStore;
    use std::sync::Mutex;

    /// Repositório em memória para os testes. `fail` simula um cofre do sistema indisponível.
    #[derive(Default)]
    pub struct FakeStore {
        pub value: Mutex<Option<String>>,
        pub fail: Mutex<Option<String>>,
    }

    impl FakeStore {
        pub fn with(v: &str) -> Self {
            Self {
                value: Mutex::new(Some(v.to_string())),
                fail: Mutex::new(None),
            }
        }
        fn check(&self) -> Result<(), String> {
            match &*self.fail.lock().unwrap() {
                Some(e) => Err(e.clone()),
                None => Ok(()),
            }
        }
    }

    impl SecretStore for FakeStore {
        fn get(&self) -> Result<Option<String>, String> {
            self.check()?;
            Ok(self.value.lock().unwrap().clone())
        }
        fn set(&self, secret: &str) -> Result<(), String> {
            self.check()?;
            *self.value.lock().unwrap() = Some(secret.to_string());
            Ok(())
        }
        fn delete(&self) -> Result<(), String> {
            self.check()?;
            *self.value.lock().unwrap() = None;
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::fake::FakeStore;
    use super::*;
    use std::collections::HashMap;

    fn temp_vault(password: &str) -> (std::path::PathBuf, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!("keystore-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("vault.json");
        let mut v = Vault::open(&path, password).unwrap();
        v.set_many(HashMap::from([("a".to_string(), "segredo".to_string())]))
            .unwrap();
        (dir, path)
    }

    #[test]
    fn saved_master_password_unlocks_the_vault() {
        let (dir, path) = temp_vault("mestra");
        let store = FakeStore::with("mestra");
        match auto_unlock(&store, &path) {
            AutoUnlock::Unlocked(v) => assert_eq!(v.get("a"), Some("segredo")),
            _ => panic!("deveria abrir"),
        }
        assert!(
            store.value.lock().unwrap().is_some(),
            "a senha continua guardada"
        );
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn nothing_saved_means_the_user_types_it() {
        let (dir, path) = temp_vault("mestra");
        assert!(matches!(
            auto_unlock(&FakeStore::default(), &path),
            AutoUnlock::NothingSaved
        ));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_stale_password_is_forgotten_instead_of_retried_forever() {
        let (dir, path) = temp_vault("mestra");
        let store = FakeStore::with("senha-antiga");
        assert!(matches!(auto_unlock(&store, &path), AutoUnlock::Stale));
        assert!(
            store.value.lock().unwrap().is_none(),
            "a entrada inválida foi apagada"
        );
        assert!(matches!(
            auto_unlock(&store, &path),
            AutoUnlock::NothingSaved
        ));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn an_unavailable_system_store_is_reported_and_nothing_is_deleted() {
        let (dir, path) = temp_vault("mestra");
        let store = FakeStore::with("mestra");
        *store.fail.lock().unwrap() = Some("Secret Service indisponível".into());
        match auto_unlock(&store, &path) {
            AutoUnlock::Unavailable(m) => assert!(m.contains("indisponível")),
            _ => panic!("deveria avisar que o cofre do sistema não respondeu"),
        }
        *store.fail.lock().unwrap() = None;
        assert_eq!(
            store.get().unwrap().as_deref(),
            Some("mestra"),
            "nada foi apagado"
        );
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn it_never_creates_a_vault_just_because_a_password_was_saved() {
        let dir = std::env::temp_dir().join(format!("keystore-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("vault.json");
        let store = FakeStore::with("qualquer");
        assert!(matches!(
            auto_unlock(&store, &path),
            AutoUnlock::NothingSaved
        ));
        assert!(!path.exists(), "abrir sem cofre não pode criar um");
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn fake_store_contract_matches_the_real_one() {
        let s = FakeStore::default();
        assert_eq!(s.get().unwrap(), None);
        s.set("x").unwrap();
        assert_eq!(s.get().unwrap().as_deref(), Some("x"));
        s.delete().unwrap();
        s.delete().unwrap(); // apagar o que não existe é sucesso
        assert_eq!(s.get().unwrap(), None);
    }

    /// Num ambiente sem cofre do sistema (CI, contêiner, Linux sem Secret Service) o acesso real
    /// precisa **falhar rápido e sem pânico**: o app abre mesmo assim e só avisa o usuário.
    #[test]
    fn the_real_os_store_answers_or_fails_but_never_hangs_or_panics() {
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let r = std::panic::catch_unwind(|| OsStore.get());
            let _ = tx.send(r.is_ok());
        });
        let finished = rx
            .recv_timeout(std::time::Duration::from_secs(20))
            .expect("o cofre do sistema travou: o app não abriria");
        assert!(finished, "o acesso ao cofre do sistema entrou em pânico");
    }
}
