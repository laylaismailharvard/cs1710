/* Opening screen and fade-ins.
   - The page opens on the headline alone; the filter bar appears once you scroll past it.
   - Blocks marked .reveal fade (and slide slightly) into view the first time they enter the screen.
   Nothing hides unless this script runs (the "js" class), and reduced-motion users see everything at once. */
(() => {
  const root = document.documentElement;
  const blocks = document.querySelectorAll(".reveal");
  if (REDUCED_MOTION || !("IntersectionObserver" in window)) {
    blocks.forEach((el) => el.classList.add("in"));
  } else {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        e.target.classList.add("in");
        io.unobserve(e.target);
      });
    }, { rootMargin: "0px 0px -12% 0px", threshold: 0.05 });
    blocks.forEach((el) => io.observe(el));
  }

  // hide the filter bar while the title slide or the opening screen fills most of the view
  const screens = document.querySelectorAll(".title-slide, .hero-screen");
  const ratio = new Map();
  const topObserver = new IntersectionObserver((entries) => {
    entries.forEach((e) => ratio.set(e.target, e.intersectionRatio));
    root.classList.toggle("at-top", Array.from(ratio.values()).some((r) => r > 0.6));
  }, { threshold: [0, 0.6, 1] });
  screens.forEach((el) => topObserver.observe(el));
})();
