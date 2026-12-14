# Qué conectamos

Enlaza une en una sola búsqueda **14 fuentes** y **4 reglas oficiales**. Tiempo real: retrasos, posiciones, avisos y bicis. Los horarios se actualizan a diario; precios y compra son simulados.

## Servicios ferroviarios que se combinan
- **Cercanías y Rodalies**: 12 núcleos (Madrid, Barcelona, València, Sevilla, Málaga, Bilbao, Asturias, Cádiz, Murcia/Alicante, San Sebastián, Santander, Zaragoza…).
- **Alta velocidad y larga distancia**: AVE, AVE Internacional, Euromed, Avlo, Alvia, Intercity.
- **Media distancia**: Avant, Regional, Regional Exprés, Media Distancia.
- **Autobuses sustitutorios** por obras, publicados en el horario.

## Modos para llegar a la estación y salir de ella
A pie · bus · metro · tranvía · bici pública · coche o taxi.

## Fuentes de datos
| # | Fuente | Qué aporta | Tipo |
|---|---|---|---|
| 1 | Horarios GTFS de Cercanías/Rodalies (Renfe Data, CC BY 4.0) | Trenes, paradas y accesibilidad de estaciones y trenes; autobuses sustitutorios | Abierto, se descarga a diario |
| 2 | Horarios GTFS de AVE, Larga y Media Distancia (Renfe Data, CC BY 4.0) | Trenes y paradas de AV/LD/MD; tiempos de transbordo publicados | Abierto, se descarga a diario |
| 3 | GTFS-RT · actualizaciones de Cercanías | Retrasos, cancelaciones y paradas suprimidas | Tiempo real (20 s) |
| 4 | GTFS-RT · posiciones de Cercanías | Dónde está el tren y en qué vía para | Tiempo real |
| 5 | GTFS-RT · avisos de Cercanías | Avisos de estación: ascensores, incidencias, obras | Tiempo real |
| 6 | GTFS-RT · actualizaciones de Larga Distancia | Retrasos, cancelaciones y paradas suprimidas de AVE/LD/MD | Tiempo real |
| 7 | Mapa de trenes de Larga Distancia (flota) | Posición, estación anterior y siguiente, retraso y accesibilidad del tren | Tiempo real |
| 8 | Google Places (autocompletar y detalle) | Buscar cualquier dirección o lugar de España | API |
| 9 | Google Routes · matriz | Minutos de casa a cada estación cercana: a pie, transporte público, coche y bici | API |
| 10 | Google Routes · rutas | Línea concreta de bus/metro/tranvía a la hora del tren, y el mismo viaje en coche | API |
| 11 | Paseos entre estaciones (medidos con Google) | 283 cambios a pie entre estaciones cercanas (p. ej. Joaquín Sorolla ↔ València Nord) | Precalculado |
| 12 | Bici pública (CityBikes) | 77 sistemas en España (BiciMAD, Bicing, Valenbisi, Sevici, Bizi, Dbizi…): estaciones, bicis y anclajes libres | Tiempo real |
| 13 | Guía de viajes *in itinere* del MITECO | Factores de CO₂: tren, coche, bus, metro | Referencia |
| 14 | Consulta manual de la web de venta actual | Gandia → Tortosa, «sin conexión disponible» (13/12) | Puntual |

## Reglas oficiales que aplicamos
1. **Combinado Cercanías**: Cercanías incluido con AVE, AVE Internacional, Euromed, Alvia e Intercity, de 4 h antes a 4 h después y un trayecto por núcleo.
2. **Compromiso de puntualidad**: porcentaje de devolución por producto y minutos de retraso (orientativo).
3. **Tiempos mínimos de transbordo**: 20/15 min para trenes con control de equipajes, 5 min para Regional y Cercanías. Si el horario oficial publica un tiempo mayor, se usa ese.
4. **Accesibilidad**: estaciones y trenes marcados en el horario. Mandan los datos en vivo y los avisos de ascensor.

## Lo que hacemos nosotros
- **Planificador propio (RAPTOR)** sobre los dos horarios a la vez: hasta 4 trenes, desde varias estaciones de origen hasta varias de destino.
- **Simulado**: los precios, las plazas, el pago y el billete con QR. En producción se conectarían al motor de tarifas y a la emisión de billetes.

## Infraestructura
Cloudflare Workers (API + web) y cero dependencias. Los horarios van en memoria; cada búsqueda calcula los trenes en 10–80 ms.
