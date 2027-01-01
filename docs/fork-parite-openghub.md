# Fork Hubless : peut-on atteindre au moins ce que fait OpenGHub ?

Étude du 2026-12-12, sur la branche `local/build`. Matériel :

- clavier **G915 TKL** (wpid `408E`) et souris **PRO X SUPERLIGHT 2** (wpid `40A9`), appairés au **même** récepteur LIGHTSPEED `046d:c547` (le clavier est l'appareil n°1, la souris le n°2) ;
- casque **PRO X 2 LIGHTSPEED** (dongle `046d:0af7`).

Rien n'a été écrit dans les appareils pendant cette étude : toutes les lectures ci-dessous sont en lecture seule.

## 1. Ce que changent les branches

- **`feat/onboard-format-7`** : Hubless refusait le format de mémoire 7 de la Superlight 2, donc la souris n'avait que la page
  « Device settings ». Il sait maintenant le lire et l'écrire : les pages DPI, cadence, boutons et profils sont débloquées. Pas de nouvelle
  fonction : ce sont celles de Hubless, rendues disponibles pour ce modèle. DPI, cadence et boutons testés sur le matériel.
- **`feat/battery-voltage`** : Hubless lit en plus la batterie via `0x1001`. Résultat : la batterie du G915 TKL s'affiche, et celle des
  anciennes souris G aussi.
- **`feat/keyboard-game-mode`** : nouvelle fonction, le mode jeu via `0x4522` (verrouiller Windows, Verr Maj, Menu, Insert). Le choix
  est mémorisé par Hubless et réappliqué à chaque connexion. Les verrous n'agissent que quand le mode jeu est actif, avec le bouton
  Mode jeu du clavier (confirmé sur le matériel).
- **`feat/keyboard-onboard-profile`** : nouvelles fonctions, écrites dans la mémoire du clavier (marchent Hubless fermé et sur le Mac) :
  remappage de F1–F12 (touche, F13–F24, multimédia, désactivée) sans détournement logiciel, et effets d'éclairage par zone (logo,
  touches) : éteint, couleur, respiration, cycle.
- **`feat/headset-centurion`** : casque PRO X 2 LIGHTSPEED (protocole Centurion) : batterie, retour micro (sidetone) et veille
  automatique, testés sur le matériel. L'égaliseur reste à faire.
- **`fix/webcam-reset`** : correction d'un bug d'origine : la remise à zéro de la caméra échouait (« Permission denied ») quand la
  balance des blancs était en automatique. Testé sur une StreamCam.
- **`local/build`** : toutes ces branches réunies, plus ce document. C'est la base de l'AppImage du fork.

Chaque branche `feat/…` part de `b716f07` (Hubless 0.23.0) et peut devenir sa propre pull request.

## 2. Ce que les appareils annoncent (HID++ 2.0)

- **G915 TKL** : `0001 0003 0005 1d4b 0020 0007 1001 1814 1815 8071 8081 1b04 1bc0 4100 4522 4540 8010 8020 8030 8040 8100 8060
  00c2 00d0 1802 1803 1806 1813 1805 1830 1890 1891 18a1 1e00 1eb0 1861 18b0`
- **Superlight 2** : `0001 0003 0005 1d4b 0020 1004 2250 2251 2202 8090 80e0 8061 8100 8110 1500 1801 1802 1803 1806 1817 1805
  1830 1875 1861 1890 18a1 1e00 1e02 1e22 1602 1eb0 18b1`

Fonctions utiles : `0x1001` tension de la batterie, `0x1004` batterie unifiée, `0x2202` DPI étendu, `0x4522` désactivation de touches
(mode jeu), `0x8010` touches G, `0x8020` touches M, `0x8030` touche MR, `0x8040` luminosité, `0x8071` effets RGB, `0x8081` RGB par touche,
`0x8100` profils internes, `0x8110` « button spy ».

## 3. Comparatif

Légende : ✅ fait · 🟢 faisable, effort faible · 🟡 faisable, effort moyen ou recherche à faire · 🔴 gros chantier ou contraire à la philosophie
de Hubless · ⛔ à éviter

### Clavier G915 TKL

