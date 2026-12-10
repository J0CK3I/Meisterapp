# Meister-Lernapp – Arbeitsanweisung für Claude

Lern-App für die berufsbegleitende Meisterschule Augenoptik.
Eigentümer: Ole (GitHub J0CK3I). Läuft als Web-App auf GitHub Pages: https://j0ck3i.github.io/Meisterapp/
Alles auf Deutsch. Ole mag Tabellen, nummerierte Schritte, kurze klare Sätze.

## Aufbau
| Pfad | Inhalt |
|---|---|
| `index.html`, `boot.js`, `main.js`, `sw.js`, `manifest.webmanifest`, Icons | die App (öffentlich) |
| `data.json` | **verschlüsselte** Inhalte: Fragenkatalog + Lernbegleiter (AES-GCM, PBKDF2) |
| `tools/build.py` | entschlüsseln, Blöcke anhängen, bauen + verschlüsseln |
| `tools/check.js` | Prüfung mit jsdom (`npm i jsdom` vorher) |
| `tools/src/` | Quellcode der App (core.js = Tests und Kursphasen, app.js = Rahmen/Lernen/Karteikarten, bfphotos.js = Fotofälle, wird erzeugt) |
| `img/bf/` | Fotos fürs Befunde-Training (öffentlich, Name mit Prüfsumme) |
| `tools/photos/` | Foto-Pipeline: Befunde in freie Augenfotos einfügen (`bfphoto.py`, `gen.py`, `export.py`, Anmerkungen `geo.json`/`geo2.json`, Bildquellen `quellen.json`) |
| `tools/processed.json` | bereits verarbeitete Dateien (nur IDs, Datum, Ergebnis) |
| `work/` | Klartext-Arbeitskopie, **nie committen** (steht in .gitignore) |

## Passwort
- Liegt privat in Oles Claude-Konto: Artifact-Datenbank, slug `1f570694-23c0-4087-a54d-d7196ec53a6b`, Pfad `data/users/u_JZky9F1iPff1UjpDTjMb7A/pwa`, Feld `passphrase` (lesen mit db_get).
- Für den Build in `tools/.secret` schreiben (gitignored) oder als `MEISTERAPP_PASS` setzen. Nie committen, nie ausgeben.
- Salt und Passwort nie ändern, sonst müssen alle Geräte neu entsperren. Nur auf ausdrücklichen Wunsch von Ole.

## Kursphasen (Gliederung nach Zeitplan)
Jeder Test und jeder Lernbegleiter gehört zu genau einer Phase. Die App sortiert danach und markiert die aktuelle Phase.

| Schlüssel | Phase | Zeitraum |
|---|---|---|
| `gk` | Grundkurs | 28.09.–09.10.2026 |
| `es1` | ES1 · Selbstlernphase 1 | 10.10.–22.11.2026 |
| `p1` | P1 · Präsenzphase 1 | 23.11.–11.12.2026 |
| `es2` | ES2 · Selbstlernphase 2 · Klausurtraining PK I | 04.01.–28.02.2027 (PK I am 01.03.2027) |
| `p2` | P2 · Präsenzphase 2 | 01.–19.03.2027 |
| `es3` | ES3 · Selbstlernphase 3 | nach P2 |
| `t4` | Teil IV | 24.05.–06.06.2027 |
| `p3` | P3 · Präsenzphase 3 | 14.06.–02.07.2027 |
| `es4` | ES4 · Selbstlernphase 4 | nach P3 |
| `t3` | Teil III | 06.09.–03.10.2027 |
| `p4` | P4 · Präsenzphase 4 | 08.–26.11.2027 |
| `es5` | ES5 · Selbstlernphase 5 | nach P4 |

Zuordnung: Stoff kommt in die Phase, in der er im Kurs dran ist bzw. gelernt werden soll. Klausurtraining kommt in die Selbstlernphase vor der Klausur.

