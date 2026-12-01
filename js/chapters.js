/* The four scroll stories: what each step says and what it does to the charts.
   Every number in the text is computed from the processed data when the page loads.
   A step can set the shared filters (state), switch the visible layer of its stage (layer),
   and run its own small change (enter), such as revealing one more label. Steps without
   `state` leave the reader's own choices alone (the "Your turn" steps). */
const STORY_BASE = { month: "all", dayType: "weekday", bike: "all", focus: null, dragged: false };

function initChapters({ H, drain, glyphs, rings, bvs, finalMap }) {
  const res = H.byRole("residential"), aca = H.byRole("academic");
  const net = (ids, w) => H.net("all", ids, w);
  const name = (id) => H.stations.find((s) => s.station_id === id).short;
  const root = document.documentElement;
  const unlock = (cls, elId) => {
    if (!root.classList.contains(cls)) return;
    root.classList.remove(cls);
    const el = document.getElementById(elId);
    el.classList.add("just-unlocked");
    setTimeout(() => el.classList.remove("just-unlocked"), 2400);
  };
  root.classList.add("lock-filters", "lock-route");

  // ================================================================ 1 · DOCKS
  const perStation = H.stations.map((s) => ({ id: s.station_id, v: net([s.station_id], [6, 10]) }));
  const lo = d3.least(perStation, (d) => d.v), hi = d3.greatest(perStation, (d) => d.v);
  const docks = new Story({
    el: "#story-docks", base: STORY_BASE,
    onLast: () => unlock("lock-filters", "filters"),
    steps: [
      { layer: "map", state: { hours: [5, 6] },
        html: `<strong>Meet the 12 docks.</strong> Four serve the Houses (the River Houses, Peabody Terrace, the Quad and Soldiers Field);
          eight sit by the Yard, the Square and the SEC. At 5 am almost nothing moves.` },
      { layer: "map", state: { hours: [6, 10] }, enter: () => flash("#map-key"),
        html: `<strong>How to read a circle.</strong> Its <em>area</em> is how many bikes leave and arrive there each morning: how busy it is.
          Its <em>color</em> is the net change, the number after the name: the deeper the orange or blue, the more bikes it loses or gains; gray means about even. A busy dock can still be balanced.` },
      { layer: "map", state: { hours: [6, 10] },
        html: `<strong>From 6 to 10 am, the House docks drain.</strong> Together they lose ${fmt.bikes(-net(res, [6, 10]))} bikes a day,
          while the Yard, Square and Allston docks gain ${fmt.bikes(net(aca, [6, 10]))}. Watch the line chart drop.` },
      { layer: "map", state: { hours: [6, 10], focus: [lo.id, hi.id] },
        html: `<strong>${name(lo.id)}</strong> drains fastest (${fmt.netBikes(lo.v)} a day). <strong>${name(hi.id)}</strong>, by the
          Kennedy School, fills fastest (${fmt.netBikes(hi.v)}).` },
      { layer: "bars", state: { hours: [6, 10] },
        html: `<strong>Every dock, ranked.</strong> The same morning as bars: orange docks lose bikes, blue docks gain them, and deeper color means a bigger change.
          Docks that stay about balanced are tucked away; “Show all 12 docks” brings them back.` },
      { layer: "map", state: { hours: [10, 14] },
        html: `<strong>Midday is calmer.</strong> From 10 am to 2 pm the House docks lose only about ${fmt.bikes(-net(res, [10, 14]))} more ${Math.round(-net(res, [10, 14])) === 1 ? "bike" : "bikes"}.` },
      { layer: "map", state: { hours: [18, 23] },
        html: `<strong>In the evening the flow reverses.</strong> From 6 to 11 pm the House docks win back ${fmt.bikes(net(res, [18, 23]))}
          bikes a day as people ride home.` },
      { layer: "map", label: "Your turn",
        html: `<strong>Your turn.</strong> The filters in the top bar are now open: change the month, day or bike, or drag across the line chart.` },
    ],
  });

  // ============================================================ 1b · GLYPHS
  const glyphStory = new Story({
    el: "#story-glyphs", base: STORY_BASE,
    steps: [
      { layer: "key", state: { hours: [6, 10] }, enter: () => glyphs.setFeatureLevel(1),
        html: `<strong>One dock's whole day, on a clock.</strong> Midnight is at the top, 6 am on the right, noon at the bottom.
          Blue wedges grow outward for bikes arriving; orange wedges grow inward for bikes leaving.` },
      { layer: "quad", state: { hours: [6, 10] }, enter: () => glyphs.setFeatureLevel(1),
        html: `<strong>Start with one dock: Radcliffe Quad.</strong> The bright wedges are the morning, 6 to 10 am; the rest of the day is faded.` },
      { layer: "quad", state: { hours: [6, 10] }, enter: () => glyphs.setFeatureLevel(2),
        html: `<strong>The orange wedges</strong> are the morning rush out of the Quad. Its biggest loss comes in one early hour.` },
      { layer: "quad", state: { hours: [6, 10] }, enter: () => glyphs.setFeatureLevel(3),
        html: `<strong>The blue wedges</strong> are bikes coming back. They pile up in the evening, on the other side of the clock.` },
      { layer: "quad", state: { hours: [6, 10] }, enter: () => glyphs.setFeatureLevel(4),
        html: `<strong>The switch.</strong> The Quad loses bikes until about noon, then wins them back. The center shows the net change in the bright hours.` },
      { layer: "grid", state: { hours: [6, 10] }, enter: () => d3.select("#viz-glyph").classed("mode-pair", false),
        html: `<strong>Now all 12 docks, on the same scale.</strong> House docks look hollowed out in the morning;
          Yard and Square docks bulge with arrivals.` },
      { layer: "grid", label: "Your turn",
        html: `<strong>Your turn.</strong> Hover a wedge for that hour's numbers, or double-click a dock to compare its weekday and weekend.` },
    ],
  });
  void glyphStory;

  // ========================================================= 2 · PLAN A RIDE
  const quad = H.id("Radcliffe Quad"), sq = H.id("Harvard Sq (Mass Ave)"), river = H.id("River Houses");
  const route = (o, d, bike) => H.routes.find((r) => r.month === "all" && r.start_station_id === o && r.end_station_id === d && r.bike === bike);
  const sqRide = route(quad, sq, "all");
  const sqStatus = flowClass(net([sq], [6, 10]) / 4);
  const statusText = { filling: "usually filling, so free docks get scarce", draining: "usually draining, so bikes get scarce",
    balanced: "about balanced" }[sqStatus];
  const rc = route(quad, river, "classic_bike"), re = route(quad, river, "electric_bike");
  const reveal = (sel, v) => () => d3.select(sel).attr("data-reveal", v);
  const plan = new Story({
    el: "#story-plan", base: STORY_BASE,
    onLast: () => unlock("lock-route", "route-controls"),
    steps: [
      { state: { hours: [6, 10], origin: quad, dest: sq }, enter: reveal("#viz-plan", "start"),
        html: `<strong>Say you live in the Quad.</strong> You're the dot in the middle. The rings are ride times: 5, 10 and 15 minutes by Bluebike.` },
      { state: { hours: [6, 10], origin: quad, dest: sq }, enter: reveal("#viz-plan", "dots"),
        html: `<strong>Each dot is a dock,</strong> placed in its real compass direction at its median ride time from the Quad.
          Its color says whether it usually fills or drains between 6 and 10 am.` },
      { state: { hours: [6, 10], origin: quad, dest: sq }, enter: reveal("#viz-plan", "route"),
        html: `<strong>Harvard Sq (Mass Ave) is ${fmt.one(sqRide.median)} minutes away,</strong> but in the morning it is ${statusText}.` },
      { state: { hours: [6, 10], origin: quad, dest: river }, enter: reveal("#viz-plan", "compare"),
        html: `<strong>To the River Houses</strong> it's ${fmt.one(rc.median)} minutes on a classic bike and ${fmt.one(re.median)} on an e-bike:
          about ${fmt.one(rc.median - re.median)} minutes saved. The green column on the right shows the saving on every route.` },
      { label: "Your turn", enter: reveal("#viz-plan", "all"),
        html: `<strong>Your turn.</strong> Pick any start and destination above, or click a dot on the rings.` },
    ],
  });

  // ======================================================= 3 · BIKE OR SHUTTLE
  const QY = bvs.tripFor("Quad", "Yard", { month: "all", dayType: "weekday", bike: "all", hours: [6, 10] });
  const smM = bvs.summary({ month: "all", dayType: "weekday", bike: "all", hours: [6, 10] });
  const pickQY = () => { if (!bvs.userPicked) bvs.setRoute({ from: "Quad", to: "Yard" }); };
  const shuttleStory = new Story({
    el: "#story-shuttle", base: STORY_BASE,
    steps: [
      { state: { hours: [6, 10] }, enter: () => { pickQY(); reveal("#viz-shuttle", "1")(); },
        html: `<strong>A 9 am class in the Yard, leaving from the Quad.</strong> On a Bluebike the ride takes about
          ${fmt.one(QY.bike.median)} minutes (half the median ride took longer, half shorter). Each clock is 30 minutes around.` },
      { state: { hours: [6, 10] }, enter: () => { pickQY(); reveal("#viz-shuttle", "2")(); },
        html: `<strong>The shuttle has two parts.</strong> The light wedge is the average wait, ${fmt.one(QY.wait)} minutes (a Quad Express
          leaves every ${QY.row.minutes_between_shuttles}); the dark wedge is the ${QY.ride}-minute scheduled ride.` },
      { state: { hours: [6, 10] }, enter: () => { pickQY(); reveal("#viz-shuttle", "3")(); },
        html: `<strong>Walking</strong> the same trip takes roughly ${fmt.one(QY.walk)} minutes by our estimate. The bike wins by a wide margin.` },
      { state: { hours: [6, 10] }, enter: reveal("#viz-shuttle", "4"),
        html: `<strong>It's not just one trip.</strong> On all ${smM.n} trips the shuttle serves in the morning, the bike is faster, by
          ${fmt.one(smM.minGap)} to ${fmt.one(smM.maxGap)} minutes. Most of the gap is waiting.` },
      { label: "Your turn", enter: reveal("#viz-shuttle", "5"),
        html: `<strong>Your turn.</strong> Choose any start and destination above, or click a trip on the right.` },
    ],
  });
  void shuttleStory;

  // ============================================================ TAKEAWAYS
  const at = (series, h) => series.find((p) => p.hour === h).value;
  const qT = H.tide("all", [quad]), rT = H.tide("all", res);
  const lowest = d3.least(rT, (p) => p.value);
  const base = { month: "all", dayType: "weekday", bike: "all" };
  const tripRoutes = smM.rows.map((d) => [H.id(d.startDock), H.id(d.endDock)]);
  const qy = bvs.tripFor("Quad", "Yard", { ...base, hours: [6, 10] });
  const side = ({ kicker, stat, sub, times }) => () => {
    d3.select("#final-kicker").text(kicker);
    d3.select("#final-stat").html(stat);
    d3.select("#final-sub").html(sub);
    d3.select("#final-times").html(times ? `<ul class="pf-times">
        <li><i class="sk bike"></i>Bike <b>${times.bike ? fmt.one(times.bike.median) : "–"}</b> min</li>
        <li><i class="sk ride"></i>Shuttle <b>${times.total !== null ? fmt.one(times.total) : "–"}</b> min${times.total !== null ? ` <span class="small">(${fmt.one(times.wait)} of it waiting)</span>` : ""}</li>
        <li><i class="sk walk"></i>Walk <b>≈${fmt.one(times.walk)}</b> min <span class="small">(estimate)</span></li></ul>` : "");
    d3.select(".final-side").classed("swap", true);
    setTimeout(() => d3.select(".final-side").classed("swap", false), 30);
  };
  const show = (hours, focus, routes) => () => finalMap.update({ ...STORY_BASE, hours, focus }, { routes });
  const both = (...fns) => () => fns.forEach((f) => f());
  // Two takeaways that tie the whole story together (the earlier sections carry the individual findings):
  // 1) the bike is the fastest way to class, and the shuttle loses mostly to waiting;
  // 2) that only works while there are bikes, and the House docks run dry every morning.
  const resMorning = -net(res, [6, 10]);
  new Story({
    el: "#story-takeaways",
    steps: [
      { label: "Takeaway 1 of 2", enter: both(show([6, 10], null, tripRoutes), side({ kicker: "For a morning class, take the bike",
          stat: `${smM.bikeWins} of ${smM.n}`, sub: "weekday-morning trips where the Bluebike beat Harvard's shuttle", times: qy })),
        html: `<strong>The bike is the fastest way to class.</strong> On ${smM.bikeWins === smM.n ? "every" : `${smM.bikeWins} of ${smM.n}`}
          trip we measured it beat the shuttle by ${fmt.one(smM.minGap)}–${fmt.one(smM.maxGap)} minutes, and most of that gap is
          waiting for the shuttle, not riding it. Quad → Yard, for example: ${fmt.one(qy.bike.median)} minutes by bike, ${fmt.one(qy.total)} by shuttle.` },
      { label: "Takeaway 2 of 2", enter: both(show([6, 10], res, []), side({ kicker: "But only while there are bikes",
          stat: fmt.netBikes(lowest.value), sub: `bikes at the 4 House docks by ${fmt.hour(lowest.hour)}, counting from 5 am (average weekday)` })),
        html: `<strong>Beat the morning drain.</strong> The same rush empties the House docks: about ${fmt.bikes(resMorning)} bikes leave
          between 6 and 10 am (the Quad is down ${fmt.bikes(-at(qT, 8))} by 8 and ${fmt.bikes(-at(qT, 10))} by 10). <strong>Leave early</strong>;
          for Harvard and Bluebikes, <strong>restock the House docks before the rush</strong>.` },
    ],
  });

  // the one sentence to end on
  d3.select("#closing").html(`On a weekday morning, the Bluebike beat Harvard's shuttle on ${smM.bikeWins === smM.n ? "every" : `${smM.bikeWins} of ${smM.n}`}
    trip we measured. <span>The only thing that can stop you is an empty dock, so leave before 8.</span>`);

  Scroll.start();
}

// briefly draw the eye to a block (used when a step explains it)
function flash(sel) {
  const el = document.querySelector(sel);
  if (!el || REDUCED_MOTION) return;
  el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
}
