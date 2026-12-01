/* Visualization B - Plan a ride (sketch A5/W2; Milestone 7 rising insights C and D).
   One route (start -> destination) drives three parts that always agree:
     1. Route overview: median ride time, rides, and whether each dock usually fills or drains.
     2. Rings: the start dock at the center; every other Harvard dock in its true compass
        direction at its median ride time (rings at 5, 10, 15 min, square-root spacing, thicker
        when closer, as in sketch A5). Dot color = historical net flow in the hour window.
     3. Classic vs. e-bike: medians on the same routes from the start dock.
   "Filling"/"draining" are historical averages from trip records, not live dock counts. */
const MIN_RING_N = 5;      // rides needed to place a destination on the rings
const MIN_COMPARE_N = 10;  // rides needed on each bike type to compare classic vs electric
const MIN_ROUTE_KM = 0.3;

class RideRings {
  constructor({ ringEl, compareEl, overviewEl, originEl, destEl, stations, routes, hourly, maxH = 500 }) {
    this.maxH = maxH;
    this.ringEl = d3.select(ringEl);
    this.compareEl = d3.select(compareEl);
    this.overviewEl = d3.select(overviewEl);
    this.originSel = d3.select(originEl);
    this.destSel = d3.select(destEl);
    this.stations = stations;
    this.byId = new Map(stations.map((s) => [s.station_id, s]));
    this.routes = routes;
    this.hourly = hourly;

    const sorted = stations.slice().sort((a, b) => d3.ascending(a.short, b.short));
    [this.originSel, this.destSel].forEach((sel) => sel.selectAll("option").data(sorted).join("option")
      .attr("value", (d) => d.station_id).text((d) => d.short));
    this.originSel.on("change", (e) => setState({ origin: e.currentTarget.value }));
    this.destSel.on("change", (e) => setState({ dest: e.currentTarget.value }));

    this.svg = this.ringEl.append("svg").attr("role", "img")
      .attr("aria-label", "Median ride time from the start station to every other Harvard station");
    this.note = this.ringEl.append("p").attr("class", "small ring-note");
    this.cSvg = this.compareEl.append("svg").attr("role", "img")
      .attr("aria-label", "Classic vs electric median ride time from the start station");
    this.cNote = this.compareEl.append("p").attr("class", "small cmp-note");
    this.resize();
  }

  resize() { this.update(AppState, false); }

  // historical net bikes per hour at each dock, averaged over the window (all bike types: a dock holds both)
  flowPerHour(state) {
    const sel = this.hourly.filter((d) => d.month === state.month && d.day_type === state.dayType
      && d.bike === "all" && inWindow(d.hour, state.hours));
    const hours = state.hours[1] - state.hours[0];
    return d3.rollup(sel, (v) => ({
      net: d3.sum(v, (d) => d.arrivals - d.departures) / v[0].n_days / hours,
      out: d3.sum(v, (d) => d.departures) / v[0].n_days / hours,
      in: d3.sum(v, (d) => d.arrivals) / v[0].n_days / hours,
    }), (d) => d.station_id);
  }

  // every destination from the start dock, with its routes and historical flow
  destinations(state, flow) {
    const sel = this.routes.filter((r) => r.month === state.month && r.start_station_id === state.origin);
    const byEnd = d3.group(sel, (r) => r.end_station_id);
    const pick = (list, bike) => (list || []).find((r) => r.bike === bike);
    return this.stations.filter((s) => s.station_id !== state.origin).map((s) => {
      const list = byEnd.get(s.station_id);
      return { s, r: pick(list, state.bike), all: pick(list, "all"), cls: pick(list, "classic_bike"),
        ele: pick(list, "electric_bike"), flow: flow.get(s.station_id) || { net: 0, out: 0, in: 0 } };
    });
  }

