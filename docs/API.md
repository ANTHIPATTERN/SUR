# Contrato API · Enlaza

Todas las rutas son GET y devuelven JSON. Errores de entrada → `400 {"error": "mensaje claro en español"}`.
Horas siempre como `"HH:MM"` (hora local de Madrid) y fechas como `"YYYY-MM-DD"`.

## GET /api/meta
```json
{
  "name": "Enlaza",
  "today": "2026-12-14", "now": "10:42",
  "dateMin": "2026-12-13", "dateMax": "2027-01-10",      // rango aceptado (cubre Cercanías y AV/LD)
  "builtAt": "2026-12-14T09:41:06Z",
  "maps": true,                                          // hay clave de Google → direcciones disponibles
  "examples": [
    { "label": "Plaza de la Constitución, Pinto → Ayuntamiento de Albuixech",
      "from": {"id":"place:ChIJ...","label":"Plaza de la Constitución, Pinto"},
      "to":   {"id":"place:ChIJ...","label":"Ayuntamiento de Albuixech"} },
    { "label": "Gandia → Tortosa", "from": {"id":"station:69110","label":"Gandia"}, "to": {"id":"station:65402","label":"Tortosa"} }
  ]
}
```

## GET /api/stations?q=pin
Máx. 8. `id` es lo que se manda a /api/search.
```json
[{ "id": "station:35609", "label": "Pinto", "sub": "Cercanías Madrid", "kind": "station" }]
```

## GET /api/places?q=plaza constitucion pinto&session=<uuid>
Máx. 5 (Google Places Autocomplete). Si no hay clave → `[]`.
```json
[{ "id": "place:ChIJxxxx", "label": "Plaza de la Constitución", "sub": "Pinto, Madrid, España", "kind": "place" }]
```

## GET /api/search
Parámetros: `from`, `to` (`station:ID` o `place:PLACE_ID`), `date` (YYYY-MM-DD), `time` (HH:MM, opcional: «salir desde»),
`accessible=1` (opcional), `session` (opcional, token de Places).
«Ver trenes más tarde» = repetir con `time` = `nextTime` de la respuesta.

```json
{
  "query": {
    "from": {"label": "Plaza de la Constitución, Pinto", "kind": "place", "lat": 40.24, "lon": -3.69},
    "to":   {"label": "Ayuntamiento de Albuixech", "kind": "place", "lat": 39.54, "lon": -0.32},
    "date": "2026-12-14", "time": "08:00", "isToday": true, "accessible": false
  },
  "car": { "minutes": 216, "km": 366, "co2kg": 36.3, "text": "3 h 36 min · 366 km · 36,3 kg CO₂" },   // null si no hay
  "today": {                                   // comparación con lo que se vende hoy sin Cercanías
    "kind": "real" | "simulated" | "none",
    "count": 0,                                // nº de viajes que saldrían sin Cercanías (estación-estación)
    "text": "Hoy en venta: 0 viajes (consulta real en la web de venta el 13/12). Aquí: 6."
  },
  "realtime": { "used": true, "at": "10:42:05", "stale": false, "error": null },
  "nextTime": "09:31",                         // para «Ver trenes más tarde»; null si no hay más
  "journeys": [ JOURNEY, ... ],                // ordenadas por salida de puerta; [] si no hay ruta
  "message": null                              // texto si journeys está vacío («No hay trenes …»)
}
```

### JOURNEY
```json
{
  "id": "j1",
  "dep": "06:12", "arr": "11:05",              // salida de casa / llegada a la puerta
  "depDate": "2026-12-14", "arrDate": "2026-12-14",
  "durationMin": 293, "durationText": "4 h 53 min",
  "trains": 3, "transfers": 2,                 // trenes/buses ferroviarios y transbordos entre ellos
  "hasBus": false,                             // algún tramo es autobús sustitutorio
  "accessible": true,                          // todas las estaciones y trenes marcados accesibles
  "status": "ok" | "delayed" | "risk" | "canceled",
  "statusText": "En hora" | "AVE 5170 +7 min" | "Transbordo en peligro en Valencia" | "Cercanías C3 cancelado",
  "bookable": true,                            // false si hay un tramo cancelado
  "km": 380, "co2kg": 1.5, "co2Text": "1,5 kg", "carCo2kg": 36.3, "co2SavedPct": 96,
  "priceFrom": 41.25,                          // precio más barato (tarifa básica), EUR
  "combinado": { "applies": true, "text": "Combinado Cercanías incluido: el Cercanías va gratis con tu AVE." },
  "fares": [
    { "id": "basico", "label": "Básico", "total": 41.25, "conditions": "Cambio 10 € …",
      "lines": [ {"label": "AVE 5170 Madrid → València", "amount": 41.25}, {"label": "Cercanías C3 (Combinado)", "amount": 0} ] },
    { "id": "elige",   "label": "Elige",   "total": 55.70, ... },
    { "id": "premium", "label": "Prémium", "total": 94.90, ... }
  ],                                           // si no hay tramo AVE/LD, una sola tarifa "sencillo"
  "punctuality": ["AVE 5170: 50 % si llega ≥60 min tarde, 100 % si >90 min (orientativo)."],
  "legs": [ LEG, ... ]
}
```

