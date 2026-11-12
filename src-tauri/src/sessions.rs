//! Registro das sessões abertas (id -> canal de entrada). Independente do Tauri para ser testável.

use crate::ssh::session::Input;
use std::collections::HashMap;
use std::sync::Mutex;
use tokio::sync::mpsc::UnboundedSender;
use tokio::sync::oneshot;

#[derive(Default)]
pub struct Sessions(Mutex<HashMap<String, UnboundedSender<Input>>>);

impl Sessions {
    pub fn insert(&self, id: String, tx: UnboundedSender<Input>) {
        self.0.lock().unwrap().insert(id, tx);
    }

    /// Envia ao id informado; ids desconhecidos (sessão já encerrada) são ignorados.
    pub fn send(&self, id: &str, input: Input) -> bool {
        match self.0.lock().unwrap().get(id) {
            Some(tx) => tx.send(input).is_ok(),
            None => false,
        }
    }

    pub fn remove(&self, id: &str) -> bool {
        self.0.lock().unwrap().remove(id).is_some()
    }

    pub fn len(&self) -> usize {
        self.0.lock().unwrap().len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

/// Perguntas do servidor (keyboard-interactive) aguardando a resposta do usuário: id -> quem espera.
#[derive(Default)]
pub struct Prompts(Mutex<HashMap<String, oneshot::Sender<Option<Vec<String>>>>>);

impl Prompts {
    pub fn insert(&self, id: String, tx: oneshot::Sender<Option<Vec<String>>>) {
        self.0.lock().unwrap().insert(id, tx);
    }

    /// Entrega a resposta (`None` = o usuário cancelou). Devolve false se o id não espera mais
    /// (já respondido, expirado ou sessão descartada), sem efeito.
    pub fn answer(&self, id: &str, answers: Option<Vec<String>>) -> bool {
        match self.0.lock().unwrap().remove(id) {
            Some(tx) => tx.send(answers).is_ok(),
            None => false,
        }
    }

    /// Esquece o id sem responder (quem esperava desiste, ex.: tempo esgotado).
    pub fn forget(&self, id: &str) {
        self.0.lock().unwrap().remove(id);
    }

    pub fn len(&self) -> usize {
        self.0.lock().unwrap().len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

#[cfg(test)]
mod prompts_tests {
    use super::*;

    #[tokio::test]
    async fn answer_reaches_the_waiter_once() {
        let p = Prompts::default();
        let (tx, rx) = oneshot::channel();
        p.insert("a".into(), tx);
        assert!(p.answer("a", Some(vec!["123456".into()])));
        assert_eq!(rx.await.unwrap(), Some(vec!["123456".to_string()]));
        assert!(!p.answer("a", None), "responder duas vezes é inofensivo");
        assert!(p.is_empty());
    }

    #[tokio::test]
    async fn cancel_is_delivered_as_none() {
        let p = Prompts::default();
        let (tx, rx) = oneshot::channel();
        p.insert("a".into(), tx);
        assert!(p.answer("a", None));
        assert_eq!(rx.await.unwrap(), None);
    }

    #[test]
    fn unknown_id_and_dropped_waiter_are_ignored() {
        let p = Prompts::default();
        assert!(!p.answer("nope", None));
        let (tx, rx) = oneshot::channel();
        p.insert("a".into(), tx);
        drop(rx);
        assert!(
            !p.answer("a", Some(vec![])),
            "ninguém esperando: falha sem pânico"
        );
    }

    #[test]
    fn forget_removes_without_answering() {
        let p = Prompts::default();
        let (tx, mut rx) = oneshot::channel();
        p.insert("a".into(), tx);
        p.forget("a");
        assert!(p.is_empty());
        assert!(rx.try_recv().is_err());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::sync::mpsc;

    #[test]
    fn insert_send_remove() {
        let s = Sessions::default();
        let (tx, mut rx) = mpsc::unbounded_channel();
        s.insert("a".into(), tx);
        assert_eq!(s.len(), 1);
        assert!(s.send("a", Input::Data(b"x".to_vec())));
        assert!(matches!(rx.try_recv(), Ok(Input::Data(d)) if d == b"x"));
        assert!(s.remove("a"));
        assert!(!s.remove("a"), "remover duas vezes é inofensivo");
        assert!(s.is_empty());
    }

    #[test]
    fn unknown_id_is_ignored() {
        let s = Sessions::default();
        assert!(!s.send("nope", Input::Close));
    }

    #[test]
    fn send_fails_after_receiver_dropped() {
        let s = Sessions::default();
        let (tx, rx) = mpsc::unbounded_channel();
        s.insert("a".into(), tx);
        drop(rx);
        assert!(!s.send("a", Input::Close));
    }

    #[test]
    fn ids_are_independent_under_concurrency() {
        use std::sync::Arc;
        let s = Arc::new(Sessions::default());
        let handles: Vec<_> = (0..16)
            .map(|t| {
                let s = s.clone();
                std::thread::spawn(move || {
                    for i in 0..500 {
                        let id = format!("{t}-{i}");
                        let (tx, _rx) = mpsc::unbounded_channel();
                        s.insert(id.clone(), tx);
                        assert!(s.remove(&id));
                    }
                })
            })
            .collect();
        handles.into_iter().for_each(|h| h.join().unwrap());
        assert!(s.is_empty());
    }
}
