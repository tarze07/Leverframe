# Leverframe

Prosty terminal z edytorem (styl Zed / VS Code) obsługujący Linux shell, WSL, SSH i PowerShell,
z szybkim uruchamianiem agentów CLI (Claude Code, Codex, Gemini CLI, OpenCode, Agy) i przeglądarką ich sesji.

Plan projektu i propozycja technologii: [docs/PLAN.md](docs/PLAN.md). Historia zmian: [CHANGELOG.md](CHANGELOG.md).

## Instalacja

Instalatory są w zakładce [Releases](https://github.com/tarze07/Leverframe/releases):

| System | Plik |
|---|---|
| Windows 10/11 | `Leverframe_<wersja>_x64-setup.exe` lub `Leverframe_<wersja>_x64_en-US.msi` |
| Windows bez instalacji | `Leverframe_<wersja>_x64-portable.zip` – rozpakuj i uruchom `Leverframe.exe` |
| Debian / Ubuntu | `Leverframe_<wersja>_amd64.deb` (`sudo apt install ./plik.deb`) |
| Fedora / openSUSE | `Leverframe-<wersja>-1.x86_64.rpm` (`sudo dnf install ./plik.rpm`) |
| Arch Linux (i pochodne, np. Manjaro, EndeavourOS) | `leverframe-<wersja>-1-x86_64.pkg.tar.zst` (`sudo pacman -U ./plik.pkg.tar.zst` – doinstaluje WebKitGTK i GTK) |
| Inne dystrybucje Linuksa | `Leverframe_<wersja>_amd64.AppImage` (`chmod +x`, potem uruchom) |

Wersja przenośna (ZIP) niczego nie instaluje – wymaga tylko WebView2, które jest w Windows 11 i aktualnych Windows 10; szczegóły w pliku `CZYTAJ-MNIE.txt` w archiwum. Ustawienia trzyma w profilu użytkownika, więc wersja przenośna i instalowana dzielą je ze sobą.

Instalatory nie są podpisane cyfrowo. Na Windows SmartScreen pokaże ostrzeżenie: wybierz **Więcej informacji → Uruchom mimo to**.

## Skróty klawiszowe

| Skrót | Działanie |
|---|---|
| Ctrl+Shift+P | Paleta poleceń |
| Ctrl+P | Szybkie otwieranie pliku |
| Ctrl+` / Ctrl+Shift+` | Pokaż/ukryj terminal / nowy terminal |
| Ctrl+B / Ctrl+J | Panel boczny / panel terminala |
| Ctrl+Shift+M | Maksymalizuj panel terminala (ukryj edytor) / przywróć |
| Ctrl+Shift+E | Panel „Pliki” |
| Ctrl+S, Ctrl+F | Zapis i wyszukiwanie w edytorze |
| Ctrl+Shift+V / Ctrl+K V | Podgląd Markdown / podgląd obok tekstu (w edytorze pliku `.md`) |
| Ctrl+F, Ctrl+Shift+C / V | Wyszukiwanie, kopiowanie i wklejanie w terminalu |

## Edytor

Nad każdym plikiem jest pasek z jego ścieżką, informacją o niezapisanych zmianach i przyciskiem **Zapisz** (albo Ctrl+S). Paleta poleceń ma też „Zapisz wszystkie pliki”. Automatyczny zapis włączysz w ustawieniach („Automatyczny zapis plików”) lub w `settings.json`: `"autoSave": "afterDelay"` (po sekundzie bez pisania) albo `"onFocusChange"` (po wyjściu z edytora). Jeśli plik zmienił się na dysku, aplikacja zapyta, czy go nadpisać.

Folder projektu zmienisz w panelu „Pliki”, klikając jego nazwę na górze: menu ma **Otwórz folder…** (okno wyboru) i listę ostatnio otwieranych folderów. W panelu „Pliki” przyciski **Nowy plik…** i **Nowy folder…** tworzą je w ostatnio klikniętym folderze (nazwa może zawierać `/`, np. `src/nowy.ts` – brakujące foldery powstaną po drodze); nowy plik od razu otwiera się w edytorze. Ikona kosza przy pliku lub folderze (po najechaniu) usuwa go po potwierdzeniu – **do kosza systemowego** albo **na stałe**; usuwać można tylko wewnątrz folderu projektu, a otwarte edytory usuniętych plików się zamykają.

**Kopiowanie ścieżek:** menu pliku lub folderu w drzewie (prawy przycisk albo ⋮) ma **Kopiuj ścieżkę** (pełną), **Kopiuj ścieżkę względną** (względem folderu projektu, np. `src/app.ts`) i **Kopiuj nazwę**, a dla folderów też „Nowy plik / Nowy folder tutaj…” i „Usuń…”. Skróty jak w VS Code, gdy zaznaczony jest element drzewa: Shift+Alt+C – ścieżka, Ctrl+Shift+Alt+C – ścieżka względna. Ścieżkę aktywnego pliku skopiujesz też przyciskami na pasku edytora i z palety poleceń („Pliki: kopiuj ścieżkę…”), a ścieżkę folderu projektu – z menu jego nazwy. Na Windows ścieżka względna ma domyślnie `\`; „Kopiowane ścieżki względne” w Ustawieniach (`relativePathSeparator`: `"auto"` albo `"/"`) zmienia to na `/` (Git Bash, WSL, agenci).

Pliki Markdown (`.md`) mają trzy widoki, przełączane na pasku: sam tekst, tekst z podglądem obok i sam podgląd. Podgląd pokazuje obrazki z dysku (ścieżki względem pliku) i z internetu; linki do stron otwierają się w przeglądarce, a linki do innych plików – w edytorze.

Bloki ` ```mermaid ` są rysowane jako diagramy (flowchart, sekwencje, klasy, stany, ER, gantt i inne rodzaje Mermaid), w kolorach jasnego lub ciemnego motywu; przy edycji obok podglądu diagram odświeża się po chwili, a do tego czasu widać poprzednią wersję. Błąd składni pokazuje komunikat Mermaid nad kodem bloku. Przyciski przy diagramie (po najechaniu): *Powiększ* (nakładka: kółko myszy przybliża, przeciąganie przesuwa, Esc zamyka), *Kopiuj źródło*, *Kopiuj jako SVG*. Diagramy rysują się też w odpowiedziach agentów w trybie rozmowy (gdy blok jest już kompletny). **Diagramy nie łączą się z internetem**: biblioteka jest w aplikacji (ładowana dopiero przy pierwszym diagramie), bez zdalnych czcionek i ikon, a obrazy z adresów `http(s)` w diagramach są pomijane.

## Agenci

Panel „Agenci” uruchamia agenta CLI w nowym terminalu wybranego profilu. Folder, w którym startuje, wybierasz nad listą agentów (ikona zegara pokazuje ostatnio używane foldery); ten sam folder jest korzeniem panelu „Pliki”. W profilach WSL można wskazać też folder z dysku dystrybucji (w oknie wyboru: Linux → dystrybucja). Dla profili SSH podaje się katalog na serwerze – osobno dla każdego hosta: wpisany albo wybrany przyciskiem **Wybierz…**, który przegląda foldery serwera przez SSH (w górę, w głąb, ścieżka wpisana ręcznie, ukryte foldery, nowy folder). To samo okno wybiera folder projektu w „Nowy kontener”, gdy Docker jest na serwerze.

**Ustawienia agenta** (przycisk ⚙ na karcie agenta):
- **Argumenty w terminalu** – dopisywane do komendy agenta, np. `--model anthropic/claude-sonnet-4-5` dla OpenCode; słowa ze spacjami w cudzysłowie. Formularz pokazuje, co się uruchomi.
- **Zmienne środowiskowe** (`NAZWA=wartość`, jedna w linii) – dla terminala i trybu rozmowy, w każdym rodzaju profilu (lokalnie, WSL, SSH, kontener), np. `OPENCODE_CONFIG=/home/ja/opencode.json`. Są zapisane jawnie w pliku – klucze API lepiej podać przy logowaniu agenta.
- **Tryb rozmowy – program i argumenty** – inny program albo dodatkowe argumenty trybu rozmowy (puste pole = domyślne).
- **Modele do wyboru** – lista modeli po przecinku, np. `sonnet, opus, gpt-5` (OpenCode: `openai/gpt-5`); także spoza dostawcy agenta, gdy działa przez proxy (niżej: *Inne modele przez LiteLLM*). Przy przycisku **Terminal** na karcie agenta pojawia się wtedy lista „model domyślny / …” – wybrany model trafia do komendy (`claude --model gpt-5`; Claude Code, Codex, Gemini CLI i OpenCode – `--model`). W rozmowie z Claude te same modele są w polu „Model”. Puste pole = bez wyboru, model domyślny agenta.
- **Ukryj w panelu „Agenci”** – ukrytych agentów pokazuje lista „Ukryci agenci” pod kartami (przycisk *Pokaż*).

Ustawienia trafiają do `agents.json` w folderze konfiguracji jako nadpisania (`args`, `env`, `acp`, `models`, `disabled`; opcję wyboru modelu agenta własnego podaje `modelArg`, np. `"modelArg": "--model"`) – plik można też edytować ręcznie, a *Przywróć domyślne* usuwa ustawienia agenta. Argumenty i wartości nie mogą zawierać znaków `$`, `` ` ``, `"` ani `%` (byłyby rozwijane przez powłoki).

**OpenCode** ([opencode.ai](https://opencode.ai)) – agent open source z wieloma dostawcami modeli: instalacja `npm install -g opencode-ai` (albo `curl -fsSL https://opencode.ai/install | bash`), logowanie raz w terminalu (`opencode auth login`), model wybiera się argumentem `--model dostawca/model` albo w jego pliku `opencode.json`. Tryb rozmowy ma wbudowany (`opencode acp`).

### Tryb rozmowy (ACP)

Agenci obsługujący [Agent Client Protocol](https://agentclientprotocol.com) mają obok przycisku **Terminal** przycisk **Rozmowa**: agent działa wtedy w tle, a rozmowa toczy się w panelu Leverframe (zgody na działania agenta w oknach aplikacji). Wymaga programu ACP w tym samym profilu:

| Agent | Program trybu rozmowy | Instalacja |
|---|---|---|
| Claude Code | `claude-agent-acp` | `npm install -g @agentclientprotocol/claude-agent-acp` (Node.js 22+) |
| Codex | `codex-acp` | `npm install -g @agentclientprotocol/codex-acp` |
| Gemini CLI | `gemini --acp` | `npm install -g @google/gemini-cli` (Node.js 20+) |
| OpenCode | `opencode acp` | `npm install -g opencode-ai` |

Panel „Agenci” pokazuje, czy program jest zainstalowany. Agent, który wymaga zalogowania, pokaże w panelu rozmowy swoje metody logowania (Codex: klucz API lub konto ChatGPT; Gemini: konto Google, klucz API, Vertex AI); zawsze można też zalogować się raz w trybie terminalowym – adapter Claude korzysta z logowania Claude Code (`claude`, polecenie `/login`). Leverframe nie przechowuje kluczy ani haseł.

Wskazówki:
- **Tryb Claude**: adapter Claude zaczyna w trybie *Auto* – sam decyduje, kiedy pytać. Żeby zatwierdzać każdą zmianę pliku i polecenie, wybierz nad polem wiadomości tryb *Manual* (albo *Plan*, żeby najpierw dostać plan).
- **Pliki i polecenia przez Leverframe** (niezapisane zmiany z edytorów, terminale Leverframe, pytanie przed poleceniem) działają z agentami, które korzystają z tych możliwości klienta ACP. Adapter Claude (`claude-agent-acp` 0.106) zmienia pliki i uruchamia polecenia własnymi narzędziami – zmiany widać w kartach narzędzi i jako diff w prośbie o zgodę. Otwarty edytor bez niezapisanych zmian wczytuje zmieniony plik od razu (jako jedną zmianę do cofnięcia), a w edytorze z niezapisanymi zmianami zapis pokaże konflikt z opcjami „Nadpisz” i „Wczytaj z dysku”.
- **Zmienne środowiska**: adapter dostaje środowisko powłoki logowania profilu – lokalnie, w WSL, na hoście SSH, w kontenerze i w sandboksie – tak jak terminal: zmienne z `.bashrc` / `.zshrc` / `.profile` (np. `ANTHROPIC_BASE_URL` i `ANTHROPIC_AUTH_TOKEN` dla proxy LiteLLM, `PATH` z nvm) są widoczne w trybie rozmowy. To, co pliki startowe wypisują, nie trafia do rozmowy; gdy powłoki nie da się odczytać w 8 s (brak `$SHELL`, zawieszony plik startowy), agent startuje bez tych zmiennych, a „Log agenta” to opisuje. Zmienne profilu Leverframe mają pierwszeństwo.
- **Inne modele przez LiteLLM** (np. GPT w sieci firmowej): Claude Code łączy się z proxy, gdy w powłoce profilu są ustawione `ANTHROPIC_BASE_URL` (adres proxy) i `ANTHROPIC_AUTH_TOKEN` (token LiteLLM). Modele proxy wpisz w ustawieniach agenta Claude Code w polu **Modele do wyboru** (nazwy jak w LiteLLM, np. `gpt-5, sonnet`) – pojawią się na liście przy przycisku „Terminal” (`claude --model gpt-5`) i w polu „Model” nowej rozmowy, a wybrany model Claude Code wysyła do proxy. Leverframe przekazuje listę adapterowi jako ustawienie `availableModels` Claude Code (zastępuje to z `~/.claude/settings.json`; „Default” zostaje zawsze). Model na start: `ANTHROPIC_MODEL`; drobne zadania w tle (np. tytuł rozmowy) Claude Code wykonuje szybkim modelem – przez proxy bez modeli Claude ustaw `ANTHROPIC_DEFAULT_HAIKU_MODEL` na model obsługiwany przez LiteLLM. Działanie narzędzi z modelami spoza Claude zależy od proxy i modelu.
- **Podagenci**: gdy agent Claude uruchamia podagentów (narzędzie Task/Agent), każdy ma własną kartę z opisem zadania, stanem i liczbą kroków. Jego kroki i wiadomości są w karcie (zwiniętej; strzałka ją rozwija), a nie na liście rozmowy. Prośba o zgodę od podagenta podaje, którego dotyczy, a jego karta otwiera się do czasu decyzji. Grupowanie działa, gdy adapter oznacza kroki podagenta (`_meta.claudeCode.parentToolUseId`, `claude-agent-acp`); u innych agentów lista zostaje płaska.
- **WSL i SSH**: program trybu rozmowy (i Node.js) musi być zainstalowany po tamtej stronie – w dystrybucji WSL albo na hoście SSH – i tam też trzeba się zalogować. Na hostach SSH agent pracuje na swoich plikach i we własnym terminalu: Leverframe nie udostępnia mu plików z tego komputera ani terminali, a kliknięcie ścieżki nie otwiera pliku w edytorze. Połączenie SSH działa bez pytań (`BatchMode`), więc host musi przyjmować klucz z agenta SSH. W `agents.json` pole `acp` (`command`, `args`, `install`) dodaje lub zmienia tryb rozmowy, a `"acp": null` go wyłącza, np.:

```json
{ "agents": [{ "id": "agy", "acp": { "command": "agy", "args": ["acp"] } }] }
```

Panel rozmowy pokazuje odpowiedzi agenta jako Markdown (z rozwijanym rozumowaniem), jego plan, karty wywołań narzędzi (kliknięcie pliku otwiera go w edytorze na właściwej linii), prośby o zgodę oraz zużycie kontekstu. Pole wiadomości rośnie razem z tekstem; przycisk obok pola powiększa je na większość panelu, a uchwyt nad polem pozwala ustawić wysokość ręcznie (zapamiętywaną; dwuklik przywraca automatyczną). Wpisanie `/` pokazuje komendy agenta; tryb i opcje agenta (np. model) zmienia się nad polem wiadomości; **Stop** przerywa turę. Rozmowę można otworzyć w obszarze edytora (przycisk **Rozmowa**) albo w panelu terminala (paleta: „Rozmowa z … w panelu terminala”). Agent czyta i zapisuje pliki **przez Leverframe** (profile lokalne i WSL): widzi też niezapisane zmiany z otwartych edytorów, a jego zapis trafia do otwartego edytora jako jedna zmiana do cofnięcia (Ctrl+Z) i jest zapisywany z wykrywaniem konfliktów. Proponowane zmiany widać jako diff w prośbie o zgodę („Otwórz zmianę” pokazuje je obok siebie w obszarze edytora); opcje zgody wybiera się też klawiszami 1–9, a zakładka rozmowy czekającej na decyzję ma znacznik ⚑. Bez pytania agent ma dostęp tylko do folderu projektu (także po rozwinięciu `..` i dowiązań symbolicznych) – o plik spoza niego Leverframe pyta. Polecenia agenta (np. `npm test`) uruchamia Leverframe w terminalu tego samego profilu – po pytaniu: **Uruchom**, **Zawsze dla tego polecenia** (do końca rozmowy) albo **Odmów**. Pytanie można wyłączyć w ustawieniach („Pytaj przed poleceniami agentów”, `acpConfirmCommands` w `settings.json`). Wyjście polecenia widać na żywo w karcie narzędzia, a „Otwórz jako terminal” pokazuje je w pełnym rozmiarze w panelu terminala; agent dostaje czysty tekst (bez kodów kolorów), przycięty do zamówionego limitu. Zamknięcie rozmowy kończy polecenia agenta. Na hostach SSH agent korzysta z własnego dostępu do plików i własnego terminala ([docs/ACP.md](docs/ACP.md)).

Otwarte rozmowy są w widoku **Rozmowy** na pasku aktywności (ikona dymków): z agentem, tematem, folderem i stanem – *czeka na decyzję*, *pracuje*, *gotowy*, *zakończony*; liczba na ikonie mówi, ile rozmów czeka na decyzję. Kliknięcie przełącza na rozmowę (albo otwiera jej kartę ponownie) i pokazuje jej koniec – kliknięcie karty rozmowy też przewija na koniec. **Zamknięcie karty nie kończy rozmowy** – agent pracuje dalej w tle; rozmowę kończy przycisk *Zakończ* w widoku „Rozmowy” (przy pracującym agencie po potwierdzeniu), co zatrzymuje agenta i zamyka kartę. Rozmowa z podagentami ma pod spodem licznik (*Podagenci: 2 w toku · 1 gotowe*); strzałka rozwija ich listę ze stanem i liczbą kroków (także zagnieżdżonych), a kliknięcie podagenta otwiera jego sesję w osobnej karcie: ścieżkę (rozmowa › podagent › zagnieżdżony, każdy element klikalny), zadanie od agenta głównego, kroki i wiadomości na pełnej szerokości, prośby o zgodę tego podagenta (z klawiszami 1–9) i jego wynik. Karta aktualizuje się na żywo; po zakończeniu rozmowy zostaje do odczytu. Przycisk obok podagenta (*Pokaż w rozmowie*) przełącza zamiast tego na rozmowę z otwartą i przewiniętą do widoku kartą podagenta, a karta podagenta w rozmowie ma przycisk *Otwórz osobno*. Gdy o zgodę prosi podagent, stan mówi *czeka na decyzję – podagent: …*, a lista rozwija się sama.

Rozmowy trafiają do historii w panelu „Sesje” (zakładka **Historia**, obok nagrań terminala; filtr „Rodzaj”) i można je przeszukiwać po treści wiadomości, także bez polskich znaków („zolto” znajdzie „żółto”). Kliknięcie otwiera rozmowę tylko do odczytu; jeśli agent pozwala wczytywać zapisane sesje (`session/load` lub `session/resume`), przycisk **Wznów rozmowę** kontynuuje ją w tym samym panelu, a dalszy ciąg dopisuje się do tej samej pozycji historii. Agenci udostępniający listę swoich sesji (`session/list`) mają w nagłówku rozmowy przycisk **Rozmowy agenta** – można tam otworzyć np. sesję rozpoczętą w terminalu, a na wyraźne żądanie usunąć ją u agenta. Historia zapisuje wiadomości, narzędzia, skrócone diffy i wyjście poleceń (bez treści plików); nagrywanie wyłącza to samo ustawienie co nagrania terminala.

**Rozmowy z logów agentów** (panel „Sesje” → zakładka **Rozmowy**): Leverframe czyta własne zapisy agentów – lokalnie, w dystrybucjach WSL, na hostach SSH i w kontenerach – i pokazuje je jako oś czasu (wiadomości, rozumowanie, narzędzia i ich wyniki, zmienione pliki); **Wznów** kontynuuje rozmowę w terminalu tego źródła.

| Agent | Zapis | Wznowienie |
|---|---|---|
| Claude Code | `~/.claude/projects/*/*.jsonl` | `claude --resume <id>` |
| Codex | `~/.codex/sessions/**/rollout-*.jsonl` | `codex resume <id>` |
| OpenCode | baza `~/.local/share/opencode/opencode.db` (na SSH i w kontenerze czytana przez `opencode db` po tamtej stronie) | `opencode --session <id>` |
| Agy | `~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript_full.jsonl` (folder z `history.jsonl`) | `agy --conversation <id>` |

## Zadania

Widok „Zadania” (ikona listy na pasku po lewej) trzyma zadania do zlecenia agentom – osobno dla projektu i globalnie (przełącznik **Projekt / Globalne**). Każde zadanie to plik Markdown z krótkim nagłówkiem:

```markdown
---
id: 7
title: "Dodać eksport CSV"
status: todo        # todo | doing | review | done
created: 2026-11-25
runs:
  - {at: "2026-11-25T14:02:11.000Z", agent: "claude", profile: "local:bash", mode: "chat", cwd: "/home/ja/sklep"}
---
# Dodać eksport CSV

## Opis
…
```

- **Gdzie:** zadania projektu domyślnie w `<projekt>/.leverframe/tasks/`, globalne w folderze danych aplikacji (`tasks/`). Oba miejsca zmienisz w Ustawieniach: „Zadania: folder w projekcie” (`tasksProjectDir`, ścieżka względna, np. `docs/zadania`) i „Zadania: folder zadań globalnych” (`tasksGlobalDir`, dowolny folder, np. w OneDrive; puste – domyślny). Gdy w dotychczasowym folderze są zadania, Leverframe pyta, czy je przenieść (nic nie jest nadpisywane, zajęty numer dostaje kolejny). Przycisk „Otwórz folder zadań” w widoku pokazuje folder w menedżerze plików.
- **Repozytorium:** folder zadań projektu nie trafia do repozytorium – Leverframe dopisuje go do `.git/info/exclude` (`/.leverframe/` dla folderu domyślnego; także na serwerze i w kontenerze), nie zmieniając `.gitignore`. Wyłączysz to w Ustawieniach („Zadania projektu poza repozytorium”, `tasksExcludeFromGit`). Plik można edytować w edytorze Leverframe albo ręcznie – nieznane klucze nagłówka zostają.
- **Lista:** grupy Do zrobienia / W toku / Do sprawdzenia / Gotowe z licznikami, filtr po tytule lub `#numerze`; menu zadania (⋮ albo prawy przycisk) zmienia status, przenosi między projektem a globalnymi i usuwa (do kosza albo na stałe).
- **Uruchom agenta** (▶ przy zadaniu): agent, profil (lokalny, WSL, SSH, kontener – także na serwerze), tryb i – dla zadań globalnych – folder pracy.
  - *Rozmowa* sama wysyła pierwszą wiadomość: polecenie z plikiem zadania i ten plik jako zasób (`resource_link`).
  - *Terminal* uruchamia agenta z poleceniem jako pierwszym promptem (`claude "…"`, `codex "…"`, `gemini -i "…"`, `opencode --prompt "…"`; pole `promptArg` w `agents.json`, `null` – brak).
  - Plik trafia tam, gdzie pracuje agent: lokalnie i w WSL to ten sam plik; kontener widzi go przez zamontowany folder projektu; na serwerze SSH i w kontenerze bez tego folderu Leverframe kopiuje plik do folderu zadań w folderze pracy (`<folder pracy>/.leverframe/tasks/` albo ustawiony folder; przy każdym uruchomieniu). **Pobierz wynik** przy takim uruchomieniu pokazuje różnice kopii agenta i po potwierdzeniu zapisuje ją w zadaniu.
- **Polecenie dla agenta** ustawisz w Ustawieniach („Zadania: polecenie dla agenta”, `tasksPrompt` w `settings.json`); `{plik}` to ścieżka pliku zadania, `{tytul}` – tytuł. Domyślnie agent ma na końcu dopisać do pliku sekcję „## Wynik”.
- **Statusy i historia:** uruchomienie przestawia zadanie na *W toku*; gdy agent skończy (koniec tury rozmowy, zamknięcie terminala agenta) – na *Do sprawdzenia*, a ich liczba widnieje na ikonie widoku. *Gotowe* ustawiasz sam. Lista **Uruchomienia** przy zadaniu otwiera trwającą rozmowę lub terminal, a zakończone – z historii sesji.

## Kontenery Docker

**Wymagania**: Docker Engine (Linux) albo Docker Desktop (Windows, macOS) z kontenerami Linuksa, program `docker` w `PATH` (inną ścieżkę ustawia się w ustawieniach: **Program Docker**, `dockerPath`) i uprawnienia do niego (w Linuksie zwykle grupa `docker`). Leverframe korzysta z wiersza poleceń `docker` – nie potrzebuje niczego więcej; bez Dockera widok „Kontenery” mówi, czego brakuje.

Widok **Kontenery** (ikona paczki na pasku aktywności) pokazuje Dockera (Docker Engine albo Docker Desktop) – jego obrazy, kontenery i wolumeny Leverframe – i pozwala nimi zarządzać:

- **Obrazy**: *Pobierz…* (np. `node:22-bookworm-slim`) i *Zbuduj…* z folderu z plikiem `Dockerfile` – z postępem, który można przerwać; usuwanie obrazu i *Usuń nieużywane* (po potwierdzeniu).
- **Nowy kontener** z obrazu: nazwa, folder projektu (domyślnie folder z panelu „Agenci”) montowany jako `/workspace`, wolumen na katalog domowy (logowania agentów przetrwają usunięcie kontenera), opcjonalnie zmienne, porty, sieć i użytkownik. Przed utworzeniem widać dokładne polecenie `docker run` i ostrzeżenia (np. o montowaniu całego katalogu domowego; zmienne środowiskowe są widoczne w `docker inspect`).
- **Kontenery**: uruchom, zatrzymaj, uruchom ponownie, logi (na żywo w karcie w obszarze edytora), usuń (po potwierdzeniu; wolumeny zostają, wolumen Leverframe usuwa się osobno).

### Obraz z agentami

Przycisk **Zbuduj obraz Leverframe** w widoku „Kontenery” buduje u Ciebie obraz `leverframe-agents:<wersja Leverframe>` z pliku [`packaging/docker/agents/Dockerfile`](packaging/docker/agents/Dockerfile) (jest wbudowany w aplikację; obraz nie jest publikowany w żadnym rejestrze). Zawiera Node.js 22, `git`, `ripgrep`, `openssh-client`, agentów Claude Code (z programem trybu rozmowy `claude-agent-acp`) i OpenCode (tryb rozmowy wbudowany) – w wersjach przypiętych w pliku. Innych agentów doinstalujesz we własnym obrazie (`FROM leverframe-agents`, niżej). Działa jako użytkownik `agent` (UID 1000, z `sudo` bez hasła do doinstalowania narzędzi w kontenerze) w `/workspace`, a etykieta `io.leverframe.agents=1` sprawia, że kontener z niego od razu jest profilem w Leverframe. Bez Leverframe:

```bash
docker build -t leverframe-agents packaging/docker/agents
```

Potem *Nowy kontener* przy obrazie: folder projektu trafia do `/workspace`, a wolumen na `/home/agent` przechowuje logowania agentów. **Logowanie** odbywa się raz, w kontenerze: otwórz jego terminal i uruchom `claude` (albo `opencode auth login`) – albo zacznij rozmowę, a Leverframe poprowadzi przez logowanie; dane logowania zostają w wolumenie także po usunięciu kontenera. Klucz API (zamiast logowania) najlepiej wpisać w terminalu kontenera przy pierwszym uruchomieniu agenta – zmienne środowiskowe z formularza „Nowy kontener” też działają, ale zostają w konfiguracji kontenera i są widoczne w `docker inspect`.

**Własny obraz projektu**: obraz Leverframe to punkt startowy – dodaj narzędzia projektu we własnym `Dockerfile` i zbuduj go przyciskiem *Zbuduj…*:

```dockerfile
# Wersja obrazu jak w widoku „Kontenery” (wersja Leverframe, która go zbudowała).
FROM leverframe-agents:0.21.1
USER root
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv && rm -rf /var/lib/apt/lists/*
USER agent
```

Etykieta przechodzi na obraz pochodny, więc jego kontenery też są profilami Leverframe. Skrypt `packaging/docker/agents/check.sh` sprawdza obraz (agenci, adaptery trybu rozmowy, użytkownik): `docker run --rm -i <obraz> sh -s < packaging/docker/agents/check.sh`.

**Terminal w kontenerze**: przycisk z ikoną terminala przy kontenerze otwiera powłokę w nim (`docker exec`, powłoka profilu albo bash, a bez niego sh) – w folderze projektu, jeśli jest zamontowany (np. `/workspace/src`), inaczej w `/workspace`. Kontenery utworzone w Leverframe są od razu profilami terminala (grupa **Kontenery** w „Terminalach” i wybór profilu w „Agentach”); inne dodaje się przyciskiem „Dodaj jako profil” albo w „Terminalach” (ikona paczki). Zatrzymany kontener uruchamia się przy otwarciu terminala (w profilu własnym z `"autoStart": false` – po pytaniu). Profil kontenera w `profiles.json`:

```json
{ "profiles": [{ "id": "", "name": "sklep", "kind": "container", "container": { "name": "sklep-agenci", "user": "agent", "shell": "/bin/zsh", "workdir": "/workspace", "autoStart": true } }] }
```

**Agenci w kontenerze**: wybierz profil kontenera w panelu „Agenci” – Leverframe sprawdza agentów zainstalowanych w kontenerze (działającym; profil z automatycznym uruchamianiem go uruchomi) i uruchamia je w jego terminalu, w folderze projektu. Sesje są nagrywane jak inne, a logi Claude Code i Codex z kontenera są w „Sesje → Rozmowy” (źródło „Kontener: …”, odczyt na żądanie; kontener musi działać) – pliki z montowanego folderu otwierają się w edytorze, a „Wznów” wznawia rozmowę w terminalu kontenera. Agenta najlepiej zainstalować w obrazie (plik `Dockerfile`), bo instalacja w działającym kontenerze zniknie razem z nim.

**Rozmowa w kontenerze**: przycisk „Rozmowa” przy agencie z wybranym profilem kontenera uruchamia tryb rozmowy (ACP) w kontenerze – adapter (np. `claude-agent-acp`) musi być zainstalowany w kontenerze. Zatrzymany kontener uruchamia się najpierw (w profilu z `"autoStart": false` – po pytaniu). Agent pracuje w folderze projektu w kontenerze (np. `/workspace`), a jego pliki z zamontowanego folderu czyta i zapisuje Leverframe na tym komputerze – z niezapisanymi zmianami edytora, diffami i zgodami jak lokalnie; plików spoza montowań (tylko w kontenerze) Leverframe nie udostępnia. Polecenia agenta wykonują się w kontenerze (`docker exec`), po zgodzie, z wyjściem w rozmowie. Ścieżki z rozmowy otwierają się w edytorze, gdy są w zamontowanym folderze.

**Pliki w Linuksie**: agenci w obrazie Leverframe działają jako UID 1000 i z tym UID zapisują pliki w zamontowanym folderze. Gdy folder projektu należy do innego użytkownika, formularz „Nowy kontener” ostrzega i podaje, co wpisać w polu *Użytkownik* (np. `1001:1001`) – kontener działa wtedy z Twoim UID, a katalog domowy agentów zostaje zapisywalny. W Windows i macOS uprawnieniami zarządza Docker Desktop.

**Docker Desktop w Windows**: folder projektu z dysku Windows (`C:\…`) działa – ścieżki z kontenera (`/workspace/…`) otwierają się jako pliki `C:\…`, a rozmowa zapisuje je przez Leverframe. Montowanie folderów Windows jest jednak wolne przy dużych projektach (wiele plików, `node_modules`); szybciej, gdy projekt leży w dystrybucji WSL (`\\wsl.localhost\…`).

**Docker na serwerze przez SSH**: na górze widoku „Kontenery” pole **Docker na** przełącza z „Ten komputer” na dowolny profil SSH – Leverframe woła wtedy ten sam program `docker` ze zmienną `DOCKER_HOST=ssh://użytkownik@host:port`, więc obrazy, kontenery, budowanie (także „Zbuduj obraz Leverframe”), terminale, agenci, logi i tryb rozmowy dotyczą Dockera na serwerze. Wymagania: Docker na serwerze z dostępem dla użytkownika SSH (grupa `docker`), logowanie bez pytania (klucz w agencie SSH albo w `~/.ssh/config` – Docker nie przekazuje pliku klucza z profilu; formularz o tym ostrzega) i znany klucz hosta (`known_hosts`). W „Nowy kontener” folder projektu to **ścieżka na serwerze** (wpisywana; domyślnie „Katalog na serwerze” z panelu „Agenci”). Kontenery Leverframe na serwerze są profilami „nazwa (serwer)”; w trybie rozmowy agent pracuje na plikach serwera sam (jak na profilu SSH) – Leverframe nie otwiera ich w edytorze. Każde polecenie otwiera połączenie SSH; `ControlMaster` / `ControlPersist` w `~/.ssh/config` przyspiesza pracę.

**Bez Dockera na tym komputerze**: gdy nie ma tu programu `docker`, Leverframe uruchamia `docker` na serwerze przez `ssh` (pole **Połączenie** pod „Docker na”: *Automatycznie* – klient, gdy jest, inaczej ssh; *Klient docker na tym komputerze*; *ssh – docker uruchamiany na serwerze*). Wystarczy klient OpenSSH i Docker na serwerze; działa klucz z profilu SSH. Terminale, agenci, logi, tryb rozmowy i „Zbuduj obraz Leverframe” (Dockerfile wysyłany przez ssh) działają tak samo; „Zbuduj…” z folderu tego komputera jest wtedy niedostępne – obraz z własnego folderu zbudujesz w terminalu SSH.

**Bezpieczeństwo**: dostęp do Dockera to w praktyce uprawnienia administratora komputera, dlatego Leverframe nie montuje gniazda Dockera w kontenerach, nie używa `--privileged` ani sieci `host`. Do kontenera trafia tylko wskazany folder projektu (ostrzeżenie przy katalogu domowym albo `/`), każde polecenie `docker run` / `docker build` jest pokazane przed wykonaniem, a usuwanie kontenera, obrazu czy wolumenu wymaga potwierdzenia. Agent w kontenerze widzi tylko folder projektu i swój wolumen; pliki spoza montowań w trybie rozmowy są niedostępne przez Leverframe, a polecenia agenta wykonują się w kontenerze po Twojej zgodzie. Leverframe nie przechowuje kluczy – logowania agentów są w wolumenie kontenera. Szczegóły: [docs/DOCKER.md](docs/DOCKER.md).

## Sandboxy (Docker Sandboxes)

Widok **Sandboxy** obsługuje [Docker Sandboxes](https://docs.docker.com/ai/sandboxes/) – program `sbx`, który uruchamia agentów (Claude Code, Codex, Gemini CLI, Copilot, Cursor, OpenCode, Kiro albo samą powłokę) w lekkich maszynach wirtualnych (microVM) z własnym jądrem i własnym Dockerem. Nie wymaga Docker Desktop ani Docker Engine. Widok pokazuje listę sandboksów ze stanem, agentem i folderem; „Nowy sandbox…” tworzy sandbox z folderem projektu (w sandboksie pod tą samą ścieżką; zmiany agenta trafiają od razu do folderu), w trybie kopii (Git: agent pracuje na kopii repozytorium, folder jest tylko do odczytu) albo bez folderu – z postępem na żywo i możliwością przerwania. Sandbox można zatrzymać i usunąć (z potwierdzeniem: pliki w sandboksie przepadają, folder projektu zostaje).

Gdy `sbx` nie ma, widok podaje polecenie instalacji: Windows 11 z Windows Hypervisor Platform – `winget install -h Docker.sbx`; macOS 14+ na Apple Silicon – `brew trust docker/tap && brew install docker/tap/sbx`; Ubuntu 24.04+ z KVM (użytkownik w grupie `kvm`) – `curl -fsSL https://get.docker.com | sudo REPO_ONLY=1 sh && sudo apt install docker-sbx`. Wymagane jest logowanie kontem Docker: przycisk „Zaloguj się” otwiera terminal z `sbx login`. Program w innym miejscu ustawisz w Ustawieniach („Program sbx”, `sbxPath`).

Każdy sandbox jest też **profilem terminala** (grupa „Sandboxy” w „Terminale” i „Agenci”): terminal to `sbx exec -it <nazwa>` z `bash` (albo `sh`) w folderze sandboksu, a zatrzymany sandbox uruchamia się sam. Agenta z katalogu uruchomisz w nim jak w kontenerze (karta agenta → „Terminal”); sesje nagrywają się do historii z profilem, agentem i folderem sandboksu, a wykrywanie agentów działa przez `sbx exec -i … sh -s`. Przyciski przy sandboksie: **Terminal**, **Agent** (`sbx run --name <nazwa>` – agent, dla którego sandbox powstał) i **Kopiuj pliki** (`sbx cp` do albo z sandboksu; ścieżka w sandboksie musi być bezwzględna). Plik lub folder z drzewa plików skopiujesz poleceniem menu „Kopiuj do sandboksu…”. Logi agentów z sandboksu są w historii sesji (źródło „Sandbox: …”). Strzałka przy sandboksie rozwija **Sieć, porty i sekrety**:

- **Sieć** – reguły z `sbx policy ls` (zezwól / blokuj, skąd pochodzą, czy dla tego sandboksu, czy dla wszystkich); dodasz host albo wzorzec (`api.example.com`, `*.npmjs.org`, `localhost:11434`) dla tego sandboksu lub wszystkich (`sbx policy allow|deny network`) i usuniesz własną regułę (`sbx policy rm network`). Reguł z zestawów (kit) i organizacji nie da się tu usunąć. Gdy `sbx` poda reguły w nieznanym formacie, widok pokaże jego tabelę `sbx policy ls --wide`.
- **Porty** – przekierowania (`sbx port ls`; w `sbx` starszym niż 0.54.0 – `sbx ports`, Leverframe dobiera polecenia do wersji), nowe w postaci `8080:3000` (port tego komputera : port w sandboksie) albo sam `3000` (wolny port wybierze system), usuwanie i „Otwórz w przeglądarce” (`http://localhost:<port>`). Serwer w sandboksie musi działać.
- **Sekrety** – nazwy sekretów globalnych i tego sandboksu (`sbx secret ls`, bez wartości). „Ustaw sekret…” otwiera terminal z `sbx secret set <usługa>` (opcjonalnie `--sandbox`): wartość wpisujesz w programie `sbx`, Leverframe jej nie widzi ani nie zapisuje.

**Rozmowa (ACP)** z agentem w sandboksie działa, gdy w sandboksie jest adapter ACP agenta (np. `claude-agent-acp`): Leverframe uruchamia go przez `sbx exec -i`. Rozmowa startuje w folderze projektu, jeśli leży w folderze sandboksu (zamontowanym pod tą samą ścieżką) – wtedy pliki, zgody i różnice działają jak lokalnie, a polecenia terminala agenta idą przez `sbx exec -it`; inaczej (i w Windows) agent pracuje na własnych plikach sandboksu. **Zadania** („Uruchom agenta…”) z profilem sandboksu dostają pełną ścieżkę pliku zadania z folderu projektu albo jego kopię w `~` sandboksu („Pobierz wynik” jak w kontenerze). Instalacja w Windows 11, Ubuntu 24.04 i macOS oraz lista ręcznych sprawdzeń z prawdziwym `sbx`: [docs/SBX.md](docs/SBX.md).

## Układ okna

Panel terminala może być pod edytorem, nad nim, po prawej albo po lewej (przyciski w nagłówku panelu, „Panel terminala” w Ustawieniach lub paleta poleceń). „Zamień miejscami terminal i edytor” przenosi panel na drugą stronę edytora (pod ↔ nad, prawo ↔ lewo), a „Przenieś panel obok edytora / pod edytor” – obok niego albo pod (nad) nim. Przycisk maksymalizacji w nagłówku panelu (Ctrl+Shift+M) ukrywa edytor, a ten sam przycisk na pasku zakładek edytora ukrywa terminal; ponowne kliknięcie przywraca układ. Przeciągnięcie separatora do końca działa tak samo. Uruchomione terminale działają dalej przy każdej zmianie układu.

Kliknięcie zakładki przenosi do niej klawiaturę: w terminalu i w edytorze można od razu pisać, w rozmowie z agentem – w polu wiadomości (albo na przycisku prośby o zgodę, gdy agent czeka na decyzję), w podglądzie Markdown i innych widokach działa przewijanie klawiszami.

## Ustawienia

Plik `settings.json` (paleta poleceń → „Otwórz settings.json”) – zmiany działają po zapisaniu:

```json
{
  "theme": "system",
  "darkTheme": "dark-midnight",
  "lightTheme": "light-paper",
  "fontFamily": "JetBrains Mono, monospace",
  "fontSize": 14,
  "keybindings": { "palette.open": "Ctrl+K", "view.files": null },
  "recordSessions": true,
  "tasksPrompt": "Wykonaj zadanie z pliku {plik}."
}
```

`theme`: identyfikator motywu albo `system` (wtedy motyw wybierają `darkTheme` i `lightTheme` według ustawień systemu). Motywy ciemne: `dark`, `dark-midnight` (Północ), `dark-graphite` (Grafit), `dark-forest` (Las), `dark-plum` (Śliwka), `dark-contrast` (Wysoki kontrast); jasne: `light`, `light-paper` (Papier), `light-sky` (Błękit), `light-mint` (Mięta), `light-mist` (Mgła). Motyw zmienia też kolory terminala i edytora; szybko wybierzesz go w palecie poleceń („Motyw: …”). W `keybindings` identyfikatory poleceń (np. `palette.open`, `files.quickOpen`, `terminal.new`, `view.toggleSidebar`) przypisuje się do skrótów; `null` wyłącza skrót domyślny. Własnych agentów CLI dodaje się w `agents.json` w tym samym folderze. `dockerPath`: ścieżka programu `docker` dla obsługi kontenerów (domyślnie `docker` z PATH; [docs/DOCKER.md](docs/DOCKER.md)). `sbxPath`: ścieżka programu `sbx` (Docker Sandboxes; domyślnie `sbx` z PATH).

## Bezpieczeństwo

Leverframe nie zapisuje haseł ani kluczy, więc nie korzysta z systemowego pęku kluczy: połączenia SSH używają kluczy i agenta SSH systemu (hasło wpisuje się w terminalu), a agenci CLI przechowują swoje dane logowania sami. Nagrania sesji agentów zawierają wszystko, co pojawiło się w terminalu, a historia rozmów – to, co agent napisał i pokazał – nagrywanie można wyłączyć w panelu „Sesje” lub w `settings.json`.

## Stos

Tauri 2 (Rust) · React 19 + TypeScript · Vite · Tailwind CSS 4 · dockview · react-resizable-panels · Zustand · codicons

## Wymagania

- Node.js 22+ i npm
- Rust (stable) – <https://rustup.rs>
- Zależności systemowe Tauri – <https://v2.tauri.app/start/prerequisites/>
  - Linux (Debian/Ubuntu): `libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev`
  - Windows: WebView2 (wbudowany w Windows 10/11) i Microsoft C++ Build Tools

## Uruchomienie

```bash
npm install
```

```bash
npm run tauri dev
```

Sam interfejs (bez backendu Rust) w przeglądarce: `npm run dev`, potem <http://localhost:1420>.

## Komendy

| Komenda | Opis |
|---|---|
| `npm run tauri dev` | Aplikacja w trybie deweloperskim |
| `npm run tauri build` | Build produkcyjny z instalatorami |
| `npm run lint` | ESLint |
| `npm run typecheck` | Sprawdzenie typów TypeScript |
| `npm test` | Testy frontendu (Vitest) |
| `npm run e2e` | Testy E2E na prawdziwym oknie aplikacji (Linux, wymaga `tauri-driver`, `WebKitWebDriver` i Xvfb) |
| `cargo test` (w `src-tauri/`) | Testy backendu |

## Wydanie nowej wersji

1. Ustaw tę samą wersję w `package.json`, `src-tauri/Cargo.toml` i `src-tauri/tauri.conf.json` (sprawdza to `node scripts/check-version.mjs`, także w CI).
2. Dopisz sekcję `## [wersja]` w `CHANGELOG.md` – jej treść trafi do opisu wydania.
3. Po scaleniu do `main` utwórz i wypchnij tag `v<wersja>`:

   ```bash
   git tag v0.21.1 && git push origin v0.21.1
   ```

Workflow `.github/workflows/release.yml` zbuduje instalatory na Windows i Linux, z pakietu `.deb` zrobi paczkę dla Arch Linux (`packaging/arch`; w kontenerze Arch jest instalowana na próbę z zależnościami) i opublikuje wydanie. Wersje z sufiksem (`-alpha.1`, `-beta.2`) są oznaczane jako pre-release.

Aby ponownie zbudować i dograć instalatory do istniejącego wydania, uruchom workflow ręcznie: **Actions → Release → Run workflow** i podaj tag (np. `v0.1.0-alpha.1`). Istniejące wydanie zostanie użyte ponownie. Opcja **arch_only** dodaje do istniejącego wydania tylko paczkę dla Arch Linux, bez przebudowywania pozostałych. Wydanie jest publikowane dopiero wtedy, gdy ma wszystkie instalatory (`.exe`, `.deb`, `.AppImage`, `.pkg.tar.zst`, a dla wersji bez sufiksu także `.msi` i `.rpm`).

## Struktura

```
src/                 frontend (React)
  components/        układ: TitleBar, ActivityBar, SideBar, Workbench, BottomPanel, StatusBar
  features/          widoki funkcji: profiles, agents, sessions, files, editor, settings
  store/             stan UI (Zustand)
  theme/             tokeny kolorów i style
src-tauri/           backend (Rust): settings, pty, profiles, agents, sessions, fs
```

## Licencja

[MIT](LICENSE)
