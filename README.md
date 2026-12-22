<p align="center">
  <img src="landing/assets/logo.svg" width="96" alt="Piano Teacher" />
</p>

<h1 align="center">Piano Teacher</h1>

<p align="center">
  <strong>Maîtrisez vos morceaux, phrase par phrase.</strong><br/>
</p>

<p align="center">
  <a href="https://tobietheunknown.github.io/PianoTeacher/">🌐 Site</a> ·
  <a href="https://tobietheunknown.github.io/PianoTeacher/app/">▶️ Version Web</a> ·
  <a href="https://github.com/TobieTheUnknown/PianoTeacher/releases/latest">⬇️ Télécharger (Mac / Android)</a>
</p>

---

<p align="center">
  <img src="landing/assets/shot-hero.png" width="720" alt="Vue Apprentissage" />
</p>

## Qu'est-ce que c'est ?

Piano Teacher découpe vos morceaux MIDI en **phrases et mesures**, les analyse, et **nomme ce que vous jouez** : un accompagnement répété devient un *Ostinato Do*, une basse tenue une *Pédale Ré · 8va*, chaque mesure affiche son **degré harmonique** (i, iv, VI…) en filigrane. On retient mieux ce qu'on sait nommer.

## Les trois modes

| Mode | Ce qu'il fait |
|---|---|
| **Apprentissage** | Cartes mesure par mesure : badges de motifs (ostinato, pédale), notes groupées par cycle, harmonie et degré, clavier repère |
| **Partition** | Gravure lisible : armure, chiffrage de mesure, ligatures des croches/doubles, altérations enharmoniques justes selon la tonalité (Mib, pas Ré#, en Do mineur) |
| **LivePlay** | Notes tombantes synchronisées à l'horloge audio, latence son/image calibrable, clavier MIDI branché en USB |

Et autour : un **export PDF** de la partition (A4, noir, prêt à imprimer), un **éditeur** piano-roll, une **bibliothèque** (import MIDI), un **éditeur de thèmes** complet, un métronome, des boucles de travail.

<p align="center">
  <img src="landing/assets/shot-partition.png" width="49%" alt="Partition" />
  <img src="landing/assets/shot-liveplay.png" width="49%" alt="LivePlay" />
</p>

## Installer

| Plateforme | Comment |
|---|---|
| **Web** | Rien à installer : [ouvrir l'app](https://tobietheunknown.github.io/PianoTeacher/app/) — vos morceaux restent dans votre navigateur |
| **Mac** (Apple Silicon) | [`PianoTeacher-macOS.zip`](https://github.com/TobieTheUnknown/PianoTeacher/releases/latest/download/PianoTeacher-macOS.zip) — dézippez, glissez dans Applications. Premier lancement : clic droit → Ouvrir (app non notarisée) |
| **Android** | [`PianoTeacher-Android.apk`](https://github.com/TobieTheUnknown/PianoTeacher/releases/latest/download/PianoTeacher-Android.apk) — autorisez les sources inconnues puis installez |

## Architecture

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

Les morceaux de démonstration intégrés vivent dans `web/public/demo/` (Departure, Other Promise, Halleluah, Laputa…), arrangés par [@Jotabe](https://www.twitch.tv/jotabemusique).

J'ai commencé a build l'app (et je continuerai) en parallèle du suivi de ses cours sur [twitch](https://www.twitch.tv/jotabemusique), l'app n'est donc pas parfaite et correspond surtout a mes usages (je ne l'ai pas testée sur des miliers de fichiers midi).

---

<p align="center">© 2026 Piano Teacher — fait avec 🎹</p>