| Fonction | OpenGHub 0.1.4 | Hubless 0.23.0 | Fork actuel | Faisable dans le fork ? |
|---|---|---|---|---|
| Luminosité | ✅ | ✅ (`0x8040`) | ✅ | — |
| Batterie | ✅ (`0x1001`) | ❌ (ne lit pas `0x1001`) | ✅ | — |
| Mode jeu (verrouiller Windows, etc.) | ✅ (`0x4522`) | ❌ (ne connaît que `0x4521`) | ✅ (avec le bouton Mode jeu du clavier) | — |
| Effets d'éclairage stockés dans le clavier (fixe, respiration, cycle…) | ✅ (`0x8071`) | ❌ | ❌ | 🟢 / 🟡 via le profil interne ou `0x8071` avec écriture en flash, voir §4.2 |
| Remapper F1–F12 (touches G) | ✅ mais par détournement logiciel (`0x8010` + clavier virtuel) | ❌ | ❌ | 🟢 / 🟡 **dans la mémoire du clavier**, sans détournement, voir §4.3 |
| Mode mémoire interne ↔ host | ✅ (interrupteur) | Toujours en mémoire interne | Idem | 🟢 trivial, mais inutile sans fonctions logicielles, voir §4.4 |
| RGB par touche, échantillonneur d'écran, visualiseur audio | ✅ (mode host, l'appli doit tourner) | ❌ | ❌ | 🔴 voir §4.5 |
| Macros sur les touches G | ✅ (logiciel) | ❌ | ❌ | 🟡 en mémoire interne, format de macro à vérifier |

### Souris PRO X SUPERLIGHT 2

| Fonction | OpenGHub 0.1.4 | Hubless 0.23.0 | Fork actuel | Faisable dans le fork ? |
|---|---|---|---|---|
| Paliers DPI, DPI par défaut et shift | ❌ (n'a que `0x2201`) | ❌ (format 7 refusé) | ✅ testé sur le matériel | — |
| Cadence d'interrogation | ✅ (`0x8061`) | ❌ | ✅ (même code, pas encore testé sur le matériel) | — |
| Boutons : clics, touches, combinaisons, fonctions DPI/profil, G-Shift | ✅ | ❌ | ✅ (même code, pas encore testé sur le matériel) | — |
| 5 profils internes, sauvegarde et restauration | partiel (format 3 seulement) | ❌ | ✅ | — |
| Batterie | ✅ (`0x1000`/`0x1001`/`0x1004`) | ✅ (`0x1004`) | ✅ | — |
| Macros en mémoire interne | ✅ (format 3) | ❌ | ❌ | 🟡 OpenGHub a un encodeur de macros (MIT), à valider sur le format 7 |
| Mode mémoire interne ↔ host | ✅ | Remet la mémoire interne au chargement | Idem | 🟢 trivial, voir §4.4 |
| Profils par jeu (bascule auto), scripts Lua | ✅ | ❌ | ❌ | 🔴 l'appli doit tourner en permanence |

### Casque PRO X 2

| Fonction | OpenGHub 0.1.4 | Hubless 0.23.0 | Fork actuel | Faisable dans le fork ? |
|---|---|---|---|---|
| Batterie, sidetone, veille | ❌ (mauvais identifiants USB `0aaa`/`0afe`, le vrai est `0af7`, et pas de protocole Centurion) | ❌ (sur la feuille de route) | ✅ testé sur le matériel | — |
| Égaliseur | ❌ | ❌ | ❌ | 🟡 lecture comprise ; l'écriture demande de calculer des coefficients de filtres, voir §4.6 |

Note : la capture d'écran du README d'OpenGHub qui montre un « PRO X 2 LIGHTSPEED » vient de son mode démo (`src-tauri/src/demo.rs`), pas d'un
vrai casque.

## 4. Détails

### 4.1 Mode jeu du G915 TKL (`0x4522` DisableKeysByUsage)

D'après OpenGHub (`src-tauri/src/hidpp/features.rs`, module `disable_keys`) :

- fn0 `getCapabilities` ;
- fn1 `disable(usages…)` : codes de touches HID, jusqu'à 16 par appel ;
- fn3 `enableAll`.

OpenGHub fait `enableAll` puis `disable` par paquets de 16. Usages utiles : Windows gauche `0xE3`, Windows droite `0xE7`, Verr Maj `0x39`,
Menu `0x65`. On désactive des touches, pas des combinaisons : bloquer Alt+Tab voudrait dire désactiver Alt ou Tab.

À vérifier sur le matériel : la réponse de fn0, et si le verrouillage tient après une mise en veille ou une reconnexion. Si ce n'est pas
le cas, Hubless doit le réappliquer quand le clavier se reconnecte (il tourne déjà dans la zone de notification). Dans Hubless, ce serait
une variante de `LogiKeyboard` (`src/main/logitech/peripheral.ts`), à côté de `0x4521`.

### 4.2 Effets d'éclairage du clavier

Lecture du profil actif (secteur 1), octets `0xD0` à `0xFC` : 4 entrées de 11 octets, à `0xD0`, `0xDB`, `0xE6` et `0xF1` :

```
d0: 01 90 02 ff 00 00 00 00 00 00 00   → couleur fixe #9002FF (violet)
db: 01 90 02 ff 00 00 00 00 00 00 00
e6: 01 90 02 ff …
f1: 01 90 02 ff …
```

Le profil d'usine (ROM, secteur `0x101`) contient à la place `03 00 00 00 00 00 13 88 64 00 00`, soit un cycle de couleurs de 5000 ms à 100 %.
C'est la même disposition que les effets des souris aux formats 1 à 6, que Hubless décode déjà (`LEDS`/`ALT_LEDS`, `decodeLed`/`encodeLed`
dans `src/main/logitech/lighting.ts`). Les 2 premières entrées sont sans doute l'éclairage normal, les 2 suivantes celui d'économie
d'énergie, comme sur les souris. **À vérifier : quelle entrée correspond à quelle zone du clavier.**