  update(state) {
    if (!state.origin) return;
    const origin = this.byId.get(state.origin);
    const flow = this.flowPerHour(state);
    const dests = this.destinations(state, flow);
    const placed = dests.filter((d) => d.r && d.r.n >= MIN_RING_N);

    // keep the destination valid: never the start dock; default to the most-ridden route
    if (!state.dest || state.dest === state.origin || !this.byId.has(state.dest)) {
      const top = placed.slice().sort((a, b) => b.r.n - a.r.n)[0] || dests[0];
      state.dest = top.s.station_id;
    }
    this.originSel.property("value", state.origin);
    this.destSel.property("value", state.dest);
    this.destSel.selectAll("option").property("disabled", (d) => d.station_id === state.origin);

    const oFlow = flow.get(state.origin) || { net: 0, out: 0, in: 0 };
    const sel = dests.find((d) => d.s.station_id === state.dest);
    this.drawOverview(origin, sel, oFlow, state);
    this.drawRings(origin, placed, dests, oFlow, state);
    this.drawCompare(origin, dests, state);
    this.takeaway(origin, placed, sel, state);
  }

  // one-line takeaway above the chart
  takeaway(origin, placed, d, state) {
    const near = placed.filter((p) => p.r.median <= 10).length;
    const dc = flowClass(d.flow.net);
    const word = { filling: "usually filling up (free docks get scarce)", draining: "usually draining (easy to dock)", balanced: "about balanced" }[dc];
    d3.select("#tk-plan").html(`<strong>Takeaway:</strong> from ${origin.short}, ${near} of ${this.stations.length - 1} Harvard docks are
      under 10 minutes by bike; ${d.s.short} is ${word} from ${fmt.window(state.hours)}.`);
  }

  // ---- 1. route overview (sits above the charts)
  drawOverview(origin, d, oFlow, state) {
    const oc = flowClass(oFlow.net), dc = flowClass(d.flow.net);
    const ok = d.r && d.r.n >= MIN_RING_N;
    const word = { filling: "usually filling", draining: "usually draining", balanced: "about balanced" };
    const startMeaning = { draining: "bikes get scarcer", filling: "bikes pile up", balanced: "steady" }[oc];
    const endMeaning = { filling: "free docks get scarcer", draining: "free docks open up", balanced: "steady" }[dc];
    const both = d.cls && d.ele && d.cls.n >= MIN_COMPARE_N && d.ele.n >= MIN_COMPARE_N
      ? `classic ${fmt.one(d.cls.median)} · e-bike ${fmt.one(d.ele.median)} min` : "too few rides to compare bike types";
    this.overviewEl.html(`
      <div class="ro-title">${origin.short} → ${d.s.short}</div>
      <div class="ro-grid">
        <div><span class="ro-k">Median ride (${fmt.bike(state.bike)})</span>
          ${ok ? `<b>${fmt.minutes(d.r.median)}</b> · ${fmt.int(d.r.n)} rides · ${fmt.one(d.r.distance_km)} km` : `Fewer than ${MIN_RING_N} rides in ${fmt.month(state.month)}`}
          <div class="small">${both}</div></div>
        <div><span class="ro-k">Start dock, ${fmt.window(state.hours)}</span><b class="${oc}">${word[oc]}</b>
          <div class="small">${startMeaning} (${fmt.signed(oFlow.net)} bikes/hr)</div></div>
        <div><span class="ro-k">Destination, ${fmt.window(state.hours)}</span><b class="${dc}">${word[dc]}</b>
          <div class="small">${endMeaning} (${fmt.signed(d.flow.net)} bikes/hr)</div></div>
      </div>`);
  }

