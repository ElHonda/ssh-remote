//! Janelas separadas (pop-out): permite que a janela principal abra, com `window.open`, janelas filhas
//! do sistema onde o dockview coloca um grupo de abas (dá para levar a outro monitor).
//!
//! A janela filha só carrega a página em branco do próprio app (`/popout.html`): todo o código
//! (terminais, sessões, atalhos) continua rodando na janela principal, e o dockview apenas move os
//! elementos para lá. Por isso ela **não recebe permissões** do Tauri e qualquer outro endereço é
//! negado, para uma página não confiável não conseguir abrir janelas dentro do app.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder};

pub const POPOUT_PATH: &str = "/popout.html";

/// Mesma origem (esquema, host e porta). `Url::origin()` não serve: nos esquemas próprios (como
/// `tauri://localhost`) ela é "opaca" e nunca é igual a nada.
fn same_origin(a: &Url, b: &Url) -> bool {
    a.scheme() == b.scheme()
        && a.host_str() == b.host_str()
        && a.port_or_known_default() == b.port_or_known_default()
}

/// A janela filha só pode ser a página em branco do app, na mesma origem da janela principal.
pub fn popout_allowed(main: &Url, requested: &Url) -> bool {
    same_origin(main, requested) && requested.path() == POPOUT_PATH
}

/// Cria a janela principal a partir do `tauri.conf.json` (que a declara com `create: false`) já com o
/// tratamento de `window.open`.
pub fn create_main_window(app: &AppHandle) -> tauri::Result<()> {
    let Some(config) = app.config().app.windows.first().cloned() else {
        return Ok(());
    };
    let handle = app.clone();
    let counter = Arc::new(AtomicUsize::new(0));
    WebviewWindowBuilder::from_config(app, &config)?
        .on_new_window(move |url, features| {
            let Some(main) = handle.get_webview_window("main").and_then(|w| w.url().ok()) else {
                return NewWindowResponse::Deny;
            };
            if !popout_allowed(&main, &url) {
                return NewWindowResponse::Deny;
            }
            let n = counter.fetch_add(1, Ordering::Relaxed);
            let built = WebviewWindowBuilder::new(
                &handle,
                format!("popout-{n}"),
                WebviewUrl::External(url),
            )
            .window_features(features)
            .title("SSH Remote")
            // O arrastar HTML5 (abas do dockview) precisa chegar à página, como na janela principal.
            .disable_drag_drop_handler()
            .build();
            match built {
                Ok(window) => NewWindowResponse::Create { window },
                Err(_) => NewWindowResponse::Deny,
            }
        })
        .build()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn allows_only_the_blank_popout_page_of_the_same_origin() {
        for main in [
            "http://localhost:1420/",
            "tauri://localhost/",
            "http://tauri.localhost/",
        ] {
            let m = u(main);
            let origin = main.trim_end_matches('/');
            assert!(
                popout_allowed(&m, &u(&format!("{origin}/popout.html"))),
                "{main}"
            );
            assert!(
                popout_allowed(&m, &u(&format!("{origin}/popout.html?x=1#y"))),
                "query e fragmento não importam"
            );
            assert!(
                !popout_allowed(&m, &u(&format!("{origin}/index.html"))),
                "outra página do app"
            );
            assert!(
                !popout_allowed(&m, &u(&format!("{origin}/popout.html/../index.html"))),
                "{main}: normalizado para /index.html"
            );
            assert!(!popout_allowed(
                &m,
                &u(&format!("{origin}/outro/popout.html"))
            ));
        }
    }

    #[test]
    fn denies_other_origins_even_with_the_right_path() {
        let main = u("http://localhost:1420/");
        for other in [
            "https://exemplo.com/popout.html",
            "http://localhost:9999/popout.html",
            "https://localhost:1420/popout.html",
            "http://127.0.0.1:1420/popout.html",
            "http://localhost.evil.com:1420/popout.html",
            "tauri://localhost/popout.html",
            "about:blank",
            "file:///etc/passwd",
            "javascript:alert(1)",
        ] {
            assert!(!popout_allowed(&main, &u(other)), "{other}");
        }
    }

    #[test]
    fn origin_comparison_handles_custom_schemes_and_default_ports() {
        assert!(same_origin(
            &u("tauri://localhost/a"),
            &u("tauri://localhost/b")
        ));
        assert!(same_origin(&u("http://a.test/"), &u("http://a.test:80/")));
        assert!(!same_origin(&u("http://a.test/"), &u("https://a.test/")));
        assert!(!same_origin(
            &u("tauri://localhost/"),
            &u("http://localhost/")
        ));
    }
}
