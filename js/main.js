// Doorway site: page behaviour (nav, reveal-on-scroll, video fallback). Loaded in <head> without defer so the
// "js" class is set before first paint (no flash of hidden content); the rest waits for the DOM.
document.documentElement.classList.add("js");

document.addEventListener("DOMContentLoaded", () => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Nav: shadow once scrolled; highlight the section in view.
  const nav = document.querySelector(".nav");
  const onScroll = () => nav.classList.toggle("scrolled", scrollY > 8);
  addEventListener("scroll", onScroll, { passive: true });
  onScroll();
  const links = new Map([...document.querySelectorAll(".nav-links a")].map((a) => [a.getAttribute("href").slice(1), a]));

  if ("IntersectionObserver" in window) {
    const spy = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const a = links.get(e.target.id);
        if (a && e.isIntersecting) {
          links.forEach((l) => { l.classList.remove("active"); l.removeAttribute("aria-current"); });
          a.classList.add("active"); a.setAttribute("aria-current", "true");
        }
      }
    }, { rootMargin: "-45% 0px -50% 0px" });
    links.forEach((_, id) => { const s = document.getElementById(id); if (s) spy.observe(s); });

    // Reveal on scroll.
    const items = document.querySelectorAll(".reveal");
    if (reduced) items.forEach((n) => n.classList.add("in"));
    else {
      const io = new IntersectionObserver((entries) => {
        for (const e of entries) if (e.isIntersecting) {
          const n = e.target;
          const siblings = [...n.parentElement.children].filter((c) => c.classList.contains("reveal"));
          n.style.transitionDelay = `${Math.min(siblings.indexOf(n), 5) * 70}ms`;
          n.classList.add("in");
          io.unobserve(n);
        }
      }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
      items.forEach((n) => io.observe(n));
    }
  } else {
    document.querySelectorAll(".reveal").forEach((n) => n.classList.add("in"));
  }

  // "Watch the simulation" buttons: scroll there and start playing.
  document.querySelectorAll("[data-start-sim]").forEach((a) => a.addEventListener("click", () => {
    document.dispatchEvent(new CustomEvent("doorway:play-sim"));
  }));

  // Pitch video: if the MP4 is not there (yet), show the poster and a "coming soon" note instead.
  const video = document.getElementById("pitch-video");
  const fallback = document.getElementById("video-fallback");
  if (video && fallback) {
    const source = video.querySelector("source");
    let shown = false;
    const showFallback = () => {
      if (shown) return; shown = true;
      video.hidden = true; video.removeAttribute("controls");
      fallback.hidden = false;
    };
    source?.addEventListener("error", showFallback);
    video.addEventListener("error", showFallback);
    // The source may already have failed before these listeners were attached: ask the server directly.
    fetch(source ? source.src : video.currentSrc, { method: "HEAD", cache: "no-store" })
      .then((r) => { if (!r.ok || !/video|octet-stream/i.test(r.headers.get("content-type") || "")) showFallback(); })
      .catch(showFallback);
  }
});
