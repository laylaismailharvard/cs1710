/* Station map (tester suggestion, Nov 2026 user testing).
   The 12 docks at their real positions (Mercator projection, to scale), colored with the same
   draining / balanced / filling rule as every other chart, for the shared time window.
   Circle AREA = bikes leaving + arriving per day in the window (how busy the dock is); color = which
   way bikes flow; the number after each name = net change (arriving - leaving) per day. Size and
   number are different measures on purpose: a busy dock can be nearly balanced (big circle, small
   number), and a quiet dock can drain steadily (small circle, bigger number). The size scale is a
   true area scale starting at zero and fixed across the four time-of-day periods, so circles can be
   compared from one story step to the next. Under the docks: streets, the
   Charles River and parks from OpenStreetMap (data/processed/basemap.geojson, built by
   scripts/slim_basemap.py; (c) OpenStreetMap contributors). If that file is missing the map still
   works, just without streets. */

// hand-placed label sides so close neighbours (the two Harvard Sq docks, the two Allston docks) never collide
const MAP_LABEL = {
  "River Houses": [1, 0], "Peabody Terrace": [1, 0], "Radcliffe Quad": [1, 0], "Soldiers Field Park": [1, 0],
  "Harvard Sq (Mass Ave)": [1, 0.6], "Harvard Sq (Brattle)": [-1, -0.9], "Kennedy School": [-1, 0.7],
  "Gund Hall": [1, 0], "Law School": [-1, 0.9], "Oxford St (SEAS)": [1, 0],
  "Innovation Lab (Batten Way)": [-1, -0.6], "Stadium Rd / Western Ave": [-1, 0.8],
};

class StationMap {
  constructor({ el, takeawayEl = null, sizeKeyEl = null, colorKeyEl = null, stations, hourly, maxH = 560, fill = false }) {
    this.el = d3.select(el);
    this.uid = el.replace(/[^a-z0-9]/gi, "");
    this.fill = fill; // fill the container's height (the sticky story stages)
    this.sizeKeyEl = sizeKeyEl ? d3.select(sizeKeyEl) : null;
    this.colorKeyEl = colorKeyEl;
    this.state = AppState;
    this.overlay = {};
    this.takeawayEl = takeawayEl ? d3.select(takeawayEl) : null;
    this.maxH = maxH;
    this.stations = stations;
    this.hourly = hourly;
    this.svg = this.el.append("svg").attr("role", "img")
      .attr("aria-label", "Map of the 12 Harvard-area Bluebikes docks colored by whether they drain or fill");
    this.resize();
    loadJSON(`data/processed/basemap.geojson?v=${DATA_VERSION}`)
      .then((geo) => { this.basemap = geo; this.drawBase(); })
      .catch(() => {}); // no basemap file: keep the plain map
  }

  // streets, river and parks, clipped to the map frame
  drawBase() {
    if (!this.basemap) return;
    const path = d3.geoPath(this.proj.clipExtent([[0, 0], [this.W, this.H]]));
    const order = { water: 0, park: 1, "road-minor": 2, "road-mid": 3, "road-major": 4 };
    const feats = this.basemap.features.slice().sort((a, b) => order[a.properties.kind] - order[b.properties.kind]);
    this.gBase.selectAll("path").data(feats).join("path")
      .attr("class", (d) => `base ${d.properties.kind}`).attr("d", path);
    this.proj.clipExtent(null);
    const [rx, ry] = this.proj([-71.1313, 42.3728]);
    this.gBase.append("text").attr("class", "map-river").attr("x", rx).attr("y", ry).attr("text-anchor", "middle")
      .attr("transform", `rotate(28,${rx},${ry})`).text("Charles River");
    this.svg.select(".map-credit").attr("opacity", 1);
  }

  resize() {
    this.W = this.el.node().clientWidth || 700;
    const room = this.el.node().clientHeight;
    this.H = this.fill && room > 200 ? room : Math.round(Math.min(this.maxH, Math.max(260, this.W * (this.aspect || 0.9))));
    this.svg.attr("viewBox", `0 0 ${this.W} ${this.H}`).attr("height", this.H);
    const pad = this.W < 500 ? 70 : 140;
    const geo = { type: "MultiPoint", coordinates: this.stations.map((s) => [s.lng, s.lat]) };
    this.proj = d3.geoMercator().fitExtent([[pad, 40], [this.W - pad, this.H - 50]], geo);
    this.svg.selectAll("*").remove();
    this.svg.append("defs").append("clipPath").attr("id", `clip-${this.uid}`).append("rect").attr("width", this.W).attr("height", this.H).attr("rx", 10);
    this.gBase = this.svg.append("g").attr("class", "map-base").attr("clip-path", `url(#clip-${this.uid})`);
    this.gZones = this.svg.append("g");
    this.gRoute = this.svg.append("g");
    this.gDocks = this.svg.append("g").attr("class", "map-docks");
    this.drawFurniture();
    this.drawBase();
    this.update(this.state, this.overlay);
  }

