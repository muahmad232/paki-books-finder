import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";

export function PageMotion() {
  const { pathname } = useLocation();
  const previous = useRef(pathname);
  useEffect(() => {
    const main = document.getElementById("main");
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const animations: Animation[] = [];
    if (previous.current !== pathname) {
      main?.focus({ preventScroll: true });
      const intro = main?.querySelector("h1")?.parentElement;
      if (
        !reduced &&
        !document.documentElement.dataset.pageTransition &&
        intro?.animate
      ) {
        animations.push(
          intro.animate(
            [
              { opacity: 0.5, transform: "translateY(8px)" },
              { opacity: 1, transform: "translateY(0)" },
            ],
            { duration: 280, easing: "ease-out" },
          ),
        );
      }
    }
    previous.current = pathname;
    if (reduced || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          if (entry.target.contains(document.activeElement)) continue;
          const element = entry.target as HTMLElement;
          if (element.animate)
            animations.push(
              element.animate(
                [
                  { transform: "translateY(18px)" },
                  { transform: "translateY(0)" },
                ],
                { duration: 650, easing: "cubic-bezier(.2,.7,.2,1)" },
              ),
            );
        }
      },
      { threshold: 0.08 },
    );
    main
      ?.querySelectorAll("[data-reveal]")
      .forEach((element) => observer.observe(element));
    return () => {
      observer.disconnect();
      animations.forEach((animation) => animation.cancel());
    };
  }, [pathname]);
  return null;
}
