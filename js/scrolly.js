/* Scroll engine shared by every chapter (Docks, Plan a ride, Bike or shuttle, Takeaways).

   Each <div class="story"> holds a sticky stage (the visualization, full width) and a rail of
   narrative cards along the bottom. The story is made tall (steps x stepVh of scroll), and the
   reader's position inside it picks the active step:

       progress = how far the story has scrolled past the top of the screen / its scrollable length
       step     = floor(progress x number of steps)

   Because the step comes from the scroll position (not from "entered/left" events), scrolling
   backward simply lands on the earlier step again, fast scrolling skips cleanly to the right step,
   and reloading mid-page restores the right state.

   Cards slide horizontally: the active card sits in the middle, past cards slide out to the left,
   future cards wait on the right (CSS transitions on transform + opacity, so the browser animates
   them off the main thread). Only the story whose stage is on screen is allowed to change the
   charts; the others just keep their cards in the right place. */

const Stories = [];

class Story {
  constructor({ el, steps, base = {}, stepVh = 100, onStep = null, onLast = null, label = null }) {
    this.onLast = onLast; // runs once the reader reaches (or scrolls past) the last step, on screen or not
    this.el = document.querySelector(el);
    this.steps = steps;
    this.base = base;
    this.stepVh = +this.el.dataset.stepVh || stepVh;
    this.onStep = onStep;
    this.label = label;
    this.index = -1;
    this.stage = this.el.querySelector(".story-stage");
    this.rail = this.el.querySelector(".story-rail");
    // scroll length: one stepVh per step, plus one screen so the last step gets its full distance
    this.el.style.height = `calc(${this.steps.length * this.stepVh}vh + 100vh)`;
    this.buildCards();
    Stories.push(this);
  }

  buildCards() {
    const n = this.steps.length;
    const cards = d3.select(this.rail).append("div").attr("class", "story-cards");
    this.cards = cards.selectAll(".story-card").data(this.steps).join("div")
      .attr("class", "story-card is-future")
      .attr("aria-hidden", "true")
      .html((d, i) => `<p class="story-count">${d.label || (this.label ? this.label(i, n) : `${i + 1} / ${n}`)}</p>
        <div class="story-text">${typeof d.html === "function" ? d.html() : d.html}</div>`);
    // progress dots double as "you are here" and as shortcuts to each step
    this.dots = d3.select(this.rail).append("div").attr("class", "story-dots").attr("aria-hidden", "true")
      .selectAll("button").data(this.steps).join("button").attr("type", "button").attr("tabindex", -1)
      .on("click", (e, d) => this.scrollToStep(this.steps.indexOf(d)));
  }

  // scroll the page so step i is active (used by the dots)
  scrollToStep(i) {
    const top = this.el.getBoundingClientRect().top + window.scrollY;
    const len = this.el.offsetHeight - window.innerHeight;
    window.scrollTo({ top: top + len * ((i + 0.5) / this.steps.length), behavior: REDUCED_MOTION ? "auto" : "smooth" });
  }

  // where are we? returns the step index and whether this story's stage is the one on screen
  measure(vh) {
    const r = this.el.getBoundingClientRect();
    const len = Math.max(1, r.height - vh);
    const p = Math.min(0.9999, Math.max(0, -r.top / len));
    return { i: Math.floor(p * this.steps.length), onScreen: r.top < vh * 0.5 && r.bottom > vh * 0.5 };
  }

  setIndex(i, apply) {
    const changed = i !== this.index;
    const dir = i >= this.index ? 1 : -1;
    this.index = i;
    if (changed) {
      this.cards.attr("class", (d, k) => `story-card ${k < i ? "is-past" : k > i ? "is-future" : "is-active"}`)
        .attr("aria-hidden", (d, k) => (k === i ? null : "true"));
      this.dots.classed("on", (d, k) => k === i);
      if (this.onLast && i === this.steps.length - 1) this.onLast();
    }
    if (apply && (changed || !this.applied)) this.apply(dir);
    this.applied = apply;
  }

  // push the step into the charts
  apply(dir) {
    const step = this.steps[this.index];
    if (step.layer) d3.select(this.stage).selectAll(".layer").classed("is-on", function () { return this.dataset.layer === step.layer; });
    if (step.state) setState({ ...this.base, ...step.state });
    if (step.enter) step.enter(dir);
    if (this.onStep) this.onStep(this.index, step, dir);
  }
}

// one passive scroll listener drives every story and the section indicator in the top bar
const Scroll = (() => {
  let ticking = false;
  const sections = ["drain", "plan", "shuttle", "solution"];

  function update() {
    ticking = false;
    const vh = window.innerHeight;
    // the story whose stage covers the middle of the screen is the only one allowed to drive the charts
    Stories.forEach((s) => { const m = s.measure(vh); s.setIndex(m.i, m.onScreen); });
    // section indicator: the last section whose top has passed 40% of the screen
    let active = null;
    sections.forEach((id) => { const el = document.getElementById(id); if (el && el.getBoundingClientRect().top <= vh * 0.4) active = id; });
    d3.selectAll(".toc a").classed("active", function () { return this.getAttribute("href") === `#${active}`; })
      .attr("aria-current", function () { return this.getAttribute("href") === `#${active}` ? "true" : null; });
  }
  const request = () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } };

  function start() {
    // the sticky stages sit just below the top bar (it scrolls away on phones)
    const bar = document.querySelector(".topbar");
    const setBar = () => {
      const sticky = getComputedStyle(bar).position === "sticky";
      document.documentElement.style.setProperty("--bar-h", `${sticky ? bar.offsetHeight : 0}px`);
    };
    setBar();
    new ResizeObserver(() => { setBar(); request(); }).observe(bar);
    window.addEventListener("scroll", request, { passive: true });
    window.addEventListener("resize", request);
    update();
  }
  return { start, request };
})();
