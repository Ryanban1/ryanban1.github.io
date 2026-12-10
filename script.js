(() => {
  const root = document.documentElement;
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));

  // Sticky menu bar: share its height with the CSS (sticky headings and anchor jumps sit below it)
  // and show the divider line once the page has scrolled.
  const header = $("header");
  if (header) {
    const setHeight = () => root.style.setProperty("--header-h", header.offsetHeight + "px");
    setHeight();
    if (window.ResizeObserver) new ResizeObserver(setHeight).observe(header);
    const onScroll = () => header.classList.toggle("scrolled", window.scrollY > 0);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
  }

  const yearEl = $("#year");
  if (yearEl) yearEl.textContent = new Date().getFullYear();

  const toggle = $(".theme-toggle");
  if (toggle) {
    toggle.addEventListener("click", () => {
      const current = root.dataset.theme ||
        (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
      const next = current === "dark" ? "light" : "dark";
      const apply = () => {
        root.dataset.theme = next;
        try { localStorage.setItem("theme", next); } catch (e) {}
      };
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (document.startViewTransition && !calm) document.startViewTransition(apply);
      else apply();
    });
  }

  const box = $("#lightbox");
  if (box) {
    const boxImg = $("img", box);
    $$(".media img, .case-hero img").forEach(img => {
      img.addEventListener("click", () => {
        boxImg.src = img.src;
        boxImg.alt = img.alt;
        box.classList.add("open");
      });
    });
    box.addEventListener("click", () => box.classList.remove("open"));
    document.addEventListener("keydown", e => { if (e.key === "Escape") box.classList.remove("open"); });
  }
})();
