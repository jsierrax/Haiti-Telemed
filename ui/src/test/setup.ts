import { configure } from "@testing-library/react";

// Under a full test run (many files in parallel, some running the contract's simulator), a page's
// first render can take over the one second findBy… waits by default.
configure({ asyncUtilTimeout: 5000 });

// jsdom has no window.matchMedia, which the light / night mode reads at start (src/lib/theme.ts).
// A minimal stand-in: the system prefers night mode and never changes. Tests run in Node (no
// window) skip it.
if (typeof window !== "undefined" && !window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}