  // ---- 2. rings
  drawRings(origin, placed, dests, oFlow, state) {
    const W = this.ringEl.node().clientWidth || 520;
    // rings in the middle, label columns on both sides; on narrow screens all labels go right
    const narrow = W < 560;
    // in the sticky story stage the rings fill the height they are given
    const room = this.ringEl.node().clientHeight;
    const Hs = room > 220 ? Math.min(room, Math.max(300, W)) : Math.max(300, Math.min(this.maxH, W));
    const R = Math.max(narrow ? 58 : 70, narrow ? Math.min(Hs / 2 - 46, (W - 240) / 2) : Math.min(Hs / 2 - 40, W / 2 - 165));
    const cx = narrow ? R + 24 : W / 2, cy = Hs / 2 + 6;
    this.svg.attr("viewBox", `0 0 ${W} ${Hs}`).attr("height", Hs).attr("width", W);
    this.svg.selectAll("*").remove();
    const g = this.svg.append("g").attr("transform", `translate(${cx},${cy})`);

    const maxMed = Math.max(15, d3.max(placed, (d) => d.r.median) || 15);
    const rs = d3.scaleSqrt().domain([0, maxMed]).range([0, R]);
    const rings = [5, 10, 15, 20, 25, 30].filter((m) => m <= maxMed + 0.01);
    g.selectAll("circle.ring").data(rings).join("circle").attr("class", "ring").attr("r", (m) => rs(m))
      .attr("fill", "none").attr("stroke", "var(--axis)").attr("stroke-width", (m, i) => Math.max(0.75, 3 - i));
    g.selectAll("text.ringlbl").data(rings).join("text").attr("class", "lbl-2").attr("x", 0)
      .attr("y", (m) => -rs(m) - 3).attr("text-anchor", "middle").text((m) => `${m} min`);
    g.append("text").attr("class", "lbl-2").attr("x", 0).attr("y", -R - 22).attr("text-anchor", "middle").text("N ↑");

    // true compass bearing (0 = north, clockwise); a small force layout only separates dots that
    // would overlap, and forceRadial keeps each dot on its ride-time circle
    const bearing = (s) => Math.atan2((s.lng - origin.lng) * Math.cos((origin.lat * Math.PI) / 180), s.lat - origin.lat);
    placed.forEach((d) => {
      d.rad = rs(d.r.median);
      const a = bearing(d.s);
      d.tx = d.rad * Math.sin(a); d.ty = -d.rad * Math.cos(a);
      d.x = d.tx; d.y = d.ty;
    });
    const sim = d3.forceSimulation(placed).stop()
      .force("x", d3.forceX((d) => d.tx).strength(0.2))
      .force("y", d3.forceY((d) => d.ty).strength(0.2))
      .force("collide", d3.forceCollide(10).strength(1))
      .force("r", d3.forceRadial((d) => d.rad, 0, 0).strength(1));
    for (let i = 0; i < 400; i++) sim.tick();
    placed.forEach((d) => { d.ang = Math.atan2(d.x, -d.y); });
    const xy = (d) => [d.rad * Math.sin(d.ang), -d.rad * Math.cos(d.ang)];
    const isSel = (d) => d.s.station_id === state.dest;

    // the selected route as a line from the start dock
    const selD = placed.find(isSel);
    if (selD) g.append("line").attr("class", "route-line").attr("x1", 0).attr("y1", 0).attr("x2", xy(selD)[0]).attr("y2", xy(selD)[1])
      .attr("stroke", "var(--crimson)").attr("stroke-width", 2).attr("stroke-linecap", "round");

    // labels in a column on each side, stacked without overlap, joined to their dot by a leader line
    const gap = 15, colX = R + 22;
    ["right", "left"].forEach((side) => {
      const list = placed.filter((d) => (narrow ? side === "right" : side === "right" ? Math.sin(d.ang) >= 0 : Math.sin(d.ang) < 0))
        .sort((a, b) => xy(a)[1] - xy(b)[1]);
      let y = -Infinity;
      list.forEach((d) => { d.ly = Math.max(xy(d)[1], y + gap); y = d.ly; });
      const over = y - (Hs / 2 - 16);
      if (over > 0) list.forEach((d) => { d.ly -= over; });
      for (let i = list.length - 2; i >= 0; i--) list[i].ly = Math.min(list[i].ly, list[i + 1].ly - gap);
      if (list.length && list[0].ly < -Hs / 2 + 30) list.forEach((d, i) => { d.ly = -Hs / 2 + 30 + i * gap; });
      list.forEach((d) => { d.lx = side === "right" ? colX : -colX; d.side = side; });
    });
    g.append("g").attr("class", "dest-leaders").selectAll("path").data(placed).join("path").attr("fill", "none")
      .attr("stroke", "var(--axis)").attr("stroke-width", 1)
      .attr("d", (d) => { const [x, y] = xy(d); const e = d.side === "right" ? d.lx - 4 : d.lx + 4; return `M${x},${y}L${(x + e) / 2 + (d.side === "right" ? 6 : -6)},${d.ly}L${e},${d.ly}`; });
    const lab = g.append("g").attr("class", "dest-labels").selectAll("text").data(placed).join("text").attr("class", "lbl").style("font-size", narrow ? "10px" : "11px")
      .attr("font-weight", (d) => (isSel(d) ? 700 : null)).style("cursor", "pointer")
      .attr("x", (d) => d.lx).attr("y", (d) => d.ly).attr("dy", "0.35em")
      .attr("text-anchor", (d) => (d.side === "right" ? "start" : "end"));
    lab.append("tspan").text((d) => `${compactName(d.s)} `);
    lab.append("tspan").attr("class", "lbl-2").style("font-size", narrow ? "10px" : null)
      .text((d) => (narrow ? fmt.one(d.r.median) : `${fmt.one(d.r.median)} min`));

    const node = g.append("g").attr("class", "dest-nodes").selectAll("g.dest").data(placed).join("g").attr("class", "dest").style("cursor", "pointer")
      .attr("transform", (d) => `translate(${xy(d)})`);
    node.append("circle").attr("r", 14).attr("fill", "transparent");
    node.filter(isSel).append("circle").attr("r", 11).attr("fill", "none").attr("stroke", "var(--crimson)").attr("stroke-width", 2.5);
    node.append("circle").attr("r", 7).attr("fill", (d) => FLOW_COLOR[flowClass(d.flow.net)])
      .attr("stroke", "var(--surface)").attr("stroke-width", 2);

    // start dock
    g.append("circle").attr("r", 9).attr("fill", FLOW_COLOR[flowClass(oFlow.net)]).attr("stroke", "var(--ink)").attr("stroke-width", 2.5);
    g.append("text").attr("class", "lbl").attr("y", -16).attr("text-anchor", "middle").attr("font-weight", 650)
      .style("font-size", "11.5px").text(`${compactName(origin)} (start)`);

    const choose = (event, d) => setState({ dest: d.s.station_id });
    // hovering a dock highlights it and its label and grays out the rest
    const leaders = g.selectAll("path").filter((p) => p && p.s);
    const dimOthers = (d) => [node, lab, leaders].forEach((sel) => sel.classed("dim", (x) => d && x !== d));
    [node, lab].forEach((s) => s
      .on("mouseenter", (event, d) => { dimOthers(d); Tooltip.show(event, this.tip(origin, d, state)); })
      .on("mousemove", (event) => Tooltip.move(event))
      .on("mouseleave", () => { dimOthers(null); Tooltip.hide(); })
      .on("click", choose));

    const missing = dests.filter((d) => !(d.r && d.r.n >= MIN_RING_N));
    this.note.text(missing.length
      ? `Not on the rings (fewer than ${MIN_RING_N} ${{ all: "", classic_bike: "classic ", electric_bike: "e-bike " }[state.bike]}rides): ${missing.map((d) => compactName(d.s)).join(", ")}.`
      : "");
  }

