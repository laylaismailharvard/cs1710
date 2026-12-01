/* Loads the processed data, builds both charts, wires the shared control bar,
   and writes every number that appears in the page text. */
const DATA = "data/processed/";
// bump when the processed data is rebuilt, so browsers don't reuse cached copies
const DATA_VERSION = "2026-11-30i";
const MONTHS = ["2025-08", "2025-09", "2025-10", "2025-11", "2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05"];

Promise.all([
  loadCSV(`${DATA}harvard_stations.csv?v=${DATA_VERSION}`, d3.autoType),
  loadCSV(`${DATA}station_hourly.csv?v=${DATA_VERSION}`, d3.autoType),
  loadCSV(`${DATA}route_times.csv?v=${DATA_VERSION}`, d3.autoType),
  loadCSV(`${DATA}monthly_summary.csv?v=${DATA_VERSION}`, d3.autoType),
  loadJSON(`${DATA}summary.json?v=${DATA_VERSION}`),
  loadCSV(`data/manual/shuttle_schedule.csv?v=${DATA_VERSION}`, d3.autoType),
]).then(([stations, hourly, routes, monthly, summary, shuttle]) => {
  // autoType turns "2025-12" into a Date; keep months as strings
  const fixMonth = (d) => { if (d.month instanceof Date) d.month = d3.utcFormat("%Y-%m")(d.month); };
  hourly.forEach(fixMonth); routes.forEach(fixMonth); monthly.forEach(fixMonth);
  window.APP = { stations, hourly, routes, monthly, summary }; // for checking numbers in the console

  AppState.origin = stations.find((s) => s.short === "Radcliffe Quad").station_id; // Milestone 6 default
  const H = helpers(stations, hourly, routes);

  seasons(H, monthly);
  ebikeReadout(H, summary);
  cleaningTable(summary, monthly);

  // every chart sits in a sticky, full-width story stage and sizes itself to the room it is given
  const drain = new DrainFillChart({ tideEl: "#tide-chart", chartEl: "#drain-chart", readoutEl: "#tk-drain", stations, hourly,
    rowH: 30, tideH: 140 });
  const bvs = new BikeVsShuttle({ clocksEl: "#trip-clocks", barsEl: "#trip-bars", readoutEl: "#shuttle-readout",
    sentenceEl: "#trip-sentence", headingEl: "#trip-heading", whenEl: "#trip-when", fromEl: "#trip-from", toEl: "#trip-to",
    shuttle, routes, stations });
  const map = new StationMap({ el: "#map-chart", sizeKeyEl: "#size-key", colorKeyEl: "#map-net-key", stations, hourly, fill: true });
  // the Takeaways map is driven only by its own story steps, never by the shared filters
  const finalMap = new StationMap({ el: "#final-map", stations, hourly, fill: true });
  const glyphs = new PulseGlyphs({ gridEl: "#glyph-grid", keyEls: ["#glyph-key-intro", "#glyph-key"], stations, hourly });
  const rings = new RideRings({ ringEl: "#ring-chart", compareEl: "#compare-chart", overviewEl: "#route-overview",
    originEl: "#origin-select", destEl: "#dest-select", stations, routes, hourly, maxH: 520 });
  // double-clicking a glyph opens weekday vs. weekend (glyph.js); this button goes back to the grid
  d3.selectAll("[data-gmode]").on("click", () => d3.select("#viz-glyph").classed("mode-pair", false));
  d3.select("#toggle-zero").on("click", () => { drain.showAll = !drain.showAll; drain.update(AppState); });
  // clicking a station row in the ranked bars makes it the start station for "Plan a ride"
  d3.select("#drain-chart").on("click", (event) => {
    const row = event.target.closest("g.row");
    if (!row) return;
    const id = d3.select(row).datum().station_id;
    setState({ origin: id, dest: AppState.dest === id ? null : AppState.dest });
  });

  bus.on("change.views", (state) => {
    drain.update(state);
    glyphs.update(state);
    bvs.update(state);
    rings.update(state);
    map.update(state);
    syncControls(state);
  });
  wireFilters();
  syncControls(AppState);
  initChapters({ H, drain, glyphs, rings, bvs, finalMap });

  // redraw at the new size when the window changes (one frame later, so layout has settled)
  // each chart watches its own box, so it also redraws when the layout inside a stage changes
  const watch = (sel, fn) => {
    let raf, last = "";
    new ResizeObserver(([e]) => {
      const key = `${Math.round(e.contentRect.width)}x${Math.round(e.contentRect.height)}`;
      if (key === last) return;
      last = key;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(fn);
    }).observe(document.querySelector(sel));
  };
  watch("#map-chart", () => map.resize());
  watch("#final-map", () => finalMap.resize());
  watch("#ring-chart", () => rings.resize());
  watch("#drain-chart", () => drain.resize());
  watch("#tide-chart", () => drain.resize());
  watch("#glyph-feature", () => glyphs.update(AppState));
  watch("#trip-bars", () => bvs.update(bvs.state || AppState));
}).catch((err) => {
  console.error(err);
  document.querySelector("#load-error").innerHTML = `<div class="tile"><div class="label">Data failed to load</div>
    <div class="ctx">Serve this folder over HTTP (e.g. <code>python3 -m http.server</code>) instead of opening index.html as a file. ${err}</div></div>`;
});