  drawFurniture() {
    // scale bar (500 m) and north arrow
    const [x0, y0] = this.proj([-71.126, 42.3625]);
    const metersPerPx = (() => {
      const a = this.proj([-71.12, 42.37]), b = this.proj([-71.12 + 0.01, 42.37]);
      const m = d3.geoDistance([-71.12, 42.37], [-71.11, 42.37]) * 6371000;
      return m / Math.hypot(b[0] - a[0], b[1] - a[1]);
    })();
    const len = 500 / metersPerPx, bx = this.W - len - 16, by = this.H - 26; // bottom right, clear of the Allston docks
    const g = this.svg.append("g").attr("class", "map-furniture");
    g.append("line").attr("x1", bx).attr("x2", bx + len).attr("y1", by).attr("y2", by).attr("stroke", "var(--ink-2)").attr("stroke-width", 2);
    [bx, bx + len].forEach((x) => g.append("line").attr("x1", x).attr("x2", x).attr("y1", by - 4).attr("y2", by + 4).attr("stroke", "var(--ink-2)"));
    g.append("text").attr("class", "lbl-2").attr("x", bx + len / 2).attr("y", by - 7).attr("text-anchor", "middle").text("500 m");
    g.append("text").attr("class", "lbl-2").attr("x", this.W - 16).attr("y", 18).attr("text-anchor", "end").text("N ↑");
    g.append("text").attr("class", "map-credit").attr("x", this.W - 8).attr("y", this.H - 6).attr("text-anchor", "end")
      .attr("opacity", 0).text("Map data © OpenStreetMap contributors");
    void x0; void y0;

    // zone labels, hand-placed in open space next to each group of docks
    [["The Quad", -71.1251, 42.3816], ["Yard & Square", -71.1095, 42.3752], ["River Houses", -71.1205, 42.3680],
      ["Allston (SEC)", -71.1212, 42.3609]].forEach(([name, lng, lat]) => {
      if (this.W < 360 || this.H < 400) return; // too crowded on phones / short maps; the dock names carry the geography
      let [x, y] = this.proj([lng, lat]);
      x = Math.max(56, Math.min(this.W - 56, x)); y = Math.max(16, Math.min(this.H - 30, y)); // keep labels inside the frame
      this.gZones.append("text").attr("class", "map-zone").attr("x", x).attr("y", y).attr("text-anchor", "middle").text(name);
    });
  }

  rows(state) {
    const sel = this.hourly.filter((d) => d.month === state.month && d.day_type === state.dayType && d.bike === state.bike
      && inWindow(d.hour, state.hours));
    const roll = d3.rollup(sel, (v) => ({ dep: d3.sum(v, (d) => d.departures) / v[0].n_days, arr: d3.sum(v, (d) => d.arrivals) / v[0].n_days }),
      (d) => d.station_id);
    const hours = state.hours[1] - state.hours[0];
    return this.stations.map((s) => {
      const r = roll.get(s.station_id) || { dep: 0, arr: 0 };
      const net = r.arr - r.dep;
      const [x, y] = this.proj([s.lng, s.lat]);
      return { s, ...r, net, status: flowClass(net / hours), x, y };
    });
  }

  // one fixed size scale per filter combination: the busiest dock across the four time-of-day periods
  sizeDomain(state) {
    const key = `${state.month}|${state.dayType}|${state.bike}`;
    this.sizeCache = this.sizeCache || new Map();
    if (!this.sizeCache.has(key)) {
      const max = d3.max([[6, 10], [10, 14], [14, 18], [18, 23]], (hours) =>
        d3.max(this.rows({ ...state, hours }), (d) => d.dep + d.arr));
      this.sizeCache.set(key, max || 1);
    }
    return this.sizeCache.get(key);
  }