## Update-Ablauf
1. `pip install cryptography` (falls nötig), `npm i jsdom`
2. `python3 tools/build.py decrypt` → `work/bank.js`, `work/lernen.json`
3. Inhalte ergänzen (siehe Formate), danach `python3 tools/build.py build`
4. `node tools/check.js` und für jeden neuen Test `node tools/check.js <testId>` → muss 100 %, „ohne gültige Phase: keine“, „Antwortlänge auffällig: keine“, „Richtig/Falsch-Anteil auffällig: keine“ und „Fehler: keine“ zeigen
5. `tools/processed.json` ergänzen, committen, auf `main` pushen. GitHub Pages veröffentlicht in 1–2 Minuten, die App lädt Updates beim nächsten Öffnen.

## Formate
**Lernbegleiter-Block** (Markdown-Datei, mit `python3 tools/build.py addblock datei.md` übernehmen; mehrere Blöcke durch eine Zeile `===` trennen):
```
id: kurz-eindeutig
fach: Kontaktlinsenlehre
title: Titel des Themas
sub: P1 · Präsenzphase 1
phase: p1
test: testId (optional, zeigt „Test starten“)
---
## Überschrift
- Liste, **fett**, Unterpunkte mit 2 Leerzeichen
1. nummeriert
| Tabelle | mit Kopf |
|---|---|
> ⚠️ Hinweis auf Fehler/Ungenauigkeit in der Vorlage
```
`sub` ist der Phasenname aus der Tabelle oben (z. B. „Grundkurs“, „ES1 · Selbstlernphase 1“, „ES2 · Klausurtraining PK I“).

