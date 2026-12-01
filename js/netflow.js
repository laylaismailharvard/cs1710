/* Visualization A - When stations drain or fill (sketch L3/W5; Milestone 7 rising insights A and B).
   Top ("the day as a tide"): running total of bikes gained or lost since 5 am at the residential
   docks vs the academic docks. Dragging on it sets the hour window for the whole page.
   Below: net change per station in the window = arrivals - departures (diverging bars).
   Departures and arrivals themselves are in the tooltip. */

// Horizontal bar with a rounded data end and a square baseline end.
function hBarPath(x0, x1, yMid, h, r = 4) {
  const y0 = yMid - h / 2, y1 = yMid + h / 2;
  const w = Math.abs(x1 - x0);
  if (w < 0.5) return "";
  const rr = Math.min(r, w, h / 2);
  if (x1 >= x0) return `M${x0},${y0}H${x1 - rr}Q${x1},${y0} ${x1},${y0 + rr}V${y1 - rr}Q${x1},${y1} ${x1 - rr},${y1}H${x0}Z`;
  return `M${x0},${y0}H${x1 + rr}Q${x1},${y0} ${x1},${y0 + rr}V${y1 - rr}Q${x1},${y1} ${x1 + rr},${y1}H${x0}Z`;
}

const TIDE_START = 5; // Milestone 7 counts the running total from 5 am

class DrainFillChart {
  constructor({ tideEl, chartEl, readoutEl, stations, hourly, rowH = 34, tideH = 190 }) {
    this.tideEl = d3.select(tideEl);
    this.chartEl = d3.select(chartEl);
    this.readoutEl = d3.select(readoutEl);
    this.stations = stations;
    this.role = new Map(stations.map((s) => [s.station_id, s.role]));
    this.hourly = hourly;
    this.rowH = rowH;
    this.tideH = tideH;
    this.showAll = false; // balanced (near-zero) docks are hidden until the reader asks for them
    this.tideSvg = this.tideEl.append("svg").attr("role", "img")
      .attr("aria-label", "Running total of bikes gained since 5 am at residential and academic docks; drag to choose an hour window");
    this.svg = this.chartEl.append("svg").attr("role", "img")
      .attr("aria-label", "Departures, arrivals and net flow for each of the 12 Harvard-area stations");
    this.resize();
  }

  resize() {
    this.width = this.chartEl.node().clientWidth || 800;
    this.compact = this.width < 640;
    // the tide sits in the pinned card and the bar chart in a <details> below, so each gets its own width
    this.tideW = this.tideEl.node().clientWidth || this.width;
    this.tideCompact = this.tideW < 640;
    this.tideSvg.selectAll("*").remove();
    this.svg.selectAll("*").remove();
    this.buildTide();
    this.buildMain();
    this.update(AppState, false);
  }

  slice(state) {
    return this.hourly.filter((d) => d.month === state.month && d.day_type === state.dayType && d.bike === state.bike);
  }

  rowsFor(state) {
    const roll = d3.rollup(this.slice(state).filter((d) => inWindow(d.hour, state.hours)), (v) => ({
      dep: d3.sum(v, (d) => d.departures), arr: d3.sum(v, (d) => d.arrivals), nDays: v[0].n_days,
    }), (d) => d.station_id);
    return this.stations.map((s) => {
      const r = roll.get(s.station_id) || { dep: 0, arr: 0, nDays: 1 };
      const net = (r.arr - r.dep) / r.nDays;
      // same rule as the ride-time rings: filling/draining = at least 1 bike per hour in the window
      return { ...s, depTotal: r.dep, arrTotal: r.arr, nDays: r.nDays,
        dep: r.dep / r.nDays, arr: r.arr / r.nDays, net, status: flowClass(net / (state.hours[1] - state.hours[0])) };
    }).sort((a, b) => d3.ascending(a.net, b.net));
  }

  // running total of net bikes per day since 5 am, at the END of each hour
  tideData(state) {
    const sl = this.slice(state);
    const byRoleHour = d3.rollup(sl, (v) => d3.sum(v, (d) => (d.arrivals - d.departures) / d.n_days),
      (d) => this.role.get(d.station_id), (d) => d.hour);
    return ["residential", "academic"].map((role) => {
      let run = 0;
      const pts = [{ hour: TIDE_START, value: 0 }];
      for (let h = TIDE_START; h < 24; h++) {
        run += (byRoleHour.get(role) && byRoleHour.get(role).get(h)) || 0;
        pts.push({ hour: h + 1, value: run });
      }
      return { role, pts };
    });
  }

