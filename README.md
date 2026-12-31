# Mythrender: repository di aggiornamenti

Repository di distribuzione di Mythrender (già RollOne, poi Fumble RPG), compagno per D&D 5e. Sito ufficiale: https://mythrender.it/

- `version.json`: manifest che l’app controlla all’avvio per sapere se ci sono contenuti nuovi.
- `rollone.html`: contenuto dell’app, scaricato quando cambia la versione.
- `modules/`, `tactics/`, `libs/`, `res/`, `assets/`: community, minigioco, librerie e immagini scaricate dall’app.
- `desktop/`: sorgenti degli installer per computer.

Per pubblicare un aggiornamento: sostituire `rollone.html`, calcolare il nuovo sha256 e aggiornare `version.json` (`version`, `sha256`, `size`).