// ------------------------------------------------------------- computations
function helpers(stations, hourly, routes) {
  const role = new Map(stations.map((s) => [s.station_id, s.role]));
  const id = (short) => stations.find((s) => s.short === short).station_id;
  const rows = (month, day = "weekday", bike = "all") => hourly.filter((d) => d.month === month && d.day_type === day && d.bike === bike);
  // net bikes per day over [a, b) for a set of stations
  const net = (month, ids, [a, b], day = "weekday") => d3.sum(rows(month, day)
    .filter((d) => ids.includes(d.station_id) && d.hour >= a && d.hour < b), (d) => (d.arrivals - d.departures) / d.n_days);
  const byRole = (r) => stations.filter((s) => s.role === r).map((s) => s.station_id);
  // running total since 5 am, per hour end, for a set of stations
  const tide = (month, ids) => { let run = 0; return d3.range(5, 24).map((h) => (run += net(month, ids, [h, h + 1]), { hour: h + 1, value: run })); };
  return { stations, hourly, routes, role, id, net, byRole, tide };
}

function ebikeReadout(H, s) {
  const q = H.id("Radcliffe Quad"), rv = H.id("River Houses");
  const pick = (bike) => H.routes.find((r) => r.month === "all" && r.bike === bike && r.start_station_id === q && r.end_station_id === rv);
  const c = pick("classic_bike"), e = pick("electric_bike");
  d3.select("#ebike-readout").html(`Across the academic year, the e-bike was faster on <strong>${s.ebike.routes_ebike_faster}
    of ${s.ebike.comparable_routes}</strong> comparable routes, saving a median <strong>${fmt.one(s.ebike.median_saving_min)} minutes</strong>.
    The Quad → River Houses ride takes ${fmt.one(c.median)} min on a classic bike (${c.n} rides) and ${fmt.one(e.median)} min on an e-bike
    (${e.n} rides). Real, but small: an e-bike is not worth walking to another dock for.`);
}

function seasons(H, monthly) {
  const res = H.byRole("residential"), aca = H.byRole("academic");
  const rows = MONTHS.map((m) => {
    const mm = monthly.find((d) => d.month === m);
    return { m, res: H.net(m, res, [6, 10]), aca: H.net(m, aca, [6, 10]), trips: mm.harvard_trips, share: mm.harvard_share_pct,
      ebike: mm.harvard_electric_pct, member: mm.harvard_member_pct };
  });
  d3.select("#season-table").html(`<thead><tr><th>Month</th><th class="num">Residential, 6–10 am</th><th class="num">Academic, 6–10 am</th>
    <th class="num">Trips at our docks</th><th class="num">Share of system</th><th class="num">E-bike</th><th class="num">Members</th></tr></thead>
    <tbody>${rows.map((r) => `<tr><td>${fmt.month(r.m)}</td><td class="num">${fmt.netBikes(r.res)}</td><td class="num">${fmt.netBikes(r.aca)}</td>
    <td class="num">${fmt.int(r.trips)}</td><td class="num">${fmt.one(r.share)}%</td><td class="num">${fmt.pct(r.ebike)}%</td>
    <td class="num">${fmt.pct(r.member)}%</td></tr>`).join("")}</tbody>`);
  const quiet = d3.least(rows, (r) => r.trips), busy = d3.greatest(rows, (r) => r.trips);
  const allHold = rows.every((r) => r.res < 0 && r.aca > 0);
  d3.select("#seasons-readout").html(`${allHold ? "In every month of the academic year" : "In most months"} the residential docks lose
    bikes between 6 and 10 am on weekdays and the academic docks gain them (net bikes per weekday in the table).
    ${fmt.month(quiet.m)} is the quietest month (${fmt.int(quiet.trips)} trips at our docks vs. ${fmt.int(busy.trips)} in
    ${fmt.month(busy.m)}), but the direction is the same, and our docks are a steady
    ${fmt.one(d3.min(rows, (r) => r.share))}–${fmt.one(d3.max(rows, (r) => r.share))}% of all Bluebikes trips.`);
}