  update(state, overlay = {}) {
    this.state = state; this.overlay = overlay;
    const rows = this.rows(state);
    const rMax = Math.max(10, Math.min(this.W < 360 ? 20 : 30, this.H / 14));
    // AREA proportional to bikes moved: sqrt scale that starts at zero (a 2x busier dock has 2x the area)
    const domainMax = Math.max(this.sizeDomain(state), d3.max(rows, (d) => d.dep + d.arr) || 0);
    const r = d3.scaleSqrt().domain([0, domainMax]).range([0, rMax]);
    this.r = r;
    const rad = (d) => Math.max(2.5, r(d.dep + d.arr)); // tiny floor only so a near-idle dock stays visible
    const compact = this.W < 360 || this.H < 400;

    // routes for the Takeaways map (dashed lines between docks)
    const byId = new Map(rows.map((d) => [d.s.station_id, d]));
    const lines = (overlay.routes || []).map(([a, b]) => [byId.get(a), byId.get(b)]).filter((p) => p[0] && p[1]);
    this.gRoute.selectAll("line").data(lines, (p) => p[0].s.station_id + p[1].s.station_id).join(
      (enter) => enter.append("line").attr("class", "route-line").attr("opacity", 0)
        .attr("x1", (p) => p[0].x).attr("y1", (p) => p[0].y).attr("x2", (p) => p[0].x).attr("y2", (p) => p[0].y)
        .call((e) => e.transition().duration(REDUCED_MOTION ? 0 : 700).attr("opacity", 0.9)
          .attr("x2", (p) => p[1].x).attr("y2", (p) => p[1].y)),
      (update) => update.attr("x1", (p) => p[0].x).attr("y1", (p) => p[0].y).attr("x2", (p) => p[1].x).attr("y2", (p) => p[1].y),
      (exit) => exit.transition().duration(REDUCED_MOTION ? 0 : 300).attr("opacity", 0).remove());

    const dock = this.gDocks.selectAll("g.dock").data(rows, (d) => d.s.station_id).join((enter) => {
      const g = enter.append("g").attr("class", "dock");
      g.append("circle").attr("class", "dot").attr("stroke", "var(--surface)").attr("stroke-width", 1.5).attr("r", 0);
      const t = g.append("text").attr("class", "lbl map-lbl").attr("dy", "0.35em");
      t.append("tspan").attr("class", "nm");
      t.append("tspan").attr("class", "nv");
      return g;
    }).attr("transform", (d) => `translate(${d.x},${d.y})`);

    // a story step can spotlight a few docks; the rest fade back
    dock.classed("faded", (d) => !!(state.focus && !state.focus.includes(d.s.station_id)));
    // fill = net change per day on the shared continuous orange-gray-blue scale (same as the glyph centers)
    const color = netColorScale(d3.max(rows, (d) => Math.abs(d.net)));
    if (this.colorKeyEl) netLegend(this.colorKeyEl, color, { label: "Circle color: net change per day" });
    dock.select(".dot").transition().duration(REDUCED_MOTION ? 0 : 600)
      .attr("r", rad).attr("fill", (d) => color(d.net));
    const lbl = dock.select(".map-lbl")
      .attr("x", (d) => (MAP_LABEL[d.s.short] || [1, 0])[0] * (rad(d) + 5))
      .attr("y", (d) => (MAP_LABEL[d.s.short] || [1, 0])[1] * (rad(d) + 4))
      .attr("text-anchor", (d) => ((MAP_LABEL[d.s.short] || [1, 0])[0] > 0 ? "start" : "end"))
      .style("font-size", compact ? "10.5px" : null);
    lbl.select(".nm").text((d) => (compact ? compactName(d.s) : d.s.short));
    // every dock shows its net change, in the color of its direction
    lbl.select(".nv").text((d) => ` ${fmt.netBikes(d.net)}`)
      .attr("fill", (d) => (Math.round(d.net) > 0 ? "var(--arr-ink)" : Math.round(d.net) < 0 ? "var(--dep-ink)" : "var(--ink-2)"));

    // keep every label inside the map frame: first try the short name, then flip it to the other side of its dot
    const W = this.W;
    dock.each(function (d) {
      const t = d3.select(this).select(".map-lbl");
      const out = () => { const b = t.node().getBBox(); return d.x + b.x < 6 || d.x + b.x + b.width > W - 6; };
      if (!out()) return;
      t.select(".nm").text(compactName(d.s));
      if (!out()) return;
      const side = t.attr("text-anchor") === "end" ? 1 : -1;
      t.attr("text-anchor", side > 0 ? "start" : "end").attr("x", side * Math.abs(+t.attr("x")));
    });
    // an area name (e.g. "Allston (SEC)") steps aside if a dock label lands on it
    const boxes = dock.select(".map-lbl").nodes().map((n) => n.getBoundingClientRect());
    const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    this.gZones.selectAll("text").each(function () {
      const z = this.getBoundingClientRect();
      d3.select(this).attr("opacity", boxes.some((b) => hit(z, b)) ? 0 : null);
    });
    this.drawSizeKey(r, state);

    const dimAll = (d) => dock.classed("dim", (x) => d && x !== d);
    dock.on("mouseenter", (event, d) => { dimAll(d); Tooltip.show(event, this.tip(d, state)); })
      .on("mousemove", (event) => Tooltip.move(event))
      .on("mouseleave", () => { dimAll(null); Tooltip.hide(); });

    if (this.takeawayEl) this.takeaway(rows, state);
  }

