// SPDX-License-Identifier: GPL-3.0-only
//! Only this allowlist of bundled code and styling can be cached by a browser.
//! HTML and all chart data keep the default no-store policy.
use super::{response, Response, StatusCode};
use axum::http::{header::CACHE_CONTROL, HeaderValue};
use sha2::{Digest, Sha256};
use std::sync::OnceLock;

macro_rules! assets {
    ($($name:literal),+ $(,)?) => {
        &[$((concat!("/", $name), include_bytes!(concat!("../web/", $name)))),+]
    };
}

const FILES: &[(&str, &[u8])] = assets!(
    "style.css",
    "app.js",
    "i18n.js",
    "shell.js",
    "features.js",
    "view.js",
    "gestures.js",
    "photos.js",
    "routing.js",
    "voyages.js",
    "boat.js",
    "route-panel.js",
    "places.js",
    "place-panel.js",
    "measure.js",
    "compare.js",
    "imagery.js",
    "flight.js",
    "profile-data.js",
    "profile.js",
    "terrain.js",
    "terrain-grid.js",
    "ahead.js",
    "relief.js",
    "archipelago.js",
    "marks.js",
    "vendor/three.module.min.js",
    "vendor/three.core.min.js",
);

// One release-wide namespace keeps dynamic imports and Three.js' relative
// module paths on the same revision. The bare URLs remain usable by tools.
fn prefix() -> &'static str {
    static PREFIX: OnceLock<String> = OnceLock::new();
    PREFIX.get_or_init(|| {
        let mut hash = Sha256::new();
        for &(name, bytes) in FILES {
            hash.update(name);
            hash.update((bytes.len() as u64).to_le_bytes());
            hash.update(bytes);
        }
        let digest = format!("{:x}", hash.finalize());
        format!("/assets/{}", &digest[..24])
    })
}

pub fn index() -> &'static str {
    static INDEX: OnceLock<String> = OnceLock::new();
    INDEX.get_or_init(|| {
        let base = prefix();
        include_str!("../web/index.html")
            .replace("src=\"/", &format!("src=\"{base}/"))
            .replace("href=\"/style.css\"", &format!("href=\"{base}/style.css\""))
    })
}

pub fn serve(path: &str, gzip: bool) -> Option<Response> {
    let versioned = path.starts_with("/assets/");
    let key = if versioned {
        path.strip_prefix(prefix())?
    } else {
        path
    };
    let &(_, bytes) = FILES.iter().find(|f| f.0 == key)?;
    let mime = if key.ends_with(".css") {
        "text/css; charset=utf-8"
    } else {
        "text/javascript; charset=utf-8"
    };
    let mut res = response(StatusCode::OK, bytes.to_vec(), mime, gzip);
    if versioned {
        res.headers_mut().insert(
            CACHE_CONTROL,
            HeaderValue::from_static("private, max-age=31536000, immutable"),
        );
    }
    Some(res)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_current_bundled_assets_are_immutable() {
        let base = prefix();
        assert!(index().contains(&format!("src=\"{base}/app.js\"")));
        assert!(index().contains(&format!("href=\"{base}/style.css\"")));
        for &(key, _) in FILES {
            let resource = format!("{base}{key}");
            assert!(serve(&resource, true).unwrap().headers()[CACHE_CONTROL]
                .to_str()
                .unwrap()
                .contains("immutable"));
            assert_eq!(
                serve(key, false).unwrap().headers()[CACHE_CONTROL],
                "no-store"
            );
        }
        for path in [
            "/api/features",
            "/charts/chart.img",
            "/../app.js",
            "/index.html",
        ] {
            assert!(serve(&format!("{base}{path}"), false).is_none());
        }
        assert!(serve("/assets/different/app.js", false).is_none());
    }
}
