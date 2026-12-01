/* Station Pulse Glyph (sketch W1) - our novel view.
   One glyph per station: a 24-hour clock with midnight at the top, 6 am at the right, noon at
   the bottom. For each hour, a blue wedge grows OUTWARD from the ring for bikes arriving and an
   orange wedge grows INWARD for bikes leaving, so a dock that empties out looks hollowed out.
   The center shows net change per day in the shared time window (whole bikes), colored on the shared
   continuous orange-gray-blue scale (netColorScale): gray = about even, deeper color = bigger
   imbalance relative to the other docks. Hours outside the window fade.
   All 12 glyphs share one square-root scale, so they can be compared directly. */
const ZONE_ORDER = ["River", "Quad", "Yard & Square", "SEC & Allston"];

class PulseGlyphs {
  constructor({ gridEl, keyEls, stations, hourly }) {
    this.grid = d3.select(gridEl);
    this.featureLevel = 4; // how many walkthrough labels the Radcliffe Quad glyph shows (the story steps raise it)
    this.stations = stations.slice().sort((a, b) =>
      d3.ascending(ZONE_ORDER.indexOf(a.zone), ZONE_ORDER.indexOf(b.zone)) || d3.ascending(a.short, b.short));
    this.hourly = hourly;
    this.size = 150;
    this.r0 = 44;       // ring where wedges start
    this.rCore = 17;    // center disc
    this.maxLen = this.r0 - this.rCore - 3;
    this.arc = d3.arc();
    // the "How to read" key is drawn twice: large on its own (story step 1) and beside the grid of 12
    keyEls.forEach((el, i) => { const note = this.drawKey(d3.select(el)); if (i === keyEls.length - 1) this.keyNote = note; });
    this.cells = this.grid.selectAll(".glyph-cell").data(this.stations, (d) => d.station_id).join("button")
      .attr("class", "glyph-cell").attr("type", "button")
      .attr("aria-label", (d) => `${d.short}: click to make this the start station, double-click to compare weekday and weekend`)
      // click = make this the start dock; a second click on the same dock within 400 ms (double-click or
      // double-tap) opens the weekday vs. weekend view. Detected by hand because the first click redraws
      // the glyph, which stops the browser's own dblclick event from firing.
      .on("click", (event, d) => {
        const now = Date.now(), last = this.lastClick;
        this.lastClick = { id: d.station_id, t: now };
        if (last && last.id === d.station_id && now - last.t < 400) {
          this.lastClick = null;
          setState({ origin: d.station_id });
          d3.select("#viz-glyph").classed("mode-pair", true);
          return;
        }
        setState({ origin: d.station_id });
      });
    // reveal order for the grid: Radcliffe Quad first (it just had the spotlight), then the others
    const quadId = (stations.find((s) => s.short === "Radcliffe Quad") || stations[0]).station_id;
    const order = [quadId, ...this.stations.map((s) => s.station_id).filter((id) => id !== quadId)];
    this.cells.style("--i", (d) => order.indexOf(d.station_id));
    this.cells.append("svg").attr("viewBox", `0 0 ${this.size} ${this.size}`).attr("width", "100%")
      .attr("role", "img").attr("aria-label", (d) => `Pulse glyph for ${d.short}`);
    this.cells.append("span").attr("class", "gname").text((d) => d.short);
    this.feature = d3.select("#glyph-feature").append("svg").attr("class", "glyph-feature")
      .attr("viewBox", `-205 -6 ${this.size + 410} ${this.size + 12}`).attr("width", "100%")
      .attr("role", "img").attr("aria-label", "Radcliffe Quad pulse glyph with labels");
    this.featureId = (stations.find((s) => s.short === "Radcliffe Quad") || stations[0]).station_id;
    // weekday vs. weekend for the start dock, side by side
    this.pair = d3.select("#weekpair").selectAll(".pair-cell").data(["weekday", "weekend"]).join("div").attr("class", "pair-cell");
    this.pair.append("svg").attr("viewBox", `0 0 ${this.size} ${this.size}`).attr("width", "100%").attr("role", "img")
      .attr("aria-label", (d) => `${d} pulse glyph for the start dock`);
    this.pair.append("span").attr("class", "gname").text((d) => (d === "weekday" ? "Average weekday" : "Average weekend day"));
    this.cells.append("span").attr("class", "gzone").text((d) => `${d.zone}${d.role === "residential" ? " · residential" : ""}`);
    this.update(AppState);
  }

