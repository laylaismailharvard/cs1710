"""Slim the OpenStreetMap export (data/manual/basemap.geojson) for the station map.
Keeps only what the map draws (kind + name), rounds coordinates to ~1 m, and rewinds polygons
so exterior rings are clockwise, which is what d3-geo expects (GeoJSON exports use the opposite order).
Output: data/processed/basemap.geojson.  Source: (c) OpenStreetMap contributors, ODbL."""
import json

src = json.load(open("data/manual/basemap.geojson"))

def kind(p):
    if p.get("highway") in ("motorway", "trunk", "primary"):
        return "road-major"
    if p.get("highway") in ("secondary", "tertiary"):
        return "road-mid"
    if p.get("highway"):
        return "road-minor"
    if p.get("natural") == "water" or p.get("waterway"):
        return "water"
    if p.get("leisure") == "park":
        return "park"
    return None

def area(ring):  # planar signed area in lng/lat; > 0 means counter-clockwise
    return sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(ring, ring[1:]))

def fix_poly(rings):
    out = []
    for i, r in enumerate(rings):
        r = [[round(x, 5), round(y, 5)] for x, y in r]
        ccw = area(r) > 0
        if (i == 0 and ccw) or (i > 0 and not ccw):  # exterior clockwise, holes counter-clockwise
            r = r[::-1]
        out.append(r)
    return out

feats = []
for f in src["features"]:
    k = kind(f["properties"])
    g = f["geometry"]
    if not k or not g:
        continue
    t = g["type"]
    if t == "LineString":
        if k == "water":
            continue  # river centre lines; the water polygons already show the river
        c = [[round(x, 5), round(y, 5)] for x, y in g["coordinates"]]
    elif t == "Polygon":
        c = fix_poly(g["coordinates"])
    elif t == "MultiPolygon":
        c = [fix_poly(p) for p in g["coordinates"]]
    else:
        continue
    feats.append({"type": "Feature", "properties": {"kind": k, "name": f["properties"].get("name", "")},
                  "geometry": {"type": t, "coordinates": c}})

json.dump({"type": "FeatureCollection", "attribution": "(c) OpenStreetMap contributors, ODbL", "features": feats},
          open("data/processed/basemap.geojson", "w"), separators=(",", ":"))
print(len(feats), "features")