  // ---- the tide (brushable)
  buildTide() {
    const W = this.tideW, H = this.tideCompact ? Math.min(170, this.tideH) : this.tideH;
    const m = { t: 22, r: this.tideCompact ? 64 : 92, b: 26, l: 44 };
    this.tm = m; this.tH = H;
    this.tideSvg.attr("viewBox", `0 0 ${W} ${H}`).attr("height", H);
    this.tx = d3.scaleLinear().domain([TIDE_START, 24]).range([m.l, W - m.r]);
    this.ty = d3.scaleLinear().range([H - m.b, m.t]);
    const g = this.tideSvg.append("g");
    this.tGrid = g.append("g").attr("class", "grid");
    g.append("text").attr("class", "axis-title").attr("x", 0).attr("y", 8)
      .text(this.tideCompact ? "Bikes gained / lost since 5 am" : "Bikes gained (+) or lost (−) since 5 am, average per day (count starts at 0 at 5 am)");
    this.tYAxis = g.append("g").attr("class", "axis");
    this.tZero = g.append("line").attr("stroke", "var(--axis)");
    g.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.b + 4})`)
      .call(d3.axisBottom(this.tx).tickValues(this.tideCompact ? [5, 12, 18, 24] : [5, 8, 10, 12, 14, 16, 18, 20, 22, 24])
        .tickFormat(fmt.hour).tickSize(0)).call((a) => a.select(".domain").remove());
    this.tLines = g.append("g");
    this.tLabels = g.append("g");
    this.tMark = g.append("g");

    const toHour = (px) => Math.max(TIDE_START, Math.min(24, Math.round(this.tx.invert(px))));
    this.brush = d3.brushX().extent([[m.l, m.t - 4], [W - m.r, H - m.b]])
      .on("end", (event) => {
        if (!event.sourceEvent) return; // programmatic move
        if (!event.selection) { this.moveBrush(AppState.hours); return; }
        let [a, b] = event.selection.map(toHour);
        if (b <= a) b = Math.min(24, a + 1);
        if (b <= a) a = b - 1;
        this.moveBrush([a, b]);
        setState({ hours: [a, b], dragged: true });
      });
    this.brushG = g.append("g").attr("class", "brush").call(this.brush);
  }

  moveBrush([a, b]) {
    const a2 = Math.max(TIDE_START, a);
    this.brushG.call(this.brush.move, b > a2 ? [this.tx(a2), this.tx(b)] : null);
  }

  updateTide(state, animate = true) {
    const dur = animate && !REDUCED_MOTION ? 500 : 0;
    const series = this.tideData(state);
    const vals = series.flatMap((s) => s.pts.map((p) => p.value));
    this.ty.domain(d3.extent([0, ...vals])).nice();
    const { l, r } = this.tm, W = this.tideW;
    this.tGrid.attr("transform", `translate(${l},0)`)
      .call(d3.axisLeft(this.ty).ticks(4).tickSize(-(W - l - r)).tickFormat(""));
    this.tYAxis.attr("transform", `translate(${l - 4},0)`)
      .call(d3.axisLeft(this.ty).ticks(4).tickSize(0).tickFormat((v) => (v > 0 ? `+${v}` : v)))
      .call((a) => a.select(".domain").remove());
    this.tZero.attr("x1", l).attr("x2", W - r).attr("y1", this.ty(0)).attr("y2", this.ty(0));

    const ink = { residential: "var(--ink)", academic: "var(--muted)" };
    const line = d3.line().x((p) => this.tx(p.hour)).y((p) => this.ty(p.value)).curve(d3.curveMonotoneX);
    this.tLines.selectAll("path").data(series, (s) => s.role).join("path")
      .attr("fill", "none").attr("stroke", (s) => ink[s.role]).attr("stroke-width", 2)
      .attr("stroke-linejoin", "round").attr("stroke-linecap", "round")
      .transition().duration(dur).attr("d", (s) => line(s.pts));
    // direct labels at the line ends, nudged apart if they collide
    const ends = series.map((s) => ({ role: s.role, y: this.ty(s.pts[s.pts.length - 1].value) }));
    if (Math.abs(ends[0].y - ends[1].y) < 26) {
      const mid = (ends[0].y + ends[1].y) / 2, up = ends[0].y <= ends[1].y ? 0 : 1;
      ends[up].y = mid - 13; ends[1 - up].y = mid + 13;
    }
    this.tLabels.selectAll("text").data(ends, (e) => e.role).join("text").attr("class", "lbl-2")
      .attr("x", W - r + 6).attr("dy", "0.35em")
      .text((e) => (e.role === "residential" ? (this.tideCompact ? "Residential" : "Residential (4)") : (this.tideCompact ? "Academic" : "Academic (8)")))
      .transition().duration(dur).attr("y", (e) => e.y);

    // mark the residential docks' lowest point: the end of the morning drain
    const low = d3.least(series.find((s) => s.role === "residential").pts, (p) => p.value);
    const mk = low && low.value < -0.5 ? [low] : [];
    this.tMark.selectAll("circle").data(mk).join("circle").attr("r", 4.5).attr("fill", "var(--dep)")
      .attr("stroke", "var(--surface)").attr("stroke-width", 2)
      .transition().duration(dur).attr("cx", (p) => this.tx(p.hour)).attr("cy", (p) => this.ty(p.value));
    this.tMark.selectAll("text").data(mk).join("text").attr("class", "lbl-2").attr("text-anchor", "middle")
      .text((p) => `lowest: ${fmt.netBikes(p.value)} by ${fmt.hour(p.hour)}`)
      .transition().duration(dur).attr("x", (p) => this.tx(p.hour)).attr("y", (p) => this.ty(p.value) - 10);
    this.moveBrush(state.hours);
  }

  // ---- who loses, who gains
  buildMain() {
    const W = this.width;
    const labelW = this.compact ? 136 : 200;
    this.m = { t: 56, b: 12, l: labelW };
    this.H = this.m.t + this.stations.length * this.rowH + this.m.b;
    this.svg.attr("viewBox", `0 0 ${W} ${this.H}`).attr("height", this.H);
    this.xN = d3.scaleLinear().range([labelW + 8, W - 44]);
    this.gridN = this.svg.append("g").attr("class", "grid");
    this.axN = this.svg.append("g").attr("class", "axis").attr("transform", `translate(0,${this.m.t - 6})`);
    this.svg.append("text").attr("class", "axis-title").attr("x", labelW + 8).attr("y", 12)
      .text(this.compact ? "Net change in bikes per day" : "Net change in bikes per day (arrivals − departures)");
    this.dirL = this.svg.append("text").attr("class", "lbl-2").attr("y", 30).attr("text-anchor", "end").text("← draining (more leave)");
    this.dirR = this.svg.append("text").attr("class", "lbl-2").attr("y", 30).text("filling (more arrive) →");
    this.zeroN = this.svg.append("line").attr("stroke", "var(--ink-2)");
    this.rowsG = this.svg.append("g").attr("class", "rows");
  }

  update(state, animate = true) {
    const all = this.rowsFor(state);
    // hide docks that are about balanced (same rule as the gray bars), but never the start dock or a spotlighted one
    const keep = (d) => this.showAll || d.status !== "balanced" || d.station_id === state.origin
      || (state.focus && state.focus.includes(d.station_id));
    const rows = all.filter(keep);
    const hidden = all.length - rows.length;
    this.H = this.m.t + rows.length * this.rowH + this.m.b;
    this.svg.attr("viewBox", `0 0 ${this.width} ${this.H}`).attr("height", this.H);
    d3.select("#hidden-note").text(this.showAll ? "" : hidden
      ? `${hidden} about-balanced ${hidden === 1 ? "dock is" : "docks are"} hidden (net change under 1 bike per hour).`
      : "No dock is about balanced in this window.");
    d3.select("#toggle-zero").text(this.showAll ? "Hide balanced docks" : "Show all 12 docks")
      .property("hidden", !this.showAll && !hidden);
    const t = this.svg.transition().duration(animate && !REDUCED_MOTION ? 600 : 0);
    const maxN = d3.max(rows, (d) => Math.abs(d.net)) || 1;
    this.xN.domain([-maxN, maxN]).nice();
    const yOf = (i) => this.m.t + i * this.rowH + this.rowH / 2;
    const innerH = rows.length * this.rowH;
    const ticks = this.compact ? 4 : 8;
    // whole-bike ticks only (bikes are discrete)
    const tickVals = this.xN.ticks(ticks).filter(Number.isInteger);
    this.axN.transition(t).call(d3.axisTop(this.xN).tickValues(tickVals).tickSize(0).tickFormat((v) => (v > 0 ? `+${v}` : v)))
      .call((a) => a.select(".domain").remove());
    this.gridN.attr("transform", `translate(0,${this.m.t})`).transition(t)
      .call(d3.axisBottom(this.xN).tickValues(tickVals).tickSize(innerH).tickFormat(""));
    this.dirL.attr("x", this.xN(0) - 8);
    this.dirR.attr("x", this.xN(0) + 8);
    this.zeroN.transition(t).attr("x1", this.xN(0)).attr("x2", this.xN(0)).attr("y1", this.m.t - 2).attr("y2", this.m.t + innerH);

    const row = this.rowsG.selectAll("g.row").data(rows, (d) => d.station_id).join((enter) => {
      const g = enter.append("g").attr("class", "row").attr("transform", (d, i) => `translate(0,${yOf(i)})`);
      g.append("rect").attr("class", "row-hit").attr("x", 0).attr("y", -this.rowH / 2)
        .attr("width", this.width).attr("height", this.rowH).attr("rx", 6);
      g.append("text").attr("class", "lbl").attr("x", this.m.l - 30).attr("dy", "0.35em").attr("text-anchor", "end")
        .style("font-size", this.compact ? "11px" : null)
        .text((d) => (this.compact ? compactName(d) : d.short));
      g.filter((d) => d.role === "residential").append("g").attr("transform", `translate(${this.m.l - 24},-7)`)
        .call((tg) => {
          tg.append("rect").attr("width", 14).attr("height", 14).attr("rx", 3).attr("fill", "#efeee9").attr("stroke", "var(--axis)");
          tg.append("text").attr("x", 7).attr("y", 10.5).attr("text-anchor", "middle").attr("font-size", 9)
            .attr("font-weight", 700).attr("fill", "var(--ink-2)").text("R");
        });
      g.append("path").attr("class", "netbar");
      g.append("text").attr("class", "val netval").attr("dy", "0.35em");
      return g;
    });
    row.classed("sel", (d) => d.station_id === state.origin).style("cursor", "pointer");
    // a story step can spotlight a few stations; the rest fade back
    row.transition(t).style("opacity", (d) => (state.focus && !state.focus.includes(d.station_id) ? 0.25 : 1));
    row.transition(t).attr("transform", (d, i) => `translate(0,${yOf(i)})`);
    // same continuous orange-gray-blue scale as the map circles and glyph centers (domain: all 12 docks)
    const color = netColorScale(d3.max(all, (d) => Math.abs(d.net)));
    netLegend("#bars-net-key", color, { label: "Color = net change per day:", compact: true });
    row.select(".netbar").transition(t).attr("fill", (d) => color(d.net))
      .attr("d", (d) => hBarPath(this.xN(0), this.xN(d.net), 0, 16));
    row.select(".netval").text((d) => fmt.netBikes(d.net)).transition(t)
      .attr("x", (d) => this.xN(d.net) + (d.net < 0 ? -6 : 6)).attr("text-anchor", (d) => (d.net < 0 ? "end" : "start"));
    row.on("mouseenter", (event, d) => { d3.select(event.currentTarget).classed("hl", true); Tooltip.show(event, this.tip(d, state)); })
      .on("mousemove", (event) => Tooltip.move(event))
      .on("mouseleave", (event) => { d3.select(event.currentTarget).classed("hl", false); Tooltip.hide(); });

    this.updateTide(state, animate);
    this.updateReadout(all, state);
  }

  tip(d, state) {
    const n = Math.round(d.net);
    const status = n < 0 ? "Losing bikes" : n > 0 ? "Gaining bikes" : "About even";
    return `<div class="tt-title">${d.short}</div>
      <div class="tt-sub">${d.zone} · ${d.docks} docks · ${fmt.window(state.hours)}, average ${fmt.dayType(state.dayType)}</div>
      ${Tooltip.table([
        ["Bikes leaving / day", fmt.bikes(d.dep)],
        ["Bikes arriving / day", fmt.bikes(d.arr)],
        ["Net change / day", fmt.netBikes(d.net)],
      ])}<div class="tt-sub" style="margin-top:.3rem">${status} · click to plan a trip from here</div>`;
  }

  // one-line takeaway above the chart
  updateReadout(rows, state) {
    const res = d3.sum(rows.filter((d) => d.role === "residential"), (d) => d.net);
    const aca = d3.sum(rows.filter((d) => d.role === "academic"), (d) => d.net);
    const verb = (v) => (v < 0 ? `lose ${fmt.bikes(-v)}` : `gain ${fmt.bikes(v)}`);
    this.readoutEl.html(`<strong>Takeaway:</strong> from ${fmt.window(state.hours)} on an average ${fmt.dayType(state.dayType)},
      the 4 House docks ${verb(res)} bikes while the 8 Yard, Square and Allston docks ${verb(aca)}.`);
  }
}