function cleaningTable(s, monthly) {
  const get = (m, label) => (s.cleaning[m].steps.find((x) => x.step.startsWith(label)) || {}).removed || 0;
  const rows = MONTHS.map((m) => {
    const st = s.cleaning[m].steps;
    const valid = st.find((x) => x.step.startsWith("Duration >=")).rows_after;
    const ride = st[st.length - 1].rows_after;
    return { m, raw: st[0].rows_after, prev: get(m, "Starts in this month"), other: get(m, "Parseable") + get(m, "Unique") + get(m, "Known") + get(m, "Positive") + get(m, "Duration >="),
      valid, long: get(m, "Duration <="), dockless: get(m, "Both stations"), ride, harvard: monthly.find((d) => d.month === m).harvard_trips };
  });
  const tot = Object.fromEntries(["raw", "prev", "other", "valid", "long", "dockless", "ride", "harvard"].map((k) => [k, d3.sum(rows, (r) => r[k])]));
  const tr = (r, cls = "") => `<tr class="${cls}"><td>${r.m === "total" ? "Academic year" : fmt.month(r.m)}</td>${["raw", "prev", "other", "valid", "long", "dockless", "ride", "harvard"]
    .map((k) => `<td class="num">${fmt.int(r[k])}</td>`).join("")}</tr>`;
  d3.select("#cleaning-table").html(`<thead><tr><th>Month</th><th class="num">Raw rows</th><th class="num">Started previous month</th>
    <th class="num">Other invalid</th><th class="num">Valid trips</th><th class="num">&gt; 60 min</th><th class="num">No station</th>
    <th class="num">Ride-time trips</th><th class="num">Harvard-area trips</th></tr></thead>
    <tbody>${rows.map((r) => tr(r)).join("")}${tr({ m: "total", ...tot }, "total")}</tbody>`);
  const sm = s.station_match;
  d3.select("#method-notes").html(`Valid trips (every bike that left or entered a dock) are used for departures, arrivals and net flow;
    the &gt; 60 min and no-station columns are removed only for ride times. “Other invalid” covers unparseable timestamps, duplicate
    IDs, unknown bike types and zero/negative durations. Weekdays are Monday–Friday. Trip files use new station IDs (e.g. M32018) but
    the station list only has pre-2023 numeric IDs, so stations are matched by exact name (${sm["exact name"]}), normalised name
    (${sm["normalised name"] || 0}) or coordinates within 75 m (${sm["nearest coords"] || 0}); ${sm.unmatched || 0} temporary or new docks
    are not in the list. All 12 Harvard stations match by exact name.`);
}

// ---------------------------------------------------------------- filters
function wireFilters() {
  d3.select("#month-select").on("change", (e) => setState({ month: e.currentTarget.value }));
  d3.selectAll("[data-day]").on("click", (e) => setState({ dayType: e.currentTarget.dataset.day }));
  d3.selectAll("[data-bike]").on("click", (e) => setState({ bike: e.currentTarget.dataset.bike }));
  d3.select("#window-select").on("change", (e) => {
    const v = e.currentTarget.value;
    if (v !== "custom") setState({ hours: v.split("-").map(Number), dragged: false });
  });
}

function syncControls(state) {
  d3.select("#month-select").property("value", state.month);
  d3.selectAll("[data-day]").classed("on", function () { return this.dataset.day === state.dayType; });
  d3.selectAll("[data-bike]").classed("on", function () { return this.dataset.bike === state.bike; });
  const sel = document.getElementById("window-select");
  const key = state.hours.join("-");
  const match = Array.from(sel.options).find((o) => o.value === key);
  const custom = sel.querySelector('option[value="custom"]');
  custom.hidden = !!match;
  custom.textContent = `${state.dragged ? "Hours you dragged" : "Story hours"}: ${fmt.window(state.hours)}`;
  sel.value = match ? key : "custom";
  d3.selectAll('[data-bind="window"]').text(fmt.window(state.hours));
  d3.selectAll('[data-bind="daytype"]').text(fmt.dayType(state.dayType));
}
