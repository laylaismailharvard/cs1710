/* Bike or shuttle (sketch A3/W3), rebuilt for the scroll story.

   Left: one trip, picked with the From / To dropdowns, drawn as three clocks (one full turn = 30
   minutes) that animate when the trip changes:
     - Bike: median Bluebike ride between the two docks (trip data; follows the month and bike filters).
     - Shuttle: average wait (light wedge, half the time between shuttles) + scheduled ride (dark wedge),
       from data/manual/shuttle_schedule.csv, for the timetable period that matches the time window.
     - Walk: an ESTIMATE, straight-line distance between the docks x 1.3 (street detours) at 5 km/h.
   Right: the five trips Harvard's shuttle actually serves, as bars, so the reader can see the pattern.
   A sentence under the clocks states the comparison with the computed numbers. */
const WALK_KMH = 5, WALK_DETOUR = 1.3;
const TRIP_ORDER = ["Quad → Yard", "Yard → Quad", "Quad → SEC", "River → SEC", "River → Yard"];
const AREA_NAME = { Quad: "the Quad", Yard: "the Yard", SEC: "the SEC in Allston", River: "the River Houses" };
const AREA_LABEL = { Quad: "Radcliffe Quad", Yard: "Harvard Yard", SEC: "SEC (Allston)", River: "River Houses" };
const DIAL = 30;

class BikeVsShuttle {
  constructor({ clocksEl, barsEl, readoutEl, sentenceEl, headingEl, whenEl, fromEl, toEl, shuttle, routes, stations }) {
    this.clocksEl = d3.select(clocksEl);
    this.barsEl = d3.select(barsEl);
    this.readoutEl = d3.select(readoutEl);
    this.sentenceEl = d3.select(sentenceEl);
    this.headingEl = d3.select(headingEl);
    this.whenEl = d3.select(whenEl);
    this.fromSel = d3.select(fromEl);
    this.toSel = d3.select(toEl);
    this.shuttle = shuttle;
    this.routes = routes;
    this.idOf = new Map(stations.map((s) => [s.short, s.station_id]));
    this.byShort = new Map(stations.map((s) => [s.short, s]));

    // each area is served by one Bluebike dock in the schedule file (e.g. Yard = Harvard Sq (Mass Ave))
    this.areaDock = new Map();
    shuttle.forEach((r) => { this.areaDock.set(r.from_area, r.bike_start_dock); this.areaDock.set(r.to_area, r.bike_end_dock); });
    const areas = ["Quad", "River", "Yard", "SEC"].filter((a) => this.areaDock.has(a));
    this.route = { from: "Quad", to: "Yard" };
    this.userPicked = false; // once the reader picks a trip, the story stops overriding it
    [[this.fromSel, "from"], [this.toSel, "to"]].forEach(([sel, key]) => {
      sel.selectAll("option").data(areas).join("option").attr("value", (d) => d).text((d) => AREA_LABEL[d]);
      sel.on("change", (e) => this.setRoute({ ...this.route, [key]: e.currentTarget.value }, true));
    });
    this.buildClocks();
    this.update(AppState);
  }

  // the shuttle timetable period that matches the start of the shared time window
  period(state) {
    const a = state.hours[0];
    return a < 16 ? "weekday daytime" : a < 20 ? "weekday evening" : "weekday night";
  }

  // estimated walking minutes between two docks (straight line x detour factor, at WALK_KMH)
  walkMinutes(fromShort, toShort) {
    const a = this.byShort.get(fromShort), b = this.byShort.get(toShort);
    if (!a || !b) return null;
    const km = d3.geoDistance([a.lng, a.lat], [b.lng, b.lat]) * 6371;
    return (km * WALK_DETOUR / WALK_KMH) * 60;
  }

  // everything we know about one trip between two areas
  tripFor(from, to, state) {
    const startDock = this.areaDock.get(from), endDock = this.areaDock.get(to);
    const served = this.shuttle.some((d) => d.from_area === from && d.to_area === to);
    const period = this.period(state);
    const row = state.dayType === "weekday" ? this.shuttle.find((d) => d.from_area === from && d.to_area === to && d.period === period) : null;
    const r = this.routes.find((d) => d.month === state.month && d.bike === state.bike
      && d.start_station_id === this.idOf.get(startDock) && d.end_station_id === this.idOf.get(endDock));
    const bike = r && r.n >= MIN_RING_N ? r : null;
    const wait = row ? row.avg_wait_min : null;
    const ride = row && row.ride_min !== null && row.ride_min !== "" ? row.ride_min : null;
    const total = wait !== null && ride !== null ? wait + ride : null;
    return { trip: `${from} → ${to}`, from, to, startDock, endDock, served, row, bike, wait, ride, total, period,
      walk: this.walkMinutes(startDock, endDock) };
  }

