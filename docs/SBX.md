# Docker Sandboxes (`sbx`) w Leverframe

[Docker Sandboxes](https://docs.docker.com/ai/sandboxes/) uruchamiają agentów CLI w lekkich maszynach wirtualnych (microVM) z własnym jądrem, systemem plików i Dockerem. Leverframe obsługuje je przez program `sbx` (wersja 0.55 lub nowsza): widok **Sandboxy**, profile terminali, zadania i tryb rozmowy (ACP). Docker Desktop ani Docker Engine nie są potrzebne.

## Instalacja

Po instalacji zaloguj się kontem Docker: `sbx login` (w Leverframe przycisk „Zaloguj się” w widoku „Sandboxy” otwiera terminal z tym poleceniem). Program spoza PATH ustawisz w Ustawieniach („Program sbx”, `sbxPath`).

### Windows 11

1. Włącz **Windows Hypervisor Platform** (Panel sterowania → Programy → Włącz lub wyłącz funkcje systemu Windows) i uruchom komputer ponownie. Wirtualizacja musi być włączona w BIOS/UEFI.
2. Zainstaluj program:

   ```powershell
   winget install -h Docker.sbx
   ```

3. Otwórz nowy terminal (PATH) i sprawdź: `sbx version`.

Sandboksy to maszyny Linux: folderu projektu z Windows nie widzą pod tą samą ścieżką, dlatego w Windows rozmowa (ACP) i zadania pracują na plikach sandboksu (plik zadania jest kopiowany przez `sbx exec`, a „Pobierz wynik” go odczytuje).

### Ubuntu 24.04

1. Sprawdź KVM: `ls -l /dev/kvm` (brak – włącz wirtualizację w BIOS/UEFI albo zagnieżdżoną wirtualizację w maszynie wirtualnej).
2. Dodaj użytkownika do grupy `kvm` i zaloguj się ponownie:

   ```bash
   sudo usermod -aG kvm "$USER"
   ```

3. Dodaj repozytorium Dockera i zainstaluj pakiet:

   ```bash
   curl -fsSL https://get.docker.com | sudo REPO_ONLY=1 sh
   ```

   ```bash
   sudo apt install docker-sbx
   ```

4. Sprawdź: `sbx version`.

### macOS

Wymagany macOS 14 (Sonoma) lub nowszy na procesorze Apple Silicon.

```bash
brew trust docker/tap && brew install docker/tap/sbx
```

Sprawdź: `sbx version`.

## Co działa w Leverframe

| Funkcja | Jak | Uwagi |
| --- | --- | --- |
| Lista, tworzenie, zatrzymywanie, usuwanie | `sbx ls --json`, `sbx create`, `sbx stop`, `sbx rm --force` | widok „Sandboxy” |
| Terminal | `sbx exec -it <nazwa> sh -c …` | profil „Sandboxy” w „Terminale” i „Agenci”; zatrzymany sandbox startuje sam |
| Agent sandboksu | `sbx run --name <nazwa>` | agent, dla którego sandbox powstał |
| Wykrywanie agentów, pliki zadań, „Pobierz wynik” | `sbx exec -i <nazwa> sh -c 'exec sh -s'` | skrypt przez stdin |
| Kopiowanie plików | `sbx cp` | ścieżka w sandboksie bezwzględna |
| Sieć, porty, sekrety | `sbx policy`, `sbx port` (przed 0.54.0: `sbx ports`), `sbx secret` | polecenia portów według `sbx version`; wartości sekretów wpisuje się w CLI |
| Rozmowa (ACP) | `sbx exec -i <nazwa> sh -c '… exec claude-agent-acp'` | wymaga adaptera ACP w sandboksie |
| Zadania | jak rozmowa albo terminal | plik zadania z folderu projektu albo kopia w `~` sandboksu |

### Rozmowa (ACP)

Leverframe uruchamia adapter ACP agenta (`claude-agent-acp`, `codex-acp`, `opencode acp`, `gemini --acp` …) w sandboksie przez `sbx exec -i`. Adapter musi być w sandboksie zainstalowany (np. `npm install -g @agentclientprotocol/claude-agent-acp` w terminalu sandboksu); bez niego zostaje tryb terminala – karta agenta pokazuje „nie wykryto …”, gdy wykrywanie go nie znajdzie.

- **Folder** – sandbox montuje folder projektu (workspace) pod tą samą ścieżką. Rozmowa startuje w folderze projektu Leverframe, jeśli leży w workspace, inaczej w samym workspace. Pliki w workspace Leverframe czyta i zapisuje na tym komputerze (zgody, różnice, „Otwórz plik”), a polecenia terminala agenta idą przez `sbx exec -it` w sandboksie. Ścieżki spoza workspace są tylko w sandboksie – Leverframe ich nie otwiera.
- **Bez workspace albo w Windows** – agent startuje w `/home/agent/workspace` i używa własnych plików i poleceń (jak na serwerze SSH).

### Zadania

„Uruchom agenta…” z profilem sandboksu: gdy plik zadania leży w workspace (Linux, macOS), agent dostaje jego pełną ścieżkę; inaczej plik jest kopiowany do `~/.leverframe/tasks/` w sandboksie, a „Pobierz wynik” odczytuje kopię. Pierwsza wiadomość (polecenie z ustawienia `tasksPrompt`) idzie w rozmowie jako pierwsza wiadomość, a w terminalu jako argument agenta – jak lokalnie.

## Ręczne sprawdzenie z prawdziwym `sbx`

Testy E2E używają atrapy `sbx` (`e2e/fixtures.mjs`), więc formaty prawdziwego programu sprawdza się ręcznie przed wydaniem – na każdym systemie, który się zmienił:

1. Bez `sbx` w PATH widok „Sandboxy” pokazuje polecenie instalacji dla tego systemu; po instalacji „Odśwież” pokazuje wersję.
2. „Zaloguj się” otwiera `sbx login`; po zalogowaniu lista się wczytuje (także pusta).
3. „Nowy sandbox…” z folderem projektu i agentem Claude – postęp na żywo, sandbox na liście jako uruchomiony z folderem; „Przerwij” przerywa tworzenie.
4. „Terminal” – powłoka w folderze projektu (`pwd`), plik utworzony w sandboksie widać w drzewie plików.
5. „Agent” – agent sandboksu w zakładce terminala; „Zatrzymaj” zmienia stan na zatrzymany, ponowny „Terminal” uruchamia sandbox.
6. „Kopiuj pliki” w obie strony i „Kopiuj do sandboksu…” z drzewa plików.
7. Sieć: dodanie hosta dla sandboksu i dla wszystkich, usunięcie reguły; reguły zestawów widoczne bez przycisku usuwania. Porty: `8080:3000` z serwerem w sandboksie i „Otwórz w przeglądarce”. Sekrety: „Ustaw sekret…” i nazwa na liście (bez wartości).
8. Agenci z profilem sandboksu: wykrywanie (wersje agentów z sandboksu), „Terminal” agenta, sesja w historii z folderem sandboksu, logi agenta w historii („Sandbox: …”).
9. Rozmowa: z zainstalowanym adapterem ACP – odpowiedź agenta (także z Claude przez LiteLLM: `ANTHROPIC_BASE_URL` i token tylko w `~/.bashrc` sandboksu), zgoda na zapis pliku w projekcie, polecenie terminala agenta (np. `ls`) z wynikiem; bez adaptera – czytelny błąd uruchomienia.
10. Zadanie w trybie rozmowy i terminala: pierwsza wiadomość z pełną ścieżką pliku, status „W toku” → „Do sprawdzenia”; sandbox bez workspace – kopia pliku i „Pobierz wynik”.
11. Usunięcie sandboksu (z potwierdzeniem) – znika z listy i z profili, folder projektu zostaje.