  // per-station hourly rows for the current filters, as bikes per day
  dataFor(state) {
    const sel = this.hourly.filter((d) => d.month === state.month && d.day_type === state.dayType && d.bike === state.bike);
    const rows = sel.map((d) => ({ station_id: d.station_id, hour: d.hour, n_days: d.n_days,
      arrTotal: d.arrivals, depTotal: d.departures, arr: d.arrivals / d.n_days, dep: d.departures / d.n_days }));
    return d3.group(rows, (d) => d.station_id);
  }

  drawGlyph(svg, rows, state, len, station) {
    const c = this.size / 2;
    svg.selectAll("*").remove();
    const g = svg.append("g").attr("transform", `translate(${c},${c})`);
    const a = (h) => (h / 24) * 2 * Math.PI;   // d3.arc: 0 = 12 o'clock, clockwise
    const pad = 0.025;

    // clock guides: the ring, the outer limit, and ticks at 12 am, 6 am, noon, 6 pm
    g.append("circle").attr("r", this.r0).attr("fill", "none").attr("stroke", "var(--axis)");
    g.append("circle").attr("r", this.r0 + this.maxLen).attr("fill", "none").attr("stroke", "var(--grid)");
    [0, 6, 12, 18].forEach((h) => {
      const ang = a(h), r1 = this.r0 + this.maxLen + 2, r2 = r1 + 5;
      g.append("line").attr("x1", Math.sin(ang) * r1).attr("y1", -Math.cos(ang) * r1)
        .attr("x2", Math.sin(ang) * r2).attr("y2", -Math.cos(ang) * r2).attr("stroke", "var(--muted)");
    });

    const byHour = new Map(rows.map((d) => [d.hour, d]));
    const hours = d3.range(24).map((h) => byHour.get(h) || { hour: h, arr: 0, dep: 0 });
    const on = (h) => inWindow(h, state.hours);
    const wedge = (h, rIn, rOut) => this.arc({ innerRadius: rIn, outerRadius: rOut, startAngle: a(h) + pad, endAngle: a(h + 1) - pad });

    const hg = g.selectAll("g.hour").data(hours).join("g").attr("class", "hour")
      .attr("opacity", (d) => (on(d.hour) ? 1 : 0.22));
    hg.append("path").attr("fill", "var(--arr)").attr("d", (d) => wedge(d.hour, this.r0 + 1, this.r0 + 1 + len(d.arr)));
    hg.append("path").attr("fill", "var(--dep)").attr("d", (d) => wedge(d.hour, this.r0 - 1 - len(d.dep), this.r0 - 1));
    // invisible wedge over the whole hour, so hovering anywhere in it shows the numbers
    hg.append("path").attr("fill", "transparent").attr("d", (d) => wedge(d.hour, this.rCore, this.r0 + this.maxLen + 2));

    const winHours = state.hours[1] - state.hours[0];
    // same arithmetic as the drain chart (totals first, divide once) so both show identical rounded values
    const inWin = hours.filter((d) => on(d.hour));
    const days = rows[0] ? rows[0].n_days : 1;
    const net = (d3.sum(inWin, (d) => d.arrTotal || 0) - d3.sum(inWin, (d) => d.depTotal || 0)) / days;
    const fill = (this.netColor || netColorScale(Math.abs(net)))(net);
    g.append("circle").attr("r", this.rCore).attr("fill", fill);
    g.append("text").attr("text-anchor", "middle").attr("dy", "0.35em").attr("font-size", 10.5).attr("font-weight", 650)
      .attr("fill", inkOn(fill)).text(fmt.netBikes(net));

    const nDays = rows[0] ? rows[0].n_days : 0;
    hg.on("mouseenter", (event, d) => Tooltip.show(event, `<div class="tt-title">${station.short} · ${fmt.hour(d.hour)}–${fmt.hour(d.hour + 1)}</div>
        <div class="tt-sub">average ${fmt.dayType(state.dayType)}, ${fmt.month(state.month)} (${nDays} days)</div>
        ${Tooltip.table([["Bikes arriving / day", fmt.bikes(d.arr), "var(--arr)"],
                         ["Bikes leaving / day", fmt.bikes(d.dep), "var(--dep)"],
                         ["Net change / day", fmt.netBikes(d.arr - d.dep)]])}`))
      .on("mousemove", (event) => Tooltip.move(event)).on("mouseleave", () => Tooltip.hide());
  }