  rowsFor(state) {
    return TRIP_ORDER.map((t) => { const [from, to] = t.split(" → "); return this.tripFor(from, to, state); });
  }

  // numbers for the takeaways: how often the bike beats the shuttle and walking
  summary(state) {
    const rows = this.rowsFor(state).filter((d) => d.bike && d.total !== null);
    const gaps = rows.map((d) => d.total - d.bike.median);
    return { n: rows.length, bikeWins: gaps.filter((g) => g > 0).length, minGap: d3.min(gaps), maxGap: d3.max(gaps),
      walkWins: rows.filter((d) => d.walk !== null && d.walk > d.bike.median).length, rows };
  }

  setRoute(route, fromUser = false) {
    if (fromUser) this.userPicked = true;
    this.route = route;
    this.update(this.state || AppState);
  }

  update(state) {
    this.state = state;
    this.fromSel.property("value", this.route.from);
    this.toSel.property("value", this.route.to);
    const same = this.route.from === this.route.to;
    const t = same ? null : this.tripFor(this.route.from, this.route.to, state);
    this.headingEl.text(same ? "Pick two different places" : `${AREA_LABEL[this.route.from]} → ${AREA_LABEL[this.route.to]}`);
    this.whenEl.text(state.dayType === "weekday" ? `Shuttle: Harvard's ${t ? t.period.replace("weekday ", "") : ""} weekday schedule, ${fmt.window(state.hours)}`
      : "Our shuttle data covers weekdays only");
    this.drawClocks(t);
    this.sentenceEl.html(this.sentence(t, state));
    this.drawBars(state);
    this.updateReadout(state);
  }

  // ---- the three clocks (built once, then animated)
  buildClocks() {
    const svg = this.clocksEl.append("svg").attr("viewBox", "0 0 390 176").attr("width", "100%").attr("role", "img")
      .attr("aria-label", "Bike, shuttle and walking time for the selected trip, as clocks of 30 minutes");
    const r = 54;
    this.clockR = r;
    const defs = [
      { key: "bike", name: "Bike", x: 70, face: "var(--bike-face)", wedges: ["var(--bike-wedge)"] },
      { key: "shuttle", name: "Shuttle", x: 195, face: "var(--surface)", wedges: ["var(--wait-wedge)", "var(--ride-wedge)"] },
      { key: "walk", name: "Walk (est.)", x: 320, face: "var(--walk-face)", wedges: ["var(--walk-wedge)"] },
    ];
    this.clocks = {};
    defs.forEach((d) => {
      const g = svg.append("g").attr("class", `clock clock-${d.key}`).attr("transform", `translate(${d.x},${r + 6})`);
      const face = g.append("circle").attr("class", "face").attr("r", r).attr("fill", d.face).attr("stroke", "var(--ink)").attr("stroke-width", 1.5);
      const wedges = d.wedges.map((fill) => g.append("path").attr("fill", fill).datum({ s: 0, e: 0 }));
      d3.range(0, DIAL, 5).forEach((m) => {
        const a = (m / DIAL) * 2 * Math.PI, r1 = m % 15 === 0 ? r - 9 : r - 5;
        g.append("line").attr("x1", r1 * Math.sin(a)).attr("y1", -r1 * Math.cos(a)).attr("x2", r * Math.sin(a)).attr("y2", -r * Math.cos(a))
          .attr("stroke", "var(--muted)");
      });
      const hand = g.append("line").attr("class", "hand").attr("y2", -(r - 12)).attr("stroke", "var(--ink)").attr("stroke-width", 2.5)
        .attr("stroke-linecap", "round").attr("transform", "rotate(0)");
      g.append("circle").attr("r", 3).attr("fill", "var(--ink)");
      const none = g.append("text").attr("class", "lbl-2 none").attr("text-anchor", "middle").attr("dy", "0.35em").attr("y", 18).text("");
      g.append("text").attr("class", "clock-name").attr("y", r + 20).attr("text-anchor", "middle").text(d.name);
      const val = g.append("text").attr("class", "clock-val").attr("y", r + 36).attr("text-anchor", "middle");
      this.clocks[d.key] = { g, face, wedges, hand, none, val };
    });
  }