**Test** in `work/bank.js`: neuer Eintrag im Array `TESTS`, direkt vor der Zeile, die mit ` {id:"vorsilben"` beginnt; `BANK_VERSION` um 1 erhöhen (z. B. `ES1-v112` → `ES1-v113`).
```
{id:"bm-beispiel", fach:"Biomedizin", name:"Titel", gap:3, ph:"p1", qs:[
 {id:"bxp1",type:"mc",q:"Frage?",o:["richtige Antwort","falsch","falsch","falsch"],a:0,e:"Erklärung."},
 {id:"bxp2",type:"num",q:"Rechenaufgabe?",ans:4.72,tol:0.02,unit:"dpt",hint:"Formel",e:"Rechenweg."}
]},
```
- Offene Frage (wie in der Klausur, Selbstbewertung durch Abhaken): `{id:"bxp3",type:"open",pts:4,q:"Erkläre …",kp:["Lösungspunkt 1","Lösungspunkt 2"],e:"Merksatz."}`. Ab ¾ der abgehakten Punkte zählt sie als richtig.
- Optionales Feld `x:["…","…"]` bei Auswahlfragen = weitere falsche Antworten. Die App zeigt pro Durchgang die richtige Antwort plus 3 zufällige aus `o[1..]` und `x`. Für Vokabeltests nutzen, damit sich Antworten nicht ständig wiederholen.
- Optionale Felder: `pts` = Punkte in der Klausur-Simulation (Standard: offen 4, Rechnung 2, Auswahl 1; 1 Punkt ≈ 1 Minute). `g:"name"` = zusammenhängende Teilaufgaben, bleiben beim Mischen zusammen und in Reihenfolge. `alt:["id1"]` bei offenen Fragen = Auswahlfragen mit demselben Inhalt, die in der Simulation nicht zusammen mit ihr drankommen.
- Bereich (Tab) „Klausuren“ = Klausur-Simulation PK I: Module, Zeiten und Tests in `tools/src/app.js` unter `SIM` (Feld `pool` = weitere Tests eines Fachs). Feste Probeklausuren: Feld `kl` am Haupttest = 3 Listen von Frage-IDs, Punkte ≈ Minuten. Neue Klausurtage dort ergänzen.
- `ph`: Schlüssel der Kursphase (Tabelle oben). `gap`: 0–7.
- **Nicht erratbar:** Ablenker so ausführlich und ungefähr so lang wie die richtige Antwort, fachlich plausibel (keine Witz-Antworten). Die richtige Antwort darf höchstens in etwa ⅓ der Fragen eines Tests die längste sein (`check.js` meldet über 50 %). Richtig/Falsch-Fragen (2 Antworten) sparsam: höchstens etwa ¼ eines Tests, „Richtig“ und „Falsch“ etwa gleich oft.
- Richtige Option immer an Position 0 (`a:0`), die App mischt. Frage-IDs global eindeutig (eigenes Präfix pro Test).
- 15–40 Fragen pro Test, plausible Ablenker, kurze Erklärung, Zahlen mit Komma im Text.
- Klausurtests heißen „Klausurtraining <Klausur>: <Fach>“.
- Befunde-Training (20 Befunde an Lidern, Bindehaut, Hornhaut, Iris: Nävus/Melanom-Verdacht an Iris und Bindehaut, Iris-Sommersprossen, Bindehautzyste, Pinguecula, Pterygium, Hyposphagma, Bindehautrötung, limbale Rötung, Arcus senilis, Hornhaut-Neovaskularisation, Hornhautnarbe, Hornhautinfiltrat, Hornhautstippung (Fluoreszein), Blepharitis, Hordeolum, Chalazion, Xanthelasma): Fotos und gezeichnete Bilder in `tools/src/app.js`, Abschnitt „Befunde erkennen und dokumentieren“. Einstieg auf den Fachseiten Biomedizin und Kontaktlinsenlehre; ein Lernbegleiter mit `tool: befunde` zeigt ebenfalls den Button. Bisher nur vorderer Augenabschnitt, keine Netzhautbilder.
  - Zwei Stufen: 1 = erst Befund aus 4 Namen wählen, dann die Doku-Felder des richtigen Befunds und Vorgehen (`bfStep2`, `bfCheck`); 2 = Freitext, automatisch ausgewertet (`bfKp`, Punkte mit Regex oder Prüffunktion `(norm, raw)`), richtig = Name stimmt und ab ¾ der Punkte, einzelne Punkte per Klick korrigierbar.
  - Grading 0–4 (Rötung, limbale Rötung, Stippung, Blepharitis): Feld `grad`, Vorgehen ab Grad 3 = ärztlich abklären. Grading-Skalen und Bildatlas auf der Startseite werden erst beim Aufklappen gezeichnet (`BF_ATLAS`, `BF_SCALE`).
  - Grundbild `bfEye`: Lidspalte je Ansicht (`BF_EYE`, Ansicht `lid` mit Braue für Lidbefunde), Bindehautgefäße `bfConj` (steuerbar über `c.red`, `c.limbRed`), Karunkel nasal, Iris mit Krause und Krypten, Lidrand (`lidm` für Blepharitis), Hauttöne `BF_SKIN`, Fluoreszein-Ansicht mit `blue: true`.
  - Neue Befundart: Eintrag in `BF_T` bzw. `BF_T2` (name, loc, syn = Synonyme für den Freitext, sim = 3 ähnliche Befunde, merk, f = Doku-Felder aus `BF_FD`, vorgT, make, draw, doc, kp) plus Zeichenfunktion und ein Beispiel in `BF_ATLAS`. Befunde auf Bindehaut/Hornhaut nur in der Lidspalte zeichnen (ca. 2–4 und 8–10 Uhr).
  - Fälle entstehen mit `bfCase(seed, {t, eye, grad})`; Nävus/Melanom nutzen weiter `bfMake`. Vorschau als SVG: `bfDraw(c)` bzw. `bfDraw(c, true)` für die Lupe.
  - **Fotofälle**: über 100 Fotos (3–8 je Befund, Grad 1–4 bei Rötung, limbaler Rötung, Blepharitis, Stippung). `bfPhotoCase(ph, seed)` = normaler Fall (Anamnese, Auswahl) mit Lösungswerten aus dem Foto (`BF_PH[i].p`); `bfDraw` zeigt dann das Foto mit 2-mm-Maßstab, Lupe = Ausschnitt `z`. Training: Schalter „Fotos und Zeichnungen“ (70 % Fotos) / „Nur Fotos“ / „Nur Zeichnungen“ (`bfMode`, localStorage `ml-bfmode`). Atlas und Grading-Skalen nehmen Fotos, der Abschnitt Nävus/Melanom bleibt gezeichnet.
  - Foto-Pipeline (`tools/photos/`): Grundfotos gesunder Augen aus Wikimedia Commons (nur CC0, CC BY-SA, Lizenz Freie Kunst; Liste in `quellen.json`) liegen in `$BF_PHOTOS/base/` (Standard `/home/claude/work/photos_dl/`, nicht im Repo; bei Bedarf über die Commons-Links neu laden, 1280 px). `python3 -I tools/photos/gen.py "typ1,typ2"` erzeugt Varianten nach `$BF_PHOTOS/gen/` (leer = alle), `python3 -I tools/photos/export.py` kopiert sie nach `img/bf/` und schreibt `tools/src/bfphotos.js`. Danach bauen und prüfen. `check.js` prüft je Foto Datei, Bildnachweis, Feldwerte und Musterantwort.
  - Lizenz: Unter jedem Foto steht der Bildnachweis (Autor, Lizenz, Link, „Befund nachträglich eingefügt“), dazu „Bildnachweis“ auf der Befunde-Startseite. Bearbeitete Bilder aus CC-BY-SA- und FAL-Fotos stehen unter derselben Lizenz. Nie Fotos ohne freie Lizenz und nie Kunden- oder Patientenfotos verwenden (das Repo ist öffentlich).
  - Gefäße entstehen als gerichteter Zufallsweg (`vwalk`, `conj_net`, `micro_net`) und werden wie Blut eingefärbt (`absorb`: Grün und Blau werden geschluckt, dünne Gefäße rosa, dicke dunkelrot). Trübungen (Narbe, Infiltrat) mit `haze`: Iris dahinter verschwimmt, matt grauweiß, kein Glanz. Zysten nur frei in der Lidspalte (`ell_ok`, keine Wimpern im Bereich).
  - Größenklassen: Werte nahe einer Klassengrenze (z. B. 2,9 mm bei „unter 3 mm“) vermeidet `clear()` in `bfphoto.py`.