### LEG — tres tipos, distinguidos por `kind`
**access / egress** (casa → estación, estación → destino):
```json
{ "kind": "access", "mode": "WALK" | "TRANSIT" | "DRIVE",
  "from": "Plaza de la Constitución, Pinto", "to": "Pinto",
  "dep": "06:12", "arr": "06:24", "minutes": 12, "km": 0.9,
  "lines": ["Bus 150", "Tranvía 10"],            // solo TRANSIT; [] si no
  "text": "12 min andando" | "Bus 150 · 25 min" | "En coche · 18 min (+5 min aparcar)",
  "mapsUrl": "https://www.google.com/maps/dir/?api=1&origin=...&destination=...&travelmode=walking",
  "co2kg": 0 }
```
**train** (tren o autobús sustitutorio):
```json
{ "kind": "train",
  "product": "AVE" | "Avlo" | "Avant" | "Alvia" | "Intercity" | "Euromed" | "Regional" | "Media Distancia" | "Cercanías" | "Rodalies",
  "line": "C3",                    // línea de Cercanías, null en LD
  "color": "#E30613",              // color de la línea (GTFS), null si no hay
  "train": "5170", "label": "AVE 5170" | "Cercanías C3 · 25432",
  "isBus": false,                  // autobús sustitutorio → enseñar como bus
  "nucleo": "Madrid",              // núcleo de Cercanías o null
  "headsign": "València Joaquín Sorolla",
  "from": { "id": "60000", "name": "Madrid Puerta de Atocha", "platform": "3" | null, "accessible": true },
  "to":   { "id": "03216", "name": "València Joaquín Sorolla", "platform": null, "accessible": true },
  "dep": "07:30", "arr": "09:22",                          // horas reales previstas (con retraso aplicado)
  "depSched": "07:30", "arrSched": "09:15",                // programadas (enseñar tachadas si difieren)
  "depDate": "2026-12-14",
  "delayMin": 7, "canceled": false,
  "minutes": 112, "km": 300, "co2kg": 1.2,
  "stops": [ {"name": "Cuenca Fernando Zóbel", "time": "08:25"} ],   // paradas intermedias
  "accessible": true,
  "live": { "state": "running" | "at_station" | "not_started" | "none",
            "text": "Entre Cuenca y Requena, +7 min (10:41)" } | null,
  "alerts": [ {"station": "Pinto", "kind": "accesibilidad" | "incidencia" | "retraso" | "cancelacion" | "bus" | "info", "text": "Ascensor 1, vía 1, sentido Atocha: fuera de servicio."} ],
  "fareFamily": "AVE_LD" | "AVLO" | "AVANT" | "REGIONAL" | "CERCANIAS",
  "combinado": true                // este Cercanías va incluido por el Combinado
}
```
**transfer** (entre dos trenes):
```json
{ "kind": "transfer", "station": "Madrid Puerta de Atocha", "toStation": "Madrid Puerta de Atocha",
  "walkMin": 0, "availableMin": 19, "minRequiredMin": 20, "risk": false,
  "text": "19 min para cambiar" | "Andar 8 min hasta València Nord · 25 min para cambiar" }
```

## Notas para la web
- Las horas pueden pasar de medianoche: usar `depDate`/`arrDate` de cada tramo/viaje, nunca deducir.
- El QR del billete debe codificar el localizador + la fecha real de cada tramo.
- No se puede comprar si `bookable === false`.

## Añadido v2 · Bici pública (CityBikes, disponibilidad en vivo)

**access / egress** puede tener `mode: "BIKE"` (ir en bici pública de casa a la estación, o al revés). Entonces trae:
```json
"bike": {
  "system": "Valenbisi",
  "pickup":  { "name": "Plaza de España", "bikes": 7, "walkMin": 3 },        // donde coges la bici
  "dropoff": { "name": "Xàtiva - Estació del Nord", "docks": 12, "walkMin": 2 }, // donde la dejas
  "rideMin": 9, "live": true, "at": "11:05"                                   // live=false si la fecha no es hoy (disponibilidad «ahora»)
}
```
`text` → «Valenbisi · 9 min en bici (+5 min andando)». `lines` = [], `co2kg` = 0.

Cualquier access/egress que NO sea BIKE puede traer `bikeAlt` (alternativa en bici, mismo formato que `bike` + `"minutes": 14`) o `null`.

**JOURNEY** trae además:
```json
"bikesAtStations": {
  "first": { "system": "BiciMAD", "name": "Estación Pinto", "bikes": 4, "docks": 10, "distanceM": 180 } | null,  // junto a la 1.ª estación de tren
  "last":  { "system": "Valenbisi", "name": "...", "bikes": 9, "docks": 3, "distanceM": 120 } | null              // junto a la última
}
```