  drawClocks(t) {
    const dur = REDUCED_MOTION ? 0 : 700;
    const r = this.clockR;
    const arc = d3.arc().innerRadius(0).outerRadius(r - 3);
    const ang = (m) => (Math.min(m, DIAL) / DIAL) * 2 * Math.PI;
    const set = (key, segs, minutes, label, missing) => {
      const c = this.clocks[key];
      c.wedges.forEach((w, i) => {
        const target = segs[i] ? { s: ang(segs[i][0]), e: ang(segs[i][1]) } : { s: 0, e: 0 };
        w.transition().duration(dur).attrTween("d", function () {
          const from = this.__cur || { s: 0, e: 0 };
          const it = d3.interpolate(from, target);
          this.__cur = target;
          return (k) => { const v = it(k); return arc({ startAngle: v.s, endAngle: v.e }); };
        });
      });
      const deg = minutes === null ? 0 : (Math.min(minutes, DIAL) / DIAL) * 360;
      c.hand.transition().duration(dur).attr("opacity", minutes === null ? 0 : 1).attrTween("transform", function () {
        const from = this.__deg || 0;
        this.__deg = deg;
        const it = d3.interpolate(from, deg);
        return (k) => `rotate(${it(k)})`;
      });
      c.face.attr("stroke-dasharray", minutes === null ? "4 3" : null);
      c.none.text(minutes === null ? missing : "");
      c.val.text(label);
    };
    if (!t) { ["bike", "shuttle", "walk"].forEach((k) => set(k, [], null, "", "")); return; }
    set("bike", t.bike ? [[0, t.bike.median]] : [], t.bike ? t.bike.median : null,
      t.bike ? `${fmt.one(t.bike.median)} min` : "too few rides", "no data");
    set("shuttle", t.total !== null ? [[0, t.wait], [t.wait, t.total]] : [], t.total,
      t.total !== null ? `${t.row.ride_basis === "inferred" ? "≈" : ""}${fmt.one(t.total)} min` : (t.served ? "not in this window" : "no direct shuttle"),
      t.served ? "no service" : "no route");
    set("walk", t.walk !== null ? [[0, t.walk]] : [], t.walk, t.walk !== null ? `≈${fmt.one(t.walk)} min` : "", "no data");
  }

  // a full sentence with the computed numbers
  sentence(t, state) {
    if (!t) return "Choose a different start and destination to compare a trip.";
    const where = `From ${AREA_NAME[t.from]} to ${AREA_NAME[t.to]}`;
    const walk = t.walk !== null ? `, and walking takes roughly ${fmt.one(t.walk)} minutes (our estimate)` : "";
    if (!t.bike && t.total === null) return `${where}, there are too few Bluebike rides and no shuttle in our data to compare.`;
    if (!t.bike) return `${where}, there are too few Bluebike rides in this selection to time the bike; the shuttle takes about ${fmt.one(t.total)} minutes${walk}.`;
    const b = fmt.one(t.bike.median);
    if (t.total === null) {
      const why = state.dayType !== "weekday" ? "our shuttle data covers weekdays only"
        : t.served ? `Harvard's shuttle doesn't run this trip ${t.period.replace("weekday ", "in the ")}`
          : "Harvard's shuttle doesn't run directly between these two places";
      return `${where}, ${why}, so the choice is biking, at about ${b} minutes${walk}.`;
    }
    const s = fmt.one(t.total), parts = `${fmt.one(t.wait)} minutes of waiting plus ${t.ride} of riding`;
    const gap = Math.abs(t.total - t.bike.median);
    if (t.bike.median <= t.total) {
      return `${where}, biking is the faster option, taking about ${b} minutes compared with ${s} minutes by shuttle (${parts}), a difference of ${fmt.one(gap)} minutes${walk}.`;
    }
    return `${where}, the shuttle is the faster option, taking about ${s} minutes (${parts}) compared with ${b} minutes by bike${walk}.`;
  }