Deux façons de faire :

1. **Écrire le profil interne** : persistant, ne dépend pas de l'appli, fonctionne aussi sur le Mac via le KVM. C'est la façon de faire
   de Hubless. Le codec et la sauvegarde existent déjà.
2. `0x8071` `setZoneEffect` avec l'octet de persistance à 1 (écriture en flash, documenté par OpenGHub). Effets supplémentaires sur
   clavier : vague `0x04`, ondulation `0x0B`. Reste à voir si le profil interne prend le dessus en mode mémoire interne.

### 4.3 Remapper F1–F12 dans la mémoire du clavier (sans détournement)

Profil actif, `0x20` à `0x5B` : 15 descripteurs de 4 octets :

```
20: 80 02 00 3a | 80 02 00 3b | … | 80 02 00 45     → G1–G12 = F1–F12 (type 0x80 0x02 = touche, modificateurs 00, code HID 0x3A–0x45)
50: 90 0d 00 01 | 90 0d 00 02 | 90 0d 00 03         → probablement les sélecteurs M1–M3 / profils (à confirmer)
```

C'est le format de descripteur que Hubless utilise déjà pour les boutons de souris (`80 02 mods usage`, par exemple `80020106` = Ctrl+C),
à la même adresse que les boutons des formats 1 à 6. Remapper une touche F, c'est donc modifier ce descripteur dans le profil interne.
Le clavier envoie alors lui-même la nouvelle touche : **aucun détournement `0x8010`, donc aucun risque de casser F1–F12**, et ça marche
même Hubless fermé ou sur le Mac.

Travail : une page « Touches » pour les claviers, qui réutilise `decode`/`encode` pour les formats 1 à 6 en ignorant DPI et cadence (à 0
sur le clavier), plus la sauvegarde avant écriture. À vérifier sur le matériel avec la même méthode que la souris : sauvegarde complète,
puis écriture d'une seule touche, puis restauration à l'identique.

⛔ **Ce qu'il ne faut pas faire** : la méthode d'OpenGHub (`0x8010` fn2 `[1]`). Elle détourne **toutes** les touches G, y compris celles
sans affectation, qui sont alors retapées par un clavier virtuel `uinput`. C'est la cause du problème avec F5/F11 dans Firefox et les
raccourcis IntelliJ.

### 4.4 Mode « mémoire » (`0x8100` setMode)

- `1` = mémoire interne : l'appareil applique son profil stocké.
- `2` = host : il attend qu'un logiciel le pilote.

Sur le bouton « On-board memory mode », OpenGHub bascule simplement ce mode, et il repasse lui-même en mode host quand il veut le contrôle
logiciel. C'est ce qui avait laissé la souris en mode 2. Hubless fait tout en mémoire interne et remet le mode 1 au chargement. Un
interrupteur ne servirait que si Hubless ajoutait des fonctions qui tournent sur l'ordinateur (§4.5). Il est trivial à ajouter si besoin.

### 4.5 Fonctions où l'appli doit tourner

RGB par touche (`0x8081`), échantillonneur d'écran, visualiseur audio, profils par jeu, scripts Lua : l'appareil doit être en mode host,
avec le contrôle logiciel de l'éclairage (`0x8071` fn5) maintenu par l'appli. C'est un gros chantier, contraire au principe de Hubless
(« rien ne dépend de Hubless ouvert »), et le comportement change quand l'appli s'arrête. À ne faire qu'en option bien séparée.