  update(state) {
    const groups = this.dataFor(state);
    const max = d3.max(Array.from(groups.values()).flat(), (d) => Math.max(d.arr, d.dep)) || 1;
    // one shared square-root scale, so every glyph is comparable
    const len = d3.scaleSqrt().domain([0, max]).range([0, this.maxLen]);
    // one color scale for all 12 centers: full color = the most unbalanced dock in this selection
    this.netColor = netColorScale(d3.max(this.stationNets(groups, state), (d) => Math.abs(d.net)));
    this.keyLegends.forEach((el) => netLegend(el, this.netColor, { label: "Center color:", compact: true }));
    this.cells.classed("faded", (d) => !!(state.focus && !state.focus.includes(d.station_id)));
    this.cells.select("svg").each((d, i, nodes) => this.drawGlyph(d3.select(nodes[i]), groups.get(d.station_id) || [], state, len, d));
    const feat = this.stations.find((s) => s.station_id === this.featureId);
    this.drawFeature(groups.get(this.featureId) || [], state, len, feat);
    this.gridTakeaway(groups, state);
    this.drawPair(state);
    if (this.keyNote) this.keyNote.html(`Longest wedge: <strong>${fmt.bikes(max)}</strong> bikes in one hour (average ${fmt.dayType(state.dayType)}).
      All 12 glyphs use this scale.`);
  }

  // the start dock on an average weekday vs. an average weekend day, on one shared scale
  drawPair(state) {
    const id = state.origin || this.featureId;
    const st = this.stations.find((s) => s.station_id === id);
    const rows = { weekday: this.dataFor({ ...state, dayType: "weekday" }).get(id) || [],
      weekend: this.dataFor({ ...state, dayType: "weekend" }).get(id) || [] };
    const max = d3.max([...rows.weekday, ...rows.weekend], (d) => Math.max(d.arr, d.dep)) || 1;
    const len = d3.scaleSqrt().domain([0, max]).range([0, this.maxLen]);
    this.pair.select("svg").each((d, i, n) => this.drawGlyph(d3.select(n[i]), rows[d], { ...state, dayType: d }, len, st));
    d3.select("#weekpair-name").text(st.short);
    const net = (r) => {
      const w = r.filter((d) => inWindow(d.hour, state.hours));
      return w.length ? (d3.sum(w, (d) => d.arrTotal) - d3.sum(w, (d) => d.depTotal)) / w[0].n_days : 0;
    };
    const total = (r) => d3.sum(r, (d) => d.arr + d.dep);
    const wd = net(rows.weekday), we = net(rows.weekend);
    const verb = (v) => (Math.abs(v) < 0.5 ? "stays about even" : v < 0 ? `loses ${fmt.bikes(-v)} bike${Math.round(-v) === 1 ? "" : "s"}`
      : `gains ${fmt.bikes(v)} bike${Math.round(v) === 1 ? "" : "s"}`);
    const busier = total(rows.weekday) >= total(rows.weekend) ? "weekdays" : "weekends";
    d3.select("#tk-weekpair").html(`<strong>Takeaway:</strong> from ${fmt.window(state.hours)}, ${st.short} ${verb(wd)} on an average weekday;
      on a weekend day it ${verb(we)}. It's busier on ${busier} overall.`);
  }

  // net bikes per day in the window, per station, for the one-line takeaway above the grid
  stationNets(groups, state) {
    return this.stations.map((s) => {
      const rows = (groups.get(s.station_id) || []).filter((d) => inWindow(d.hour, state.hours));
      const days = rows[0] ? rows[0].n_days : 1;
      return { s, net: (d3.sum(rows, (d) => d.arrTotal) - d3.sum(rows, (d) => d.depTotal)) / days };
    });
  }

  gridTakeaway(groups, state) {
    const nets = this.stationNets(groups, state);
    const lo = d3.least(nets, (d) => d.net), hi = d3.greatest(nets, (d) => d.net);
    d3.select("#tk-glyph").html(`<strong>Takeaway:</strong> ${fmt.window(state.hours)}, ${lo.net < -0.5
      ? `<strong>${lo.s.short}</strong> empties out most (${fmt.netBikes(lo.net)} a day, the most hollow ring)` : "no dock empties out much"}${hi.net > 0.5
      ? ` and <strong>${hi.s.short}</strong> fills most (${fmt.netBikes(hi.net)}).` : "."}`);
  }