  // ---- the five scheduled trips, as bars (minutes)
  drawBars(state) {
    const rows = this.rowsFor(state);
    const W = this.barsEl.node().clientWidth || 380;
    const rowH = 54, m = { t: 22, r: 44, b: 6, l: Math.min(120, W * 0.3) };
    const H = m.t + rows.length * rowH + m.b;
    const max = Math.max(DIAL, d3.max(rows, (d) => Math.max(d.bike ? d.bike.median : 0, d.total || 0, d.walk || 0)));
    const x = d3.scaleLinear().domain([0, max]).range([m.l, W - m.r]);
    const svg = this.barsEl.selectAll("svg").data([0]).join("svg").attr("width", "100%").attr("viewBox", `0 0 ${W} ${H}`).attr("height", H);
    svg.selectAll("g.axis").data([0]).join("g").attr("class", "axis").attr("transform", `translate(0,${m.t - 6})`)
      .call(d3.axisTop(x).ticks(4).tickSize(0).tickFormat((v) => `${v}`)).call((a) => a.select(".domain").remove());
    svg.selectAll("g.grid").data([0]).join("g").attr("class", "grid").attr("transform", `translate(0,${m.t})`)
      .call(d3.axisBottom(x).ticks(4).tickSize(rows.length * rowH).tickFormat("")).lower();
    const sel = `${this.route.from} → ${this.route.to}`;
    const row = svg.selectAll("g.trip-row").data(rows, (d) => d.trip).join((enter) => {
      const g = enter.append("g").attr("class", "trip-row").style("cursor", "pointer");
      g.append("rect").attr("class", "row-hit").attr("rx", 6);
      g.append("text").attr("class", "lbl trip-lbl").attr("dy", "0.35em");
      ["bike", "wait", "ride", "walk"].forEach((k) => g.append("rect").attr("class", `bar bar-${k}`).attr("height", 9).attr("rx", 2));
      g.append("text").attr("class", "val v-bike").attr("dy", "0.35em");
      g.append("text").attr("class", "val v-shuttle").attr("dy", "0.35em");
      g.append("text").attr("class", "val v-walk").attr("dy", "0.35em");
      return g;
    }).attr("transform", (d, i) => `translate(0,${m.t + i * rowH + rowH / 2})`).style("--i", (d, i) => i)
      .classed("sel", (d) => d.trip === sel);
    row.select(".row-hit").attr("x", 0).attr("y", -rowH / 2 + 2).attr("width", W).attr("height", rowH - 4);
    row.select(".trip-lbl").attr("x", 6).text((d) => d.trip);
    const dur = REDUCED_MOTION ? 0 : 600;
    const bar = (cls, y, a, b) => row.select(cls).attr("y", y - 4.5).attr("x", (d) => x(a(d) || 0))
      .transition().duration(dur).attr("width", (d) => Math.max(0, x(b(d) || 0) - x(a(d) || 0)));
    bar(".bar-bike", -12, () => 0, (d) => d.bike && d.bike.median);
    bar(".bar-wait", 0, () => 0, (d) => d.wait);
    bar(".bar-ride", 0, (d) => d.wait, (d) => d.total);
    bar(".bar-walk", 12, () => 0, (d) => d.walk);
    const val = (cls, y, v) => row.select(cls).attr("y", y).attr("x", (d) => x(v(d) || 0) + 4).text((d) => (v(d) ? fmt.one(v(d)) : "–"));
    val(".v-bike", -12, (d) => d.bike && d.bike.median);
    val(".v-shuttle", 0, (d) => d.total);
    val(".v-walk", 12, (d) => d.walk);
    row.on("click", (e, d) => this.setRoute({ from: d.from, to: d.to }, true))
      .on("mouseenter", (e, d) => Tooltip.show(e, this.tip(d, state))).on("mousemove", (e) => Tooltip.move(e)).on("mouseleave", () => Tooltip.hide());
  }

  tip(d, state) {
    const rows = [];
    if (d.bike) rows.push(["Bike, median", `${fmt.minutes(d.bike.median)} (${fmt.int(d.bike.n)} rides)`, "var(--bike-wedge)"],
      ["  docks", `${compactName({ short: d.startDock })} → ${compactName({ short: d.endDock })}`]);
    if (d.row) {
      rows.push(["Shuttle route", d.row.route], ["  stops", `${d.row.board_stop} → ${d.row.alight_stop}`],
        ["  every", `${d.row.minutes_between_shuttles} min (avg. wait ${fmt.one(d.wait)})`, "var(--wait-wedge)"],
        ["  ride", d.ride !== null ? `${d.ride} min${d.row.ride_basis === "inferred" ? " (inferred)" : ""}` : "not in timetable", "var(--ride-wedge)"]);
    }
    if (d.walk !== null) rows.push(["Walk, estimated", `${fmt.minutes(d.walk)}`, "var(--walk-wedge)"]);
    return `<div class="tt-title">${d.trip}</div>
      <div class="tt-sub">Bike: ${fmt.month(state.month)}, ${fmt.bike(state.bike)}. Shuttle: ${d.period} schedule. Click to compare.</div>
      ${Tooltip.table(rows)}${d.row && d.row.ride_note ? `<div class="tt-sub" style="margin-top:.3rem">${d.row.ride_note}</div>` : ""}`;
  }

  updateReadout(state) {
    if (state.dayType !== "weekday") {
      this.readoutEl.html("Our shuttle data covers weekday schedules only. Switch to <strong>Weekday</strong> to compare.");
      return;
    }
    const s = this.summary(state);
    if (!s.n) { this.readoutEl.html(`No trip has both bike and shuttle times for ${fmt.window(state.hours)}.`); return; }
    const gapText = s.bikeWins === s.n ? ` by ${fmt.one(s.minGap)}–${fmt.one(s.maxGap)} minutes` : "";
    this.readoutEl.html(`<strong>Takeaway:</strong> ${fmt.window(state.hours)} on weekdays, the bike beats the shuttle on
      <strong>${s.bikeWins} of ${s.n}</strong> trips${gapText}, mostly because there's no wait.`);
  }
}