- Fächer: Allgemeine Optik, Augenglasbestimmung, Biomedizin, Brillenanpassung, Brillenlehre, BWL, Fachliche Vorschriften, Kontaktlinsenlehre, Mathematik, Medizinische Terminologie, Physiologische Optik, Werkstoffkunde.

## Regeln
- Fachlich prüfen: Fehler in Vorlagen nicht übernehmen, sondern als ⚠️ markieren („In der Vorlage steht …“).
- Keine Hinweise darauf, aus welchen Unterlagen oder von welchem Anbieter der Stoff stammt: keine Namen von Lernplattformen, Unterlagenarten, Schulen, Dozenten oder alten Klausurjahrgängen. Herkunft nur als Kursphase angeben, z. B. „laut ES1-Stoff“ oder „P1 · Präsenzphase 1“. Das gilt für App-Texte, Commit-Nachrichten und `tools/processed.json`.
- Inhalte in eigenen Worten zusammenfassen, keine Unterlagen wörtlich übernehmen.
- Keine personenbezogenen Daten anderer (z. B. Teilnehmerlisten) in die App. Keine Zugangsdaten annehmen oder speichern.
- Inhalte bleiben verschlüsselt; Klartext nur in `work/`.
- Commit-Nachrichten auf Deutsch, kurz, was neu ist.
