// HTTP API shared by the Node server and the Cloudflare Worker.
import { searchStations, stationLabel } from "./data.ts";
import { autocomplete, setMapsKey } from "./maps.ts";
import { search, meta, InputError } from "./search.ts";

const EXAMPLES = [
  { label: "Plaza de la Constitución, Pinto → Ayuntamiento de Albuixech",
    from: { id: "place:ChIJv1DDNXgfQg0RXm0-q5kD3gY", label: "Plaza de la Constitución, Pinto" },
    to: { id: "place:ChIJs6jYxxZHYA0Rm326-n1nj9Y", label: "Ayuntamiento de Albuixech" } },
  { label: "Gandia → Tortosa", from: { id: "station:69110", label: "Gandia" }, to: { id: "station:65400", label: "Tortosa" } },
  { label: "Museo del Prado → Ciudad de las Artes (València)",
    from: { id: "place:ChIJ7aLYZp0oQg0RWoitk33wlBA", label: "Museo del Prado, Madrid" },
    to: { id: "place:ChIJgUOb0elIYA0RlPjrpQdE62I", label: "Ciudad de las Artes y las Ciencias, València" } },
];

const json = (data: unknown, status = 200, cache = "no-store") =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": cache } });

export function configure(env: { GOOGLE_MAPS_API_KEY?: string }) {
  setMapsKey(env.GOOGLE_MAPS_API_KEY?.replace(/^[A-Z_]+=/, "").replace(/["'\s]/g, ""));
}

export async function handleApi(req: Request): Promise<Response> {
  const url = new URL(req.url), q = url.searchParams;
  try {
    switch (url.pathname) {
      case "/api/meta": {
        const m = meta();
        return json({ ...m, examples: m.maps ? EXAMPLES : EXAMPLES.filter((e) => e.from.id.startsWith("station:")) });
      }
      case "/api/stations":
        return json(searchStations(q.get("q") ?? "").map((s) => ({ id: `station:${s.id}`, label: s.name, sub: stationLabel(s), kind: "station" })), 200, "public, max-age=3600");
      case "/api/places":
        return json(await autocomplete(q.get("q") ?? "", q.get("session") ?? undefined).catch(() => []));
      case "/api/search":
        return json(await search(q));
      default:
        return json({ error: "No encontrado" }, 404);
    }
  } catch (e) {
    if (e instanceof InputError) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: "Error interno al buscar. Vuelve a intentarlo." }, 500);
  }
}
