/* One floating tooltip shared by every chart. */
const Tooltip = (() => {
  const el = document.getElementById("tooltip");

  function show(event, html) {
    el.innerHTML = html;
    el.hidden = false;
    move(event);
  }

  function move(event) {
    const pad = 14;
    const { innerWidth: W, innerHeight: H } = window;
    const r = el.getBoundingClientRect();
    let x = event.clientX + pad;
    let y = event.clientY + pad;
    if (x + r.width > W - 8) x = event.clientX - r.width - pad;
    if (y + r.height > H - 8) y = event.clientY - r.height - pad;
    el.style.left = `${Math.max(8, x)}px`;
    el.style.top = `${Math.max(8, y)}px`;
  }

  function hide() { el.hidden = true; }

  // rows: [[label, value, color?], ...]
  function table(rows) {
    return `<table>${rows.map(([k, v, c]) =>
      `<tr><td>${c ? `<span class="key" style="background:${c}"></span>` : ""}${k}</td><td class="n">${v}</td></tr>`).join("")}</table>`;
  }

  return { show, move, hide, table };
})();