  // one glyph, large, with direct labels: the walkthrough before the grid of 12
  drawFeature(rows, state, len, station) {
    const svg = this.feature;
    // on phones the side labels would be too small, so the notes become a numbered list under the glyph
    const narrow = (d3.select("#glyph-feature").node().clientWidth || 700) < 560;
    svg.attr("viewBox", narrow ? `-14 -8 ${this.size + 28} ${this.size + 16}` : `-205 -6 ${this.size + 410} ${this.size + 12}`)
      .style("max-width", narrow ? "340px" : null);
    this.drawGlyph(svg, rows, state, len, station);
    const c = this.size / 2, r0 = this.r0, L = this.maxLen;
    const g = svg.append("g").attr("class", "annot").attr("transform", `translate(${c},${c})`);
    const ang = (h) => (h / 24) * 2 * Math.PI;
    const pt = (h, r) => [Math.sin(ang(h)) * r, -Math.cos(ang(h)) * r];
    const byHour = new Map(rows.map((d) => [d.hour, d]));
    const hours = d3.range(24).map((h) => byHour.get(h) || { hour: h, arr: 0, dep: 0 });

    // running total since 5 am: its lowest point is when the dock switches from losing to gaining bikes
    let run = 0;
    const tide = d3.range(5, 24).map((h) => (run += hours[h].arr - hours[h].dep, { hour: h + 1, value: run }));
    const low = d3.least(tide, (p) => p.value);
    // the hours with the biggest net loss and the biggest net gain
    const net = (d) => d.arr - d.dep;
    const worst = d3.least(hours, net), best = d3.greatest(hours, net);

    // clock labels
    [[0, "midnight"], [6, "6 am"], [12, "noon"], [18, "6 pm"]].forEach(([h, t]) => {
      const [x, y] = pt(h, r0 + L + 12);
      // side labels sit just above their tick so leader lines never run through them
      g.append("text").attr("class", "lbl-2 clock-lbl").attr("x", h % 12 ? x - Math.sign(x) * 10 : x).attr("y", h % 12 ? y - 7 : y)
        .attr("dy", "0.35em").attr("text-anchor", "middle").text(t);
    });

    const notes = [
      { h: worst.hour + 0.5, r: r0 - 1 - len(worst.dep) / 2, title: `${fmt.window([worst.hour, worst.hour + 1])}: biggest loss`,
        body: `${fmt.bikes(worst.dep)} leave, ${fmt.bikes(worst.arr)} arrive`, color: "var(--dep)" },
      { h: best.hour + 0.5, r: r0 + 1 + len(best.arr) / 2, title: `${fmt.window([best.hour, best.hour + 1])}: biggest gain`,
        body: `${fmt.bikes(best.arr)} arrive, ${fmt.bikes(best.dep)} leave`, color: "var(--arr)" },
    ];
    if (low.value < -0.5) notes.push({ h: low.hour, r: r0, title: `${fmt.hour(low.hour)}: the switch`,
      body: `${fmt.bikes(-low.value)} bikes down since 5 am; gains after`, color: "var(--ink)" });
    notes.forEach((n) => { [n.x, n.y] = pt(n.h, n.r); n.side = Math.sin(ang(n.h)) >= 0 ? 1 : -1; });
    notes.push({ x: 0, y: this.rCore - 2, side: 1, title: "Center: net change", body: `in ${fmt.window(state.hours)}, per day`, color: "var(--ink-2)" });
    // stack labels per side so they never overlap
    [1, -1].forEach((side) => {
      const list = notes.filter((n) => n.side === side).sort((a, b) => a.y - b.y);
      let y = -c + 12;
      list.forEach((n) => { n.ly = Math.max(n.y, y); y = n.ly + 30; });
      const over = y - 30 - (c - 14);
      if (over > 0) list.forEach((n) => { n.ly -= over; });
    });
    const colX = r0 + L + 40;
    const list = d3.select("#glyph-feature").selectAll("ol.feat-notes").data([0]).join("ol").attr("class", "feat-notes");
    if (narrow) {
      notes.forEach((n, i) => {
        const ng = g.append("g").attr("class", `note note-${i}`);
        ng.append("circle").attr("cx", n.x).attr("cy", n.y).attr("r", 6).attr("fill", "var(--surface)").attr("stroke", n.color).attr("stroke-width", 1.2);
        ng.append("text").attr("x", n.x).attr("y", n.y).attr("dy", "0.35em").attr("text-anchor", "middle").attr("font-size", 7.5)
          .attr("font-weight", 700).attr("fill", n.color === "var(--ink-2)" ? "var(--ink)" : n.color).text(i + 1);
      });
      list.selectAll("li").data(notes).join("li").attr("class", (n, i) => `note note-${i}`).html((n) => `<strong>${n.title}.</strong> ${n.body}`);
      this.quadCallout(low, state);
      return this.setFeatureLevel(this.featureLevel);
    }
    list.selectAll("li").remove();
    notes.forEach((n, i) => {
      const lx = n.side * colX;
      const ng = g.append("g").attr("class", `note note-${i}`);
      ng.append("path").attr("fill", "none").attr("stroke", n.color).attr("stroke-width", 0.8)
        .attr("d", `M${n.x},${n.y}L${lx - n.side * 10},${n.ly}L${lx - n.side * 3},${n.ly}`);
      ng.append("circle").attr("cx", n.x).attr("cy", n.y).attr("r", 1.8).attr("fill", n.color);
      const t = ng.append("text").attr("x", lx).attr("y", n.ly).attr("text-anchor", n.side > 0 ? "start" : "end").attr("class", "feat-lbl");
      t.append("tspan").attr("font-weight", 650).attr("fill", n.color === "var(--ink-2)" ? "var(--ink)" : n.color).text(n.title);
      t.append("tspan").attr("x", lx).attr("dy", "1.15em").attr("class", "feat-sub").text(n.body);
    });

    this.quadCallout(low, state);
    this.setFeatureLevel(this.featureLevel);
  }