  tip(origin, d, state) {
    const dc = flowClass(d.flow.net);
    const word = { filling: "usually filling", draining: "usually draining", balanced: "about balanced" }[dc];
    return `<div class="tt-title">${compactName(origin)} → ${compactName(d.s)}</div>
      ${Tooltip.table([
        [`Median ride (${fmt.bike(state.bike)})`, fmt.minutes(d.r.median)],
        ["Rides behind it", fmt.int(d.r.n)],
        [`Destination, ${fmt.window(state.hours)}`, word, FLOW_COLOR[dc]],
      ])}<div class="tt-sub" style="margin-top:.3rem">Click to choose this destination</div>`;
  }

  // ---- 3. classic vs electric on the same routes from the start dock
  drawCompare(origin, dests, state) {
    const rows = dests.filter((d) => d.cls && d.ele && d.cls.n >= MIN_COMPARE_N && d.ele.n >= MIN_COMPARE_N && d.cls.distance_km >= MIN_ROUTE_KM)
      .map((d) => ({ ...d, saving: d.cls.median - d.ele.median })).sort((a, b) => d3.ascending(a.cls.distance_km, b.cls.distance_km));
    const W = this.compareEl.node().clientWidth || 360;
    const tight = W < 380;
    const rowH = 30, m = { t: tight ? 34 : 26, r: tight ? 58 : 76, b: 10, l: Math.min(150, W * (tight ? 0.42 : 0.36)) };
    const H = m.t + rows.length * rowH + m.b;
    const svg = this.cSvg;
    svg.selectAll("*").remove();
    if (!rows.length) {
      svg.attr("height", 0).attr("viewBox", null);
      this.cNote.text(`No route from ${origin.short} has at least ${MIN_COMPARE_N} rides on each bike type in ${fmt.month(state.month)}. Try “Whole academic year”.`);
      return;
    }
    const selNote = rows.some((d) => d.s.station_id === state.dest) ? "" : " Your destination has too few rides on one bike type to compare.";
    this.cNote.text(selNote.trim());
    svg.attr("viewBox", `0 0 ${W} ${H}`).attr("height", H);
    const x = d3.scaleLinear().domain([0, d3.max(rows, (d) => Math.max(d.cls.median, d.ele.median))]).nice().range([m.l, W - m.r]);
    svg.append("g").attr("class", "grid").attr("transform", `translate(0,${m.t})`)
      .call(d3.axisBottom(x).ticks(4).tickSize(rows.length * rowH).tickFormat(""));
    svg.append("g").attr("class", "axis").attr("transform", `translate(0,${m.t - 4})`)
      .call(d3.axisTop(x).ticks(tight ? 2 : 4).tickSize(0)).call((a) => a.select(".domain").remove());
    // the "e-bike saves" column is the answer, so it gets its own tinted band and bold header
    svg.append("rect").attr("class", "save-band").attr("x", W - m.r - 6).attr("y", m.t - 24)
      .attr("width", m.r + 4).attr("height", rows.length * rowH + 26).attr("rx", 6);
    const head = svg.append("text").attr("class", "save-head").attr("x", W - 6).attr("y", 10).attr("text-anchor", "end");
    if (tight) { head.append("tspan").text("e-bike"); head.append("tspan").attr("x", W - 6).attr("dy", "1.1em").text("saves"); }
    else head.text("e-bike saves");
    svg.append("text").attr("class", "axis-title").attr("x", tight ? 4 : m.l).attr("y", 10).text("median minutes");
    const row = svg.selectAll("g.row").data(rows).join("g").attr("class", "row").style("cursor", "pointer")
      .classed("sel", (d) => d.s.station_id === state.dest)
      .attr("transform", (d, i) => `translate(0,${m.t + i * rowH + rowH / 2})`);
    row.append("rect").attr("class", "row-hit").attr("x", 0).attr("y", -rowH / 2).attr("width", W).attr("height", rowH).attr("rx", 6);
    row.append("text").attr("class", "lbl").style("font-size", "11px").attr("x", m.l - 8).attr("dy", "0.35em")
      .attr("font-weight", (d) => (d.s.station_id === state.dest ? 700 : null))
      .attr("text-anchor", "end").text((d) => `→ ${compactName(d.s)}`);
    row.append("line").attr("x1", (d) => x(d.cls.median)).attr("x2", (d) => x(d.ele.median)).attr("stroke", "#9d9b93").attr("stroke-width", 1.5);
    row.append("circle").attr("cx", (d) => x(d.cls.median)).attr("r", 5.5).attr("fill", "var(--classic)").attr("stroke", "var(--surface)").attr("stroke-width", 2);
    row.append("circle").attr("cx", (d) => x(d.ele.median)).attr("r", 5.5).attr("fill", "var(--electric)").attr("stroke", "var(--surface)").attr("stroke-width", 2);
    row.append("text").attr("class", "val save").attr("x", W - 8).attr("dy", "0.35em").attr("text-anchor", "end")
      .text((d) => (d.saving >= 0 ? `${fmt.one(d.saving)} min` : `${fmt.one(-d.saving)} slower`));
    row.on("mouseenter", (event, d) => Tooltip.show(event, `<div class="tt-title">${compactName(origin)} → ${compactName(d.s)}</div>
        ${Tooltip.table([["Classic median", `${fmt.minutes(d.cls.median)} (${fmt.int(d.cls.n)} rides)`, "var(--classic)"],
          ["E-bike median", `${fmt.minutes(d.ele.median)} (${fmt.int(d.ele.n)} rides)`, "var(--electric)"]])}
        <div class="tt-sub" style="margin-top:.3rem">Click to choose this destination</div>`))
      .on("mousemove", (event) => Tooltip.move(event)).on("mouseleave", () => Tooltip.hide())
      .on("click", (event, d) => setState({ dest: d.s.station_id }));
  }
}
