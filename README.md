# Enlaza · buscador ferroviario puerta a puerta (Hackathon · Equipo 8 · Reto 04)

Una sola búsqueda, de una dirección a otra, que combina Cercanías/Rodalies con AVE, Avlo, Avant, Alvia, Intercity, Regional y Media Distancia. Aplica el Combinado Cercanías y acaba en un único billete con QR (simulado).

**Demo:** https://enlaza-puerta-a-puerta.andreu-08a.workers.dev

> Sin branding de Renfe (regla del hackathon): solo se cita como fuente de datos abiertos (CC BY 4.0).

## Arrancar en local

```bash
npm start                 # http://localhost:4322  (Node ≥ 23.6, cero dependencias)
npm run build-data        # regenera los GTFS de Renfe (data/gtfs.json); hacerlo a diario
npm run deploy            # Cloudflare Worker + assets
```

La clave de Google Maps se lee de `GOOGLE_MAPS_API_KEY` o de `~/.renfe-google-maps-key`. En Cloudflare va como secreto: `wrangler secret put GOOGLE_MAPS_API_KEY`. Nunca la subas al repo.

## Piezas

```
public/            web estática (HTML + JS sin frameworks): portada, resultados, detalle, tarifa, viajero, pago, billete
server/data.ts     carga data/gtfs.json (GTFS de Cercanías + AV/LD/MD fusionados por código ADIF)
server/engine.ts   RAPTOR por rango, multiorigen y multidestino; máx. 4 trenes; transbordo mínimo según el tipo de tren
server/realtime.ts GTFS-RT de Renfe + flota LD: retrasos, cancelaciones, paradas suprimidas, vía y avisos de estación
server/maps.ts     Google Places (direcciones) y Routes (casa ↔ estación, líneas de bus/metro/tranvía, coche)
server/fares.ts    precios SIMULADOS + reglas reales: Combinado Cercanías y compromiso de puntualidad
server/search.ts   arma la respuesta de /api/search (contrato en docs/API.md)
server/api.ts      rutas /api/meta, /api/stations, /api/places, /api/search (las comparten Node y el Worker)
worker/index.ts    Cloudflare Worker (run_worker_first en /api/*, fallback SPA)
scripts/           build-gtfs.mjs (descarga y fusiona los GTFS) y export-json.ts (sqlite → JSON por columnas)
```

## Reglas aplicadas
- **Transbordo mínimo:** 20 min para subir a un tren con control de equipajes (AVE, Avlo, Avant, Alvia, Intercity, Euromed) en las grandes estaciones; 15 min en el resto; 5 min para Regional y Cercanías. Si el GTFS publica un tiempo mayor, se usa ese. Si hay que cambiar de estación, se suma el paseo medido con Google.
- **Combinado Cercanías:** solo con AVE, AVE Internacional, Euromed, Alvia e Intercity, de 4 h antes de la salida a 4 h después de la llegada, y un trayecto por núcleo. Con Avlo, Avant o Regional no se aplica.
- **Tiempo real (solo si se busca para hoy):** los trenes cancelados se quitan y las paradas suprimidas no se usan. El retraso se aplica desde la próxima parada en adelante y nunca adelanta un tren.
- **Acceso a la estación:** a pie si se tarda 20 min o menos. Si no, en bus, metro o tranvía, salvo que tarde más de 25 min que el coche; en ese caso, coche + 5 min para aparcar.
- **CO₂ (guía del MITECO):** tren 0,004 kg/km, coche 0,099, bus 0,048, metro 0,002.

## Qué es simulado
Los precios, las plazas, el pago y el billete. La comparación con la venta actual también es simulada (se busca sin Cercanías), salvo Gandia → Tortosa, que se consultó a mano el 13/12.