  // walkthrough: level 1 = the bare glyph, 2 = + biggest loss, 3 = + biggest gain, 4 = + the switch, the center and the callout
  setFeatureLevel(level) {
    this.featureLevel = level;
    const box = d3.select("#glyph-feature").attr("data-reveal", level);
    box.selectAll(".note").classed("shown", function () {
      const k = +(/note-(\d)/.exec(this.getAttribute("class")) || [0, 9])[1];
      return k < level - 1 || level >= 4;
    });
    d3.select("#tk-quad").classed("shown", level >= 4);
  }

  // the Radcliffe Quad callout (one line, above the glyph)
  quadCallout(low, state) {
    d3.select("#tk-quad").html(low.value < -0.5
      ? `<strong>The Quad switches around ${fmt.hour(low.hour)}.</strong> It loses bikes every morning hour (${fmt.bikes(-low.value)} down by
         ${fmt.hour(low.hour)} on an average ${fmt.dayType(state.dayType)}), then wins them back through the afternoon and evening.`
      : `<strong>In this selection the Quad never runs low:</strong> arrivals keep up with departures all day.`);
  }

  drawKey(key) {
    key.append("p").attr("class", "key-title").text("How to read a glyph");
    const svg = key.append("svg").attr("viewBox", `-34 -18 ${this.size + 68} ${this.size + 34}`).attr("width", "100%")
      .attr("aria-hidden", "true");
    const c = this.size / 2, r0 = this.r0, L = this.maxLen;
    const g = svg.append("g").attr("transform", `translate(${c},${c})`);
    const arc = (h, rIn, rOut) => this.arc({ innerRadius: rIn, outerRadius: rOut, startAngle: (h / 24) * 2 * Math.PI + 0.03, endAngle: ((h + 1) / 24) * 2 * Math.PI - 0.03 });
    g.append("circle").attr("r", r0).attr("fill", "none").attr("stroke", "var(--axis)");
    // example shapes for the key only (not data): one arrival wedge at 8 am, one departure wedge at 5 pm
    g.append("path").attr("fill", "var(--arr)").attr("d", arc(8, r0 + 1, r0 + L * 0.9));
    g.append("path").attr("fill", "var(--dep)").attr("d", arc(17, r0 - L * 0.9, r0 - 1));
    g.append("circle").attr("r", this.rCore).attr("fill", "var(--neutral-mark)");
    g.append("text").attr("text-anchor", "middle").attr("dy", "0.35em").attr("font-size", 9).attr("fill", "var(--ink)").text("net");
    const t = (x, y, s, anchor = "middle") => g.append("text").attr("x", x).attr("y", y).attr("text-anchor", anchor)
      .attr("class", "lbl-2").text(s);
    t(0, -r0 - L - 6, "12 am");
    t(r0 + L + 8, 4, "6 am", "start");
    t(0, r0 + L + 14, "noon");
    t(-r0 - L - 8, 4, "6 pm", "end");
    const item = (color, html) => key.append("p").html(`<i class="key-dot" style="background:${color}"></i>${html}`);
    item("var(--arr)", "Outward wedge: bikes <strong>arriving</strong> that hour");
    item("var(--dep)", "Inward wedge: bikes <strong>leaving</strong> that hour");
    key.append("p").html("Center: net change per day in the bright hours; gray = about even, deeper color = bigger change.");
    this.keyLegends = (this.keyLegends || []).concat(key.append("div").node());
    return key.append("p").attr("class", "small");
  }
}
