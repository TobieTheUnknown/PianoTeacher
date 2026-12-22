# Notes de développement

Pour qui veut modifier ou compiler l'application. La présentation est dans le [README](../README.md).

## Organisation du code

Deux applications distinctes qui partagent le même design et la même pédagogie :

```
PianoTeacher/
├── web/        React 19 + Vite + Tone.js — une seule source pour le Web, GitHub Pages et l'app desktop Tauri 2
│   └── src-tauri/
├── android/    App native Kotlin / Jetpack Compose (audio temps réel via Oboe)
└── landing/    Site vitrine statique (GitHub Pages)
```

- **Design tokens** : `web/src/styles/tokens.css` est la source de vérité ; `android/.../ui/theme/Theme.kt` la reflète.
- **Moteur de rendu partition** : les durées jouées sont d'abord ramenées à des durées écrites (`NoteTiming.kt`), puis `Engraving.kt` calcule hampes, ligatures, silences et retours à la ligne sans dépendre de l'écran ; `SheetMusicCanvas.kt` ne fait que dessiner. Le web suit le même découpage (`noteTiming.js`, `engraving.js`, `sheetMusic.js`). Glyphes : police Bravura (licence OFL).
- **Export PDF** : les mêmes fonctions dessinent l'écran et le PDF, en vectoriel et sans bibliothèque ajoutée (`ScorePdf.kt` avec le `PdfDocument` d'Android ; `scorePdf.js` et `pdfCanvas.js` sur le web).
- **Synchro** : tout le timing LivePlay est ancré sur l'horloge audio (`Tone.now()`), avec un offset audio/visuel calibrable par un assistant de taps dans les Réglages.
- **Données** : chaque application conserve actuellement sa propre bibliothèque locale ; il n'y a pas encore de synchronisation entre Web, desktop et Android.

## Développer

```bash
# Web (port 8322)
cd web && npm install && npm run dev

# App Mac
cd web && npx tauri build --bundles app

# Android (JDK 17 requis)
cd android && JAVA_HOME=/path/to/jdk-17 ./gradlew :app:assembleDebug
```

## Publier le site

Le site et la version Web sont construits depuis `landing/` et `web/`, puis publiés automatiquement à chaque changement de ces dossiers sur `main` (`.github/workflows/web.yml`). La branche `gh-pages` n'est plus utilisée.