  // size legend: two reference circles drawn with the map's own scale
  drawSizeKey(r, state) {
    if (!this.sizeKeyEl) return;
    const max = r.domain()[1];
    const nice = d3.ticks(0, max, 3).filter((v) => v > 0);
    const vals = [nice[0], nice[nice.length - 1]].filter((v, i, a) => a.indexOf(v) === i);
    const R = r(vals[vals.length - 1]);
    const svg = this.sizeKeyEl.selectAll("svg").data([0]).join("svg").attr("height", 2 * R + 8).attr("width", 2 * R + 150)
      .attr("aria-label", "Circle size legend");
    const g = svg.selectAll("g.k").data(vals).join((e) => { const k = e.append("g").attr("class", "k"); k.append("circle"); k.append("line"); k.append("text"); return k; });
    g.select("circle").attr("cx", R + 2).attr("cy", (v) => 2 * R + 4 - r(v)).attr("r", (v) => r(v))
      .attr("fill", "none").attr("stroke", "var(--ink-2)");
    g.select("line").attr("x1", R + 2).attr("x2", 2 * R + 12).attr("y1", (v) => 2 * R + 4 - 2 * r(v)).attr("y2", (v) => 2 * R + 4 - 2 * r(v))
      .attr("stroke", "var(--axis)").attr("stroke-dasharray", "2 2");
    g.select("text").attr("class", "lbl-2").attr("x", 2 * R + 16).attr("y", (v) => 2 * R + 4 - 2 * r(v)).attr("dy", "0.35em")
      .text((v, i) => `${v} bikes${i === vals.length - 1 ? " moved / day" : ""}`);
    this.sizeKeyEl.selectAll("p.size-note").data([0]).join("p").attr("class", "small size-note")
      .html(`<strong>Circle area</strong> = bikes leaving <em>plus</em> arriving per day in ${fmt.window(state.hours)}: how busy the dock is.`);
  }

  tip(d, state) {
    const n = Math.round(d.net);
    const status = n < 0 ? "Losing bikes" : n > 0 ? "Gaining bikes" : "About even";
    return `<div class="tt-title">${d.s.short}</div>
      <div class="tt-sub">${d.s.zone} · ${d.s.docks} docks · ${fmt.window(state.hours)}, average ${fmt.dayType(state.dayType)}</div>
      ${Tooltip.table([["Bikes leaving / day", fmt.bikes(d.dep), "var(--dep)"], ["Bikes arriving / day", fmt.bikes(d.arr), "var(--arr)"],
        ["Net change / day", fmt.netBikes(d.net)]])}<div class="tt-sub" style="margin-top:.3rem">${status}</div>`;
  }

  // one line: which parts of campus lose bikes and which gain them
  takeaway(rows, state) {
    const zones = d3.rollups(rows, (v) => d3.sum(v, (d) => d.net), (d) => d.s.zone);
    const name = { River: "the River Houses", Quad: "the Quad", "Yard & Square": "the Yard and Square", "SEC & Allston": "Allston" };
    const list = (arr) => arr.map(([z]) => name[z] || z).join(" and ");
    const losing = zones.filter(([, v]) => v <= -1).sort((a, b) => a[1] - b[1]);
    const gaining = zones.filter(([, v]) => v >= 1).sort((a, b) => b[1] - a[1]);
    this.takeawayEl.html(`<strong>Takeaway:</strong> from ${fmt.window(state.hours)}, bikes flow ${losing.length ? `out of ${list(losing)}` : "evenly"}${gaining.length
      ? ` and into ${list(gaining)}` : ""}.`);
  }
}