### 4.6 Casque PRO X 2 (protocole Centurion)

- Paquets de 64 octets sur la page d'usage `0xFFA0`, interface 3, préfixe `0x51`.
- Fonctions : batterie `0x0104`, veille auto `0x0108`, sidetone `0x0604`, égaliseur interne `0x0636`, égaliseur paramétrique `0x020D`.

Implémentation de référence : HeadsetControl (`lib/devices/logitech_gpro_x2_lightspeed.hpp`,
`lib/devices/protocols/logitech_centurion_protocol.hpp`). Attention : HeadsetControl est sous **GPL-3** et Hubless sous MIT. Il faut
réécrire à partir de la compréhension du protocole, sans traduire le code ligne à ligne. Il faudrait aussi une nouvelle couche de
communication dans Hubless (aujourd'hui HID++ uniquement). D'ici là : `headsetcontrol` en ligne de commande.

## 5. Priorités proposées

Fait le 2026-12-12 : points 1 à 4 (testés sur le matériel). Fait le 2027-01-01 : point 6, sauf l'égaliseur. Restent les points 5 et 7.

1. 🟢 **Mode jeu du G915 TKL** (`0x4522`) : petit, utile, testable sans risque (tout réactiver à la fin).
2. 🟢/🟡 **Remapper F1–F12 dans la mémoire du clavier** : réutilise le codec existant, sans détournement. Test matériel avec sauvegarde
   et restauration octet par octet.
3. 🟢/🟡 **Effets d'éclairage du clavier en mémoire interne** (fixe, respiration, cycle, sur les 4 zones).
4. 🟡 **Tester sur le matériel** la cadence et les boutons de la Superlight 2 (même méthode que pour les DPI).
5. 🟡 **Macros** en mémoire interne (souris et touches G), en s'appuyant sur l'encodeur MIT d'OpenGHub.
6. 🟡/🔴 **Casque PRO X 2** (Centurion).
7. 🔴 RGB par touche, profils par jeu, Lua : seulement en option.

Chaque point peut devenir sa propre branche, partie de `main`, puis sa propre pull request.

## 6. Données brutes (lecture seule, 2026-12-12)

`0x8100` getInfo du G915 TKL : `01 04 01 03 03 0f 10 00 ff 36 04` (mémoire 1, profil au format 4, macros au format 1, 3 profils,
15 boutons, secteurs de 255 octets). Mode 1, profil courant au secteur 1.

```
secteur 0 (table des profils) : 000101ff 000201ff 000301ff ffff…                      CRC ok
secteur 1 (profil actif) :
00 010000000000000000000000000000000000ffffffffffffffffffff3c002c01
20 8002003a8002003b8002003c8002003d8002003e8002003f8002004080020041
40 80020042800200438002004480020045900d0001900d0002900d0003ffffffff
60–bf ff…
c0 ffffffffffffffffffffffffffffffff019002ff00000000000000019002ff00
e0 000000000000019002ff00000000000000019002ff00000000000000ffa749      CRC ok
ROM 0x101 (usine) : identique sauf l'éclairage
c0 ffffffffffffffffffffffffffffffff03000000000013886400000300000000
e0 00138864000003000000000013883200000300000000001388320000ffffff      (pas de CRC en ROM)
```

Souris : profil au format 7 = disposition du format 8 sans HITS (voir `NOTES.md`). Sauvegarde complète de sa mémoire :
`~/.local/share/hubless-dev/superlight2-backup-2026-12-11.json`.

## 7. Sources

- OpenGHub (MIT), commit `2443a72` : `src-tauri/src/hidpp/features.rs` (`gkeys`, `disable_keys`, `per_key`, `lighting`),
  `src-tauri/src/hidpp/onboard.rs`, `src-tauri/src/remap.rs`, `src-tauri/src/state.rs` (détournement des touches G, mode host),
  `src-tauri/src/demo.rs`.
- Solaar (GPL-2) : `lib/logitech_receiver/hidpp20.py` (`decipher_battery_voltage`, table tension → %), `hidpp20_constants.py`.
- HeadsetControl (GPL-3) : `lib/devices/logitech_gpro_x2_lightspeed.hpp`, `lib/devices/protocols/logitech_centurion_protocol.hpp`.
- Hubless : `src/main/logitech/{profile,lighting,peripheral,session,device}.ts`, `NOTES.md`.
