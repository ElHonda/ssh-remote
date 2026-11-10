//! Prepara (prévia) e grava uma importação. A prévia e a gravação usam o mesmo plano.

use super::merge::{plan_merge, MergeMode, MergePlan};
use super::mremoteng::{self, ImportError};
use crate::model::{ImportReport, Node};
use crate::vault::Vault;

pub struct Prepared {
    pub report: ImportReport,
    pub plan: MergePlan,
}

#[derive(Debug, PartialEq)]
pub enum ApplyError {
    /// Há senhas a gravar e o cofre está bloqueado: nada foi gravado.
    VaultLocked,
    Vault(String),
}

pub fn prepare(
    xml: &str,
    master_password: Option<&str>,
    mode: MergeMode,
    existing: &[Node],
    current_secret: &dyn Fn(&str) -> Option<String>,
) -> Result<Prepared, ImportError> {
    let imp = mremoteng::import(xml, master_password)?;
    let plan = plan_merge(existing, &imp.roots, &imp.secrets, mode, current_secret);
    Ok(Prepared {
        report: imp.report,
        plan,
    })
}

/// Grava as senhas do plano no cofre. Sem senhas, não exige o cofre. Deve rodar ANTES de salvar a
/// árvore: se falhar, a árvore antiga continua valendo e nada fica pela metade.
pub fn commit_secrets(plan: &MergePlan, vault: Option<&mut Vault>) -> Result<(), ApplyError> {
    if plan.secrets.is_empty() {
        return Ok(());
    }
    let vault = vault.ok_or(ApplyError::VaultLocked)?;
    vault
        .set_many(plan.secrets.clone())
        .map_err(|e| ApplyError::Vault(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    const SAMPLE: &str = include_str!("../../../tests/fixtures/mRemoteExport.docker.xml");

    fn nobody(_: &str) -> Option<String> {
        None
    }

    struct Tmp(std::path::PathBuf);
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    fn temp_vault() -> (Vault, Tmp) {
        let dir = std::env::temp_dir().join(format!("apply-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        (
            Vault::open(&dir.join("vault.json"), "pw").unwrap(),
            Tmp(dir),
        )
    }

    #[test]
    fn prepare_reports_what_the_import_would_do_without_changing_anything() {
        let existing: Vec<Node> = vec![];
        let p = prepare(SAMPLE, None, MergeMode::AddOnly, &existing, &nobody).unwrap();
        assert_eq!(p.report.imported, 3);
        assert_eq!(p.plan.summary.added_connections, 3);
        assert!(existing.is_empty());
    }

    #[test]
    fn wrong_master_password_fails_before_any_plan_exists() {
        assert!(matches!(
            prepare(SAMPLE, Some("errada"), MergeMode::AddOnly, &[], &nobody),
            Err(ImportError::WrongMasterPassword)
        ));
    }

    #[test]
    fn locked_vault_with_secrets_to_store_is_refused_and_nothing_is_written() {
        let p = prepare(SAMPLE, None, MergeMode::AddOnly, &[], &nobody).unwrap();
        assert!(!p.plan.secrets.is_empty());
        assert_eq!(commit_secrets(&p.plan, None), Err(ApplyError::VaultLocked));
    }

    #[test]
    fn unlocked_vault_receives_exactly_the_planned_secrets() {
        let (mut vault, _tmp) = temp_vault();
        let p = prepare(SAMPLE, None, MergeMode::AddOnly, &[], &nobody).unwrap();
        commit_secrets(&p.plan, Some(&mut vault)).unwrap();
        for (id, pw) in &p.plan.secrets {
            assert_eq!(vault.get(id), Some(pw.as_str()));
        }
        assert_eq!(p.plan.secrets.len(), 3);
    }

    #[test]
    fn a_second_import_needs_no_vault_at_all() {
        let (mut vault, _tmp) = temp_vault();
        let first = prepare(SAMPLE, None, MergeMode::AddOnly, &[], &nobody).unwrap();
        commit_secrets(&first.plan, Some(&mut vault)).unwrap();

        let stored: HashMap<String, String> = first.plan.secrets.clone();
        let current = move |id: &str| stored.get(id).cloned();
        for mode in [MergeMode::AddOnly, MergeMode::AddAndUpdate] {
            let again = prepare(SAMPLE, None, mode, &first.plan.roots, &current).unwrap();
            assert!(again.plan.secrets.is_empty(), "{mode:?}");
            assert_eq!(
                commit_secrets(&again.plan, None),
                Ok(()),
                "{mode:?}: cofre bloqueado não atrapalha"
            );
            assert_eq!(again.plan.roots, first.plan.roots);
        }
    }
}
