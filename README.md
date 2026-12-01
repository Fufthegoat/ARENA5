# ARENA 5 ⚔️

**Multiplayerová 2D střílečka z pohledu shora pro 2–5 hráčů (max. 5).**
Žádní zombie ani NPC — proti sobě bojují pouze skuteční hráči.
**Vyhrává první, kdo dosáhne 10 zabití** (respawny, FPS-style zápas).

##Technologie
- **Node.js + Express** – statický hosting klientu
- **Socket.IO** – realistická autoritativní simulace na serveru (30 tick/s)
- **HTML5 Canvas** – vykreslování klienta, interpolace snapshotů, FX, minimapa
- **Docker / docker-compose** – nasazení na jeden příkaz

## HRACÍ systém (místnosti s kódem)
1. Hráč 1 napíše přezdívku → **Vytvořit hru** → obdrží 5místný kód (např. `K7X2M`).
2. Ostatní hráči (celkem 2–5) zadají kód → **Připojit**.
3. Všichni kliknou **Připraven** — jakmile jsou všichni připravení (a jsou na serveru aspoň 2 hráči),
   **majitel místnosti** může stisknout **Zahájit hru ▶**.
4. **Vyhrává první hráč s 10 zabitími.** Po zabití se hráč nedeathfinalně —
   po 3 s se respawnuje na **nahodilé pozici mimo zdi** (a min. 280 px od živých hráčů)
   s plným HP, pistolí a 2s spawn ochranou (modrý kruh).
5. Konec hry → **výsledná tabulka** (pořadí, zabití/10, smrti) a dvě tlačítka:
   - **🔁 Rematch** – okamžitý restart zápasu se stejnou skupinou
   - **🏠 Zpět do lobby** – návrat do místnosti (kdokoli, hra je u konce)

## Hlasování / pravidla
- Zabití = +1 kill, respawn 3 s, zbraň po respawnu = pistol (nekonečno ran)
- Přepravky se zbraněmi respawn 20 s, lékárničky 25 s (+45 HP)

## Ovládání
| Klávesa | Akce |
|---|---|
| `W A S D` | pohyb |
| myš | míření |
| levé tlačítko myši | střelba |

## Zbraně
| Zbraň | Vlastnosti |
|---|---|
| 🔫 Pistol | startovní, nekonečná munice |
| 💨 SMG | automatická, rychlá palba |
| 🎇 Drobnohled (shotgun) | 7 broků, masivní DAMAGE zblízka, zpětný ráz |
| 🎯 Ostřelka (sniper) | 72 damage, průrazná, pomalá |
| 🚀 Raketa | plošný výbuch, i po sobě samé |

Zbraně se zbírají z barevných přepravek na mapě (respawn po 20 s),
zelené lékárničky léčí 45 HP.

## Spuštění
### Docker (doporučeno)
```bash
docker compose up -d --build
# hra běží na http://localhost:8080
# (port na hostiteli lze změnit v docker-compose.yml)
```

### Lokálně
```bash
npm install
npm start
```

## Struktura
```
arena-5/
├── server/server.js        # autoritativní simulace, mistnosti, socket.io
├── shared/game-data.js     # mapa, zbraně, konstanty (server i klient)
├── public/                 # HTML + CSS + JS klient (canvas renderer)
├── Dockerfile
└── docker-compose.yml
```
