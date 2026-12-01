/* Shared filter state (the Milestone 6 control bar). Every chart listens for
   "change", so they always describe the same months, day type, bike type, window and route. */
const AppState = {
  month: "all",          // "all" (whole academic year) | "2025-08" ... "2026-05"
  dayType: "weekday",    // "weekday" | "weekend" (Mon-Fri, as in Milestone 7)
  bike: "all",           // "all" | "classic_bike" | "electric_bike"
  hours: [6, 10],        // [start, end) clock hours
  origin: null,          // start station for "Plan a ride" (set once data loads)
  dest: null,            // destination station (defaults to the most-ridden route from origin)
  focus: null,           // station ids a story step spotlights in Visualization A (null = none)
};
const bus = d3.dispatch("change");

function setState(patch) {
  Object.assign(AppState, patch);
  bus.call("change", null, AppState);
}

const MONTH_LABEL = {
  all: "the academic year", "2025-08": "August 2025", "2025-09": "September 2025", "2025-10": "October 2025",
  "2025-11": "November 2025", "2025-12": "December 2025", "2026-01": "January 2026", "2026-02": "February 2026",
  "2026-03": "March 2026", "2026-04": "April 2026", "2026-05": "May 2026",
};

const fmt = {
  int: d3.format(","),
  one: d3.format(".1f"),
  signed: (v) => (Math.abs(v) < 0.05 ? "0.0" : d3.format("+.1f")(v)),
  pct: d3.format(".0f"),
  hour(h) {
    const hh = ((h % 24) + 24) % 24;
    if (hh === 0) return "12 am";
    if (hh === 12) return "noon";
    return hh < 12 ? `${hh} am` : `${hh - 12} pm`;
  },
  window([a, b]) {
    const ap = (h) => (h % 24 < 12 ? "am" : "pm");
    const n = (h) => (h % 12 === 0 ? 12 : h % 12);
    if (b === 24) return `${n(a)} ${ap(a)}–midnight`;
    if (b === 12) return `${n(a)} am–noon`;
    if (a === 12) return `noon–${n(b)} pm`;
    return ap(a) === ap(b) ? `${n(a)}–${n(b)} ${ap(b)}` : `${n(a)} ${ap(a)}–${n(b)} ${ap(b)}`;
  },
  dayType: (d) => (d === "weekday" ? "weekday" : "weekend day"),
  bike: (b) => ({ all: "any bike", classic_bike: "classic bikes", electric_bike: "e-bikes" })[b],
  month: (m) => MONTH_LABEL[m],
  minutes: (m) => `${d3.format(".1f")(m)} min`,
  // bikes are whole units: counts are shown rounded (calculations keep full precision).
  // An average above 0 but under half a bike shows as "<1" so a real trickle never reads as zero.
  bikes: (v) => (v > 0 && v < 0.5 ? "<1" : d3.format(",.0f")(Math.abs(v) < 0.5 ? 0 : v)),
  // signed net change in whole bikes: "+8", "−9", or "0" when it rounds to zero
  netBikes: (v) => (Math.round(v) === 0 ? "0" : d3.format("+,.0f")(v)),
};

const inWindow = (h, [a, b]) => h >= a && h < b;

// short label for tight layouts; keeps the two Harvard Sq docks distinct
const compactName = (s) => s.short.replace(" (Batten Way)", "").replace(" (SEAS)", "").replace(" / Western Ave", "");

// one rule everywhere (Milestone 6 thresholds): filling/draining = net change of at least 1 bike per hour
const flowClass = (perHour) => (perHour >= 1 ? "filling" : perHour <= -1 ? "draining" : "balanced");
const FLOW_COLOR = { filling: "var(--arr)", draining: "var(--dep)", balanced: "var(--neutral-mark)" };

// Continuous diverging color for NET CHANGE PER DAY (the number printed on each dock):
// gray = rounds to 0 bikes, then increasingly saturated orange (losing) or blue (gaining).
// Intensity is relative to the most unbalanced dock in the current selection (maxAbs), so the
// strongest imbalance is always full color and docks near balance stay near gray.
// Same hex values as --dep / --neutral-mark / --arr in style.css.
const NET_HEX = { dep: "#eb6834", mid: "#b9b7ae", arr: "#2a78d6" };
function netColorScale(maxAbs) {
  const m = Math.max(1, maxAbs || 0);
  const toDep = d3.interpolateLab(NET_HEX.mid, NET_HEX.dep), toArr = d3.interpolateLab(NET_HEX.mid, NET_HEX.arr);
  const color = (v) => {
    if (Math.round(v) === 0) return NET_HEX.mid;
    const t = Math.min(1, Math.abs(v) / m);
    return v < 0 ? toDep(t) : toArr(t);
  };
  color.max = m;
  return color;
}
// readable text on top of a net-change color
const inkOn = (c) => (d3.lab(c).l < 64 ? "#fff" : "var(--ink)");

// gradient legend for netColorScale, drawn into a container (replaces its contents)
function netLegend(el, color, { label = "Net change per day", compact = false } = {}) {
  const box = d3.select(el);
  if (box.empty()) return;
  const m = color.max, stops = d3.range(-1, 1.0001, 0.125).map((t) => t * m);
  const grad = `linear-gradient(to right, ${stops.map((v, i) => `${color(v === 0 ? 0 : v)} ${(i / (stops.length - 1)) * 100}%`).join(", ")})`;
  // one-line version for tight spots: "label  −11 [gradient] +11"
  if (compact) return box.attr("class", "net-legend compact").html(`<span class="nl-title">${label}</span>
    <span>${fmt.netBikes(-m)}</span><span class="nl-bar" style="background:${grad}" title="gray = about even"></span><span>${fmt.netBikes(m)}</span>`);
  box.attr("class", "net-legend").html(`
    <div class="nl-title">${label}</div>
    <div class="nl-bar" style="background:${grad}"></div>
    <div class="nl-ticks"><span>${fmt.netBikes(-m)} <em>losing</em></span><span>0 <em>about even</em></span><span><em>gaining</em> ${fmt.netBikes(m)}</span></div>`);
}

// people who ask their system for reduced motion get instant updates instead of transitions
const REDUCED_MOTION = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Python's built-in server (python3 -m http.server) only queues a few connections at once, so when
// the page asks for several data files together one request is sometimes dropped (ERR_CONNECTION_RESET).
// Retry a failed network request a couple of times before giving up. Missing files (404) still fail.
function withRetry(load, tries = 3, wait = 250) {
  return (...args) => load(...args).catch((err) => {
    if (tries <= 1 || !(err instanceof TypeError)) throw err; // TypeError = network failure, not a 404
    return new Promise((r) => setTimeout(r, wait)).then(() => withRetry(load, tries - 1, wait * 2)(...args));
  });
}
const loadCSV = withRetry(d3.csv), loadJSON = withRetry(d3.json);
